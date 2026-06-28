import csv
from collections import defaultdict

import numpy as np

from core.config import DATA_DIR

BOUNDARY_LAYERS = ("fine", "medium", "coarse", "surface")
BOUNDARY_COARSE_LCA_MAX = 2
BOUNDARY_MEDIUM_LCA_MAX = 5
BOUNDARY_PATH_TOLERANCE_ATLAS = 0.5

_BRAIN_DICT = None
_STRUCTURE_TO_ROW = None
_PARENT_MAP = None
_DEPTH_MAP = None
_LCA_CACHE = {}
_ANCESTOR_CACHE = {}


def _load_brain_tree():
    global _BRAIN_DICT, _STRUCTURE_TO_ROW, _PARENT_MAP, _DEPTH_MAP
    if _BRAIN_DICT is not None:
        return

    brain_dict = {}
    structure_to_row = {}
    path = DATA_DIR / "structure_tree_safe_2017.csv"
    with path.open("r", newline="", encoding="utf-8-sig") as handle:
        for index, row in enumerate(csv.DictReader(handle), start=1):
            brain_dict[index] = row
            try:
                structure_id = int(float(row.get("id", "")))
                structure_to_row[structure_id] = index
            except ValueError:
                pass

    parent_map = {}
    depth_map = {}
    for row_index, row in brain_dict.items():
        try:
            depth_map[row_index] = int(float(row.get("depth", -1)))
        except ValueError:
            depth_map[row_index] = -1

        try:
            parent_id = int(float(row.get("parent_structure_id", "")))
        except ValueError:
            parent_id = None
        parent_map[row_index] = structure_to_row.get(parent_id)

    _BRAIN_DICT = brain_dict
    _STRUCTURE_TO_ROW = structure_to_row
    _PARENT_MAP = parent_map
    _DEPTH_MAP = depth_map


def _rgb_table():
    _load_brain_tree()
    max_index = max(_BRAIN_DICT.keys()) if _BRAIN_DICT else 1
    table = np.zeros((max_index + 1, 3), dtype=np.uint8)
    for row_index, row in _BRAIN_DICT.items():
        color = (row.get("color_hex_triplet") or "").strip()
        if len(color) >= 6:
            try:
                table[row_index] = [
                    int(color[0:2], 16),
                    int(color[2:4], 16),
                    int(color[4:6], 16),
                ]
            except ValueError:
                pass
    return table


def _ancestor_set(row_index):
    _load_brain_tree()
    row_index = int(row_index)
    if row_index in _ANCESTOR_CACHE:
        return _ANCESTOR_CACHE[row_index]

    ancestors = set()
    current = row_index
    safety = 0
    while current is not None and safety < 50:
        ancestors.add(current)
        current = _PARENT_MAP.get(current)
        safety += 1

    _ANCESTOR_CACHE[row_index] = ancestors
    return ancestors


def _lca_depth(a, b):
    _load_brain_tree()
    a = int(a)
    b = int(b)
    if a == b:
        return _DEPTH_MAP.get(a, -1)
    key = (a, b) if a < b else (b, a)
    if key in _LCA_CACHE:
        return _LCA_CACHE[key]
    if a not in _DEPTH_MAP or b not in _DEPTH_MAP:
        _LCA_CACHE[key] = -1
        return -1

    ancestors_a = _ancestor_set(a)
    current = b
    safety = 0
    while current is not None and safety < 50:
        if current in ancestors_a:
            depth = _DEPTH_MAP.get(current, -1)
            _LCA_CACHE[key] = depth
            return depth
        current = _PARENT_MAP.get(current)
        safety += 1

    _LCA_CACHE[key] = -1
    return -1


def build_alpha_mask(annotation_slice, dilate_radius=1):
    brain = annotation_slice > 1
    h, w = brain.shape
    boundary = np.zeros_like(brain, dtype=bool)

    boundary[brain & ~np.roll(brain, 1, axis=0)] = True
    boundary[brain & ~np.roll(brain, -1, axis=0)] = True
    boundary[brain & ~np.roll(brain, 1, axis=1)] = True
    boundary[brain & ~np.roll(brain, -1, axis=1)] = True
    boundary[0, brain[0, :]] = True
    boundary[-1, brain[-1, :]] = True
    boundary[brain[:, 0], 0] = True
    boundary[brain[:, -1], -1] = True

    alpha = brain.copy()
    if dilate_radius <= 0:
        return alpha

    ys, xs = np.nonzero(boundary)
    for dy in range(-dilate_radius, dilate_radius + 1):
        for dx in range(-dilate_radius, dilate_radius + 1):
            if dx * dx + dy * dy > dilate_radius * dilate_radius:
                continue
            ny = ys + dy
            nx = xs + dx
            valid = (ny >= 0) & (ny < h) & (nx >= 0) & (nx < w)
            alpha[ny[valid], nx[valid]] = True
    return alpha


