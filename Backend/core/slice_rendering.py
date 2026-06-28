"""
切片 RGBA 渲染与脑区轮廓路径提取。

本模块从标注切片生成最终的前端显示数据，包含三个独立管线：
    1. RGBA 渲染：灰度模板或脑区着色图像，含 alpha 蒙版
    2. 层级化轮廓：按 LCA 深度将边界分为 surface/coarse/medium/fine 四层
    3. 连通域标签：提取每个脑区的连通分量及其质心锚点

所有函数均为纯算法实现，不依赖 HTTP 框架。
"""

import csv
from collections import defaultdict

import numpy as np

from core.config import DATA_DIR

# 轮廓层级定义：按边界两侧脑区的 LCA 深度从低到高分为四层
#   surface - 脑组织与脑外交界（大脑外表面）
#   coarse  - 跨大区的边界（LCA 深度 <= 2）
#   medium  - 跨亚区的边界（LCA 深度 <= 5）
#   fine    - 同一亚区内的细微边界
BOUNDARY_LAYERS = ("fine", "medium", "coarse", "surface")
BOUNDARY_COARSE_LCA_MAX = 2
BOUNDARY_MEDIUM_LCA_MAX = 5
BOUNDARY_PATH_TOLERANCE_ATLAS = 0.5  # 轮廓简化容差（体素单位）

# 模块级缓存：CSV 仅解析一次，后续调用复用内存中的数据
_BRAIN_DICT = None          # {row_index: {id, name, acronym, color_hex_triplet, depth, ...}}
_STRUCTURE_TO_ROW = None    # {structure_id: row_index}
_PARENT_MAP = None          # {row_index: parent_row_index}
_DEPTH_MAP = None           # {row_index: depth}
_LCA_CACHE = {}             # {(a, b): lca_depth}
_ANCESTOR_CACHE = {}        # {row_index: set(ancestor_row_indices)}


def _load_brain_tree():
    """
    从 CSV 加载 Allen CCF v3 脑区结构树，构建父子关系与深度映射。

    仅在首次调用时执行 I/O，后续调用直接返回（幂等）。
    解析结果存入模块级全局变量，由 _rgb_table、_ancestor_set、
    _lca_depth 等函数共享。
    """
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
    """
    构建脑区 ID 到 RGB 颜色的查询表。

    返回:
        np.ndarray, shape=(max_id+1, 3), dtype=uint8。
        索引为脑区 row_index，值为 [R, G, B] 三元组。
    """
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
    """
    返回指定脑区在结构树中的所有祖先节点集合（含自身）。

    沿 parent_map 向上遍历至根节点，结果缓存于 _ANCESTOR_CACHE。
    遍历上限 50 层，防止 CSV 数据异常导致的无限循环。
    """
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
    """
    计算两个脑区在结构树中的最近公共祖先 (LCA) 深度。

    深度值越小表示两个脑区在越靠近树根的位置分叉，
    即属于越远的大区关系。结果缓存于 _LCA_CACHE。

    返回:
        int: LCA 的 depth 值，未找到或异常时返回 -1
    """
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
    """
    从标注切片构建脑组织 alpha 蒙版。

    1. 提取脑组织区域 (annotation_id > 1)
    2. 在四邻域方向检测脑组织边界
    3. 将边界向外膨胀 dilate_radius 体素，生成抗锯齿过渡带

    参数:
        annotation_slice: 2D int 数组，标注切片
        dilate_radius: 膨胀半径（体素），默认 1

    返回:
        2D bool 数组，True 表示该像素应显示（脑组织或过渡带）
    """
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
    """
    将灰度模板和标注切片合成为 RGBA 图像。

    参数:
        template_slice: Nissl 灰度切片 (uint16)
        annotation_slice: 脑区标注切片 (int16)
        mode: "template" 输出灰度图，"annotation" 输出脑区着色图

    返回:
        np.ndarray, shape=(H, W, 4), dtype=uint8, 内存连续 (C-contiguous)，
        可直接序列化传输。alpha 通道由 build_alpha_mask 决定。
    """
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
    """
    判定相邻两体素所属脑区之间边界的层级。

    分类规则：
        - 两侧均为脑外 (<=1)        -> 无边界
        - 一侧脑外，一侧脑内        -> surface（大脑外表面）
        - LCA 深度 <= 2             -> coarse（跨大区边界）
        - LCA 深度 <= 5             -> medium（跨亚区边界）
        - 其余                      -> fine（亚区内细微边界）

    返回:
        str | None: 层级名称，无边界时返回 None
    """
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
    """
    扫描标注切片，提取所有相邻体素间的边界线段。

    遍历每个体素的右侧和下侧邻接关系，按 _boundary_layer_for_pair
    将边界线段分类存入 surface/coarse/medium/fine 四个桶。
    每条线段表示为 (x1, y1, x2, y2) 的体素坐标。

    返回:
        dict[str, list[tuple]]: {层级名: [(x1,y1,x2,y2), ...]}
    """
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
    """计算点 p 到线段 ab 的最短平方距离。用于 Ramer-Douglas-Peucker 简化算法。"""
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
    """
    Ramer-Douglas-Peucker 路径简化算法。

    递归地将路径中与近似线段距离超过 tolerance 的点保留为关键点，
    去除共线或近乎共线的冗余点。

    返回:
        list[tuple]: 简化后的点序列，首尾点保持不变
    """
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
    """
    将无序边界线段拼接为连续轮廓路径。

    构建线段端点邻接表，通过贪心追踪将共端点的线段串成路径。
    自动处理开放路径和闭合环，简化后输出标准化格式。

    返回:
        list[dict]: 每条路径为 {"closed": bool, "points": [x1,y1,x2,y2,...]}
    """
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
    """
    一站式轮廓路径提取入口。

    汇总 build_boundary_segments 和 _paths_from_segments 两步，
    返回按层级分组的轮廓路径。

    返回:
        dict[str, list[dict]]: {层级名: [{"closed": bool, "points": [...]}, ...]}
    """
    segments = build_boundary_segments(annotation_slice)
    return {layer: _paths_from_segments(segments[layer]) for layer in BOUNDARY_LAYERS}


def label_components(annotation_slice, min_area=80):
    """
    连通域分析与标签锚点提取。

    使用八邻域 BFS 扫描标注切片，提取每个脑区的连通分量，
    过滤面积小于 min_area 的噪点分量，计算质心并选取
    最接近质心的体素作为标签锚点。

    参数:
        annotation_slice: 2D int 数组，标注切片
        min_area: 最小连通域面积（体素数），默认 80

    返回:
        list[dict]: 每个元素包含 regionId, area, anchorX, anchorY,
                    minX/maxX/minY/maxY 等字段
    """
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
