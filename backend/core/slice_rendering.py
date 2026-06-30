"""
Slice rendering helpers.

This module intentionally contains no contour extraction pipeline. The active
2D boundary display is generated on the frontend directly from annotation
adjacency, preserving the voxel-level annotation geometry.
"""

import csv

import numpy as np

from core.config import DATA_DIR


_BRAIN_DICT = None
_RGB_TABLE = None


def _load_brain_tree():
    """Load the Allen structure table once and keep row-index keyed records."""
    global _BRAIN_DICT
    if _BRAIN_DICT is not None:
        return

    brain_dict = {}
    path = DATA_DIR / "structure_tree_safe_2017.csv"
    with path.open("r", newline="", encoding="utf-8-sig") as handle:
        for index, row in enumerate(csv.DictReader(handle), start=1):
            brain_dict[index] = row

    _BRAIN_DICT = brain_dict


def _rgb_table():
    """Return row-index -> RGB lookup built from Allen color_hex_triplet."""
    global _RGB_TABLE
    if _RGB_TABLE is not None:
        return _RGB_TABLE

    _load_brain_tree()
    max_index = max(_BRAIN_DICT.keys()) if _BRAIN_DICT else 1
    table = np.zeros((max_index + 1, 3), dtype=np.uint8)
    for row_index, row in _BRAIN_DICT.items():
        color = (row.get("color_hex_triplet") or "").strip()
        if len(color) < 6:
            continue
        try:
            table[row_index] = [
                int(color[0:2], 16),
                int(color[2:4], 16),
                int(color[4:6], 16),
            ]
        except ValueError:
            continue

    _RGB_TABLE = table
    return table


def render_slice_rgba(template_slice, annotation_slice, mode):
    """
    Render a template or annotation slice to RGBA bytes.

    Annotation rendering is deliberately literal:
    - alpha is exactly annotation ID > 1
    - color is the Allen RGB table value, without darkening or smoothing
    """
    h, w = template_slice.shape
    rgba = np.zeros((h, w, 4), dtype=np.uint8)
    alpha = annotation_slice > 1

    if mode == "annotation":
        table = _rgb_table()
        safe = annotation_slice.astype(np.int64, copy=False)
        colors = np.zeros((h, w, 3), dtype=np.uint8)
        valid = (safe > 1) & (safe < len(table))
        colors[valid] = table[safe[valid]]
        rgba[:, :, :3] = colors
    else:
        gray = (template_slice.astype(np.float32) * 0.8).clip(0, 255).astype(np.uint8)
        rgba[:, :, 0] = gray
        rgba[:, :, 1] = gray
        rgba[:, :, 2] = gray

    rgba[:, :, 3] = np.where(alpha, 255, 0).astype(np.uint8)
    return np.ascontiguousarray(rgba)


def label_components(annotation_slice, min_area=80):
    """
    Extract connected components for label placement only.

    This does not alter annotation rendering or boundary rendering. Components
    smaller than min_area may receive no text label, but their pixels and
    boundaries remain visible in the active slice display.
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