def render_slice_rgba(template_slice, annotation_slice, mode):
    h, w = template_slice.shape
    rgba = np.zeros((h, w, 4), dtype=np.uint8)
    alpha = build_alpha_mask(annotation_slice, 1)

    if mode == "annotation":
        table = _rgb_table()
        safe = annotation_slice.astype(np.int64, copy=False)
        colors = np.zeros((h, w, 3), dtype=np.uint8)
        valid = (safe > 1) & (safe < len(table))
        colors[valid] = (table[safe[valid]].astype(np.float32) * 0.9).clip(0, 255).astype(np.uint8)
        rgba[:, :, :3] = colors
    else:
        gray = (template_slice.astype(np.float32) * 0.7).clip(0, 255).astype(np.uint8)
        rgba[:, :, 0] = gray
        rgba[:, :, 1] = gray
        rgba[:, :, 2] = gray

    rgba[:, :, 3] = np.where(alpha, 255, 0).astype(np.uint8)
    return np.ascontiguousarray(rgba)


def _boundary_layer_for_pair(a, b):
    if a == b or (a <= 1 and b <= 1):
        return None
    if a <= 1 or b <= 1:
        return "surface"
    lca = _lca_depth(a, b)
    if lca < 0:
        return "medium"
    if lca <= BOUNDARY_COARSE_LCA_MAX:
        return "coarse"
    if lca <= BOUNDARY_MEDIUM_LCA_MAX:
        return "medium"
    return "fine"


def build_boundary_segments(annotation_slice):
    h, w = annotation_slice.shape
    buckets = {layer: [] for layer in BOUNDARY_LAYERS}
    anno = annotation_slice

    for y in range(h):
        for x in range(w):
            region_id = int(anno[y, x])
            if region_id <= 1:
                continue
            if x == 0 or int(anno[y, x - 1]) <= 1:
                buckets["surface"].append((x, y, x, y + 1))
            if y == 0 or int(anno[y - 1, x]) <= 1:
                buckets["surface"].append((x, y, x + 1, y))
            if x == w - 1:
                buckets["surface"].append((x + 1, y, x + 1, y + 1))
            else:
                layer = _boundary_layer_for_pair(region_id, int(anno[y, x + 1]))
                if layer:
                    buckets[layer].append((x + 1, y, x + 1, y + 1))
            if y == h - 1:
                buckets["surface"].append((x, y + 1, x + 1, y + 1))
            else:
                layer = _boundary_layer_for_pair(region_id, int(anno[y + 1, x]))
                if layer:
                    buckets[layer].append((x, y + 1, x + 1, y + 1))
    return buckets


def _dist_sq_to_segment(p, a, b):
    px, py = p
    ax, ay = a
    bx, by = b
    dx = bx - ax
    dy = by - ay
    if dx == 0 and dy == 0:
        sx = px - ax
        sy = py - ay
        return sx * sx + sy * sy
    t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)))
    x = ax + t * dx
    y = ay + t * dy
    sx = px - x
    sy = py - y
    return sx * sx + sy * sy


def _simplify(points, tolerance=BOUNDARY_PATH_TOLERANCE_ATLAS):
    if len(points) <= 2 or tolerance <= 0:
        return points
    keep = [False] * len(points)
    keep[0] = keep[-1] = True
    tolerance_sq = tolerance * tolerance

    def visit(start, end):
        if end <= start + 1:
            return
        best_index = -1
        best_distance = -1
        for i in range(start + 1, end):
            distance = _dist_sq_to_segment(points[i], points[start], points[end])
            if distance > best_distance:
                best_distance = distance
                best_index = i
        if best_distance > tolerance_sq and best_index > start:
            keep[best_index] = True
            visit(start, best_index)
            visit(best_index, end)

    visit(0, len(points) - 1)
    return [point for point, should_keep in zip(points, keep) if should_keep]


def _paths_from_segments(segments):
    if not segments:
        return []

    edges = []
    adjacency = defaultdict(list)
    for segment in segments:
        x1, y1, x2, y2 = segment
        a = (float(x1), float(y1))
        b = (float(x2), float(y2))
        if a == b:
            continue
        edge_index = len(edges)
        edges.append((a, b))
        adjacency[a].append(edge_index)
        adjacency[b].append(edge_index)

    visited = [False] * len(edges)
    paths = []

    def other(edge, key):
        a, b = edge
        return b if a == key else a

    def take_next(key):
        for edge_index in adjacency.get(key, []):
            if not visited[edge_index]:
                return edge_index
        return None

    def trace(edge_index, start_key):
        first_edge = edges[edge_index]
        points = [start_key]
        current = start_key
        current_edge = edge_index
        closed = False
        while current_edge is not None and not visited[current_edge]:
            visited[current_edge] = True
            edge = edges[current_edge]
            next_key = other(edge, current)
            points.append(next_key)
            current = next_key
            if current == start_key and len(points) > 2:
                closed = True
                break
            if len(adjacency.get(current, [])) != 2:
                break
            current_edge = take_next(current)
        if not closed and first_edge[0] != start_key:
            points.reverse()
        return points, closed

    def normalize(points, closed):
        if len(points) < 2:
            return None
        if points[0] == points[-1]:
            closed = True
            points = points[:-1]
        if closed and len(points) > 3:
            points = _simplify(points + [points[0]])[:-1]
        else:
            points = _simplify(points)
        if len(points) < 2:
            return None
        flat = []
        for x, y in points:
            flat.extend([x, y])
        return {"closed": closed, "points": flat}

    for i, edge in enumerate(edges):
        if visited[i]:
            continue
        start = edge[1] if len(adjacency.get(edge[0], [])) == 2 else edge[0]
        path = normalize(*trace(i, start))
        if path:
            paths.append(path)

    for i, edge in enumerate(edges):
        if visited[i]:
            continue
        path = normalize(*trace(i, edge[0]))
        if path:
            paths.append(path)

    return paths


def build_contour_paths(annotation_slice):
    segments = build_boundary_segments(annotation_slice)
    return {layer: _paths_from_segments(segments[layer]) for layer in BOUNDARY_LAYERS}


def label_components(annotation_slice, min_area=80):
    h, w = annotation_slice.shape
    total = h * w
    flat = annotation_slice.ravel()
    visited = np.zeros(total, dtype=np.uint8)
    components = []
    stack = []

    for start in range(total):
        if visited[start]:
            continue
        region_id = int(flat[start])
        if region_id <= 1:
            visited[start] = 1
            continue

        visited[start] = 1
        stack.append(start)
        area = 0
        sum_x = 0
        sum_y = 0
        min_x = w
        max_x = -1
        min_y = h
        max_y = -1
        pixels = []

        while stack:
            index = stack.pop()
            x = index % w
            y = index // w
            pixels.append(index)
            area += 1
            sum_x += x
            sum_y += y
            min_x = min(min_x, x)
            max_x = max(max_x, x)
            min_y = min(min_y, y)
            max_y = max(max_y, y)

            for dy in (-1, 0, 1):
                ny = y + dy
                if ny < 0 or ny >= h:
                    continue
                row_offset = ny * w
                for dx in (-1, 0, 1):
                    if dx == 0 and dy == 0:
                        continue
                    nx = x + dx
                    if nx < 0 or nx >= w:
                        continue
                    next_index = row_offset + nx
                    if visited[next_index] or int(flat[next_index]) != region_id:
                        continue
                    visited[next_index] = 1
                    stack.append(next_index)

        if area < min_area:
            continue
        centroid_x = sum_x / area
        centroid_y = sum_y / area
        best_index = pixels[0]
        best_dist = float("inf")
        for pixel in pixels:
            x = pixel % w
            y = pixel // w
            dist = (x - centroid_x) ** 2 + (y - centroid_y) ** 2
            if dist < best_dist:
                best_dist = dist
                best_index = pixel

        components.append({
            "regionId": region_id,
            "area": area,
            "sumX": sum_x,
            "sumY": sum_y,
            "minX": min_x,
            "maxX": max_x,
            "minY": min_y,
            "maxY": max_y,
            "anchorX": best_index % w,
            "anchorY": best_index // w,
        })

    return components
