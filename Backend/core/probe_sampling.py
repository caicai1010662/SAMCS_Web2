"""
红虚线轨迹脑区采样算法。

沿进针方向（红色虚线，针尖→脑内），以固定步长在标注矩阵中采样，
将连续相同脑区的采样点合并为分段 (segment)。

采样参数：
    PROBE_MAX_DEPTH_MM = 2.0   沿红虚线方向的采样总深度 (mm)
    PROBE_STEP_MM      = 0.01  相邻采样点的间距 (mm)，即 201 个点覆盖 2.0 mm
"""

import math

import numpy as np

from core.coord import AP_SIZE, DV_SIZE, ML_SIZE, bregma_to_ccf, ccf_to_bregma

# 采样总深度：从针尖起沿红虚线（进针方向）的最大采样距离
PROBE_SHAFT_LENGTH_MM = 3.840
PROBE_GUIDE_LENGTH_MM = 1.160
PROBE_AXIS_START_MM = -PROBE_SHAFT_LENGTH_MM
PROBE_AXIS_END_MM = PROBE_GUIDE_LENGTH_MM
PROBE_MAX_DEPTH_MM = PROBE_GUIDE_LENGTH_MM  # mm

# 采样步长：相邻采样点的间距，决定脑区分段的空间分辨率
PROBE_STEP_MM = 0.01      # mm（每段最深 201 个采样点）


def _compute_probe_direction(pitch: float, rot: float):
    """
    根据进针角度计算探针方向向量在 Bregma 空间中的三个分量。

    与前端 Three.js 的约定一致：
        - 初始方向 (0, -1, 0)，对应 pitch=90° 时的垂直向下植入
        - 先围绕 Z 轴旋转 (90 - pitch)，再绕 Y 轴旋转 -rot
        - 转换回 Bregma 轴系：pitch=90 → 垂直向下沿 DV，
          pitch=0, rot=0 → 水平沿 AP，rot 将水平分量从 AP 转向 ML

    参数:
        pitch: 进针俯仰角 (度)，90°=垂直向下，0°=水平
        rot:   进针旋转角 (度)，0°=水平分量指向 AP

    返回:
        (dx_ap, dy_dv, dz_ml): 方向向量的 AP/DV/ML 分量
    """
    pitch_rad = math.radians(pitch)
    rot_rad = math.radians(rot)

    horizontal = math.cos(pitch_rad)
    dx_ap = horizontal * math.cos(rot_rad)
    dy_dv = math.sin(pitch_rad)
    dz_ml = horizontal * math.sin(rot_rad)

    return dx_ap, dy_dv, dz_ml


def sample_probe_areas(annotation_volume, ap: float, ml: float, dv: float,
                       pitch: float = 90, rot: float = 0, bl: float = 4.1,
                       depth: float = None,
                       axis_start: float = PROBE_AXIS_START_MM,
                       axis_end: float = PROBE_AXIS_END_MM):
    """
    沿红虚线轨迹（针尖→脑内进针方向）采样脑区标签，返回按脑区 ID 分段压缩的结果。

    算法流程：
        1. 根据 pitch（俯仰角）和 rot（旋转角）计算进针方向向量
        2. 在 0 ~ PROBE_MAX_DEPTH_MM 上以 PROBE_STEP_MM 为步长生成采样点
        3. 将所有采样点从 Bregma 坐标反变换为 CCF 体素坐标
        4. 按 CCF 坐标从标注矩阵中取出脑区 ID
        5. 过滤掉脑外点（ID ≤ 1），保留在脑组织内的采样点
        6. 将连续的相同脑区 ID 合并为单个分段

    方向向量定义（AP/DV/ML 右手系）：
        - pitch = 90° → 探针沿 DV 轴垂直向下（标准垂直植入）
        - pitch = 0°  → 探针水平向前，沿 AP 方向插入
        - rot   = 0°  → 水平分量指向 AP 方向
        - rot   = 90° → 水平分量从 AP 方向旋转到 ML 方向

    参数:
        annotation_volume: 标注矩阵 ndarray, shape=(AP_SIZE, DV_SIZE, ML_SIZE)
        ap: 针尖 Bregma AP 坐标 (mm)
        ml: 针尖 Bregma ML 坐标 (mm)
        dv: 针尖 Bregma DV 坐标 (mm)
        pitch: 进针俯仰角 (度)，90°=垂直向下，0°=水平
        rot: 进针旋转角 (度)，0°=水平分量指向 AP
        bl: 个体 B-L 距离 (mm)

    返回:
        dict:
            segments: list[dict]  — 脑区分段列表，每个元素为：
                {
                    "depth_start": float,  # 该分段起始深度 (mm)，从入脑点起算
                    "depth_end":   float,  # 该分段终止深度 (mm)
                    "region_id":   int,    # 脑区 ID
                }
            insertion_depth: float  — 从针尖到首次进入脑组织的深度 (mm)
    """
    # ── 方向向量计算（与前端 applyAxisAngle 约定一致）──
    dx_ap, dy_dv, dz_ml = _compute_probe_direction(pitch, rot)

    # ── 沿红虚线（进针方向）生成采样点 ──
    if depth is not None and axis_start is None and axis_end is None:
        axis_start = 0.0
        axis_end = float(depth)
    axis_start = float(axis_start)
    axis_end = float(axis_end)
    if axis_end < axis_start:
        axis_start, axis_end = axis_end, axis_start

    depths = np.arange(axis_start, axis_end + PROBE_STEP_MM / 2, PROBE_STEP_MM)

    samples_ap = ap + dx_ap * depths
    samples_dv = dv + dy_dv * depths
    samples_ml = ml + dz_ml * depths

    # ── Bregma → CCF 坐标反算 ──
    ccf_ap, ccf_dv, ccf_ml = bregma_to_ccf(samples_ap, samples_dv, samples_ml, bl)

    # ── 过滤越界采样点 ──
    valid = (
        (ccf_ap >= 0) & (ccf_ap < AP_SIZE) &
        (ccf_dv >= 0) & (ccf_dv < DV_SIZE) &
        (ccf_ml >= 0) & (ccf_ml < ML_SIZE)
    )
    if not valid.any():
        return {"segments": [], "insertion_depth": 0, "max_depth": axis_end, "axis_start": axis_start, "axis_end": axis_end}

    ccf_ap = ccf_ap[valid]
    ccf_dv = ccf_dv[valid]
    ccf_ml = ccf_ml[valid]
    depths_valid = depths[valid]

    # ── 从标注矩阵提取脑区 ID ──
    region_ids = annotation_volume[ccf_ap, ccf_dv, ccf_ml].astype(int)

    # ── 过滤脑外组织（ID ≤ 1 为非脑组织 / 背景）──
    in_brain = region_ids > 1
    if not in_brain.any():
        return {"segments": [], "insertion_depth": 0, "max_depth": axis_end, "axis_start": axis_start, "axis_end": axis_end}

    brain_depths = depths_valid[in_brain]
    brain_regions = region_ids[in_brain]
    insertion_depth = float(brain_depths[0])

    # ── 游程压缩：将连续相同脑区合并为分段 ──
    segments = []
    curr_id = brain_regions[0]
    curr_start = round(float(brain_depths[0]), 3)
    curr_end = curr_start

    for i in range(1, len(brain_regions)):
        rid = brain_regions[i]
        d = round(float(brain_depths[i]), 3)
        if rid == curr_id:
            curr_end = d
        else:
            segments.append({
                "depth_start": curr_start,
                "depth_end": curr_end,
                "region_id": int(curr_id),
            })
            curr_id = rid
            curr_start = d
            curr_end = d

    # 最后一个分段
    segments.append({
        "depth_start": curr_start,
        "depth_end": round(float(brain_depths[-1]), 3),
        "region_id": int(curr_id),
    })

    return {
        "segments": segments,
        "insertion_depth": insertion_depth,
        "max_depth": axis_end,
        "axis_start": axis_start,
        "axis_end": axis_end,
    }


# ═══════════════════════════════════════════════════════════════════════════
# 探针-脑表面接触点检测（单点查找）
# ═══════════════════════════════════════════════════════════════════════════

def find_surface_contact(annotation_volume, ap: float, ml: float, dv: float,
                         pitch: float = 90, rot: float = 0, bl: float = 4.1,
                         max_depth: float = 5.0):
    """
    沿进针方向查找脑表面第一个接触点。

    从探针尖端出发，以 0.01 mm 步长沿进针方向推进，
    在标注矩阵中查找首个真实脑组织体素 (region_id > 1)。
    找到后立即停止并返回该点的 Bregma + CCF 坐标。

    与 sample_probe_areas 的区别：
        - 仅查找第一个接触点，不继续深入采样
        - 步长可更密（0.01 mm），确保找到精确边界
        - 返回接触点坐标而非脑区分段

    方向向量定义（与前端完全一致）：
        - pitch = 90° → 探针沿 DV 轴垂直向下
        - pitch = 0°, rot = 0° → 水平沿 AP 方向
        - rot 将水平分量从 AP 方向旋转到 ML 方向

    参数:
        annotation_volume: 标注矩阵 ndarray, shape=(AP_SIZE, DV_SIZE, ML_SIZE)
        ap, ml, dv: 针尖 Bregma 坐标 (mm)
        pitch, rot: 进针角度 (度)
        bl: 个体 B-L 距离 (mm)
        max_depth: 最大搜索深度 (mm)，默认 5.0 覆盖整个脑体积

    返回:
        dict:
            has_contact: bool  — 是否找到脑表面接触点
            bregma: {ap, dv, ml} | None  — 接触点 Bregma 毫米坐标
            ccf: {ap, dv, ml} | None     — 接触点 CCF 体素坐标
            distance_from_tip: float     — 从针尖到接触点的距离 (mm)
    """
    # ── 方向向量计算（与前端 applyAxisAngle 约定一致）──
    dx_ap, dy_dv, dz_ml = _compute_probe_direction(pitch, rot)

    # ── 沿进针方向生成采样点（0.01 mm 步长）──
    step = 0.01  # mm
    depths = np.arange(0, max_depth + step, step)

    samples_ap = ap + dx_ap * depths
    samples_dv = dv + dy_dv * depths
    samples_ml = ml + dz_ml * depths

    # ── Bregma → CCF 坐标反算 ──
    ccf_ap, ccf_dv, ccf_ml = bregma_to_ccf(samples_ap, samples_dv, samples_ml, bl)

    # ── 过滤越界采样点 ──
    valid = (
        (ccf_ap >= 0) & (ccf_ap < AP_SIZE) &
        (ccf_dv >= 0) & (ccf_dv < DV_SIZE) &
        (ccf_ml >= 0) & (ccf_ml < ML_SIZE)
    )

    if not valid.any():
        return {
            "has_contact": False,
            "bregma": None,
            "ccf": None,
            "distance_from_tip": 0,
        }

    ccf_ap = ccf_ap[valid]
    ccf_dv = ccf_dv[valid]
    ccf_ml = ccf_ml[valid]
    depths_valid = depths[valid]

    # ── 查找第一个脑组织体素 ──
    region_ids = annotation_volume[ccf_ap, ccf_dv, ccf_ml].astype(int)
    # 阈值与 make_3d_model.py 保持一致：渲染的脑表面从 annotation > 1 提取，
    # 因此标签 1 不能算作表面接触，否则标记点会悬浮在可见网格之外。
    in_brain = region_ids > 1

    if not in_brain.any():
        return {
            "has_contact": False,
            "bregma": None,
            "ccf": None,
            "distance_from_tip": 0,
        }

    # 第一个命中点的索引
    first_idx = int(np.argmax(in_brain))  # argmax 对 bool 数组返回第一个 True
    hit_distance = float(depths_valid[first_idx])

    # 命中点的 CCF 坐标
    hit_ccf_ap = int(ccf_ap[first_idx])
    hit_ccf_dv = int(ccf_dv[first_idx])
    hit_ccf_ml = int(ccf_ml[first_idx])

    # 命中点 CCF → Bregma 毫米坐标
    hit_bregma_ap, hit_bregma_dv, hit_bregma_ml = ccf_to_bregma(
        hit_ccf_ap, hit_ccf_dv, hit_ccf_ml, bl
    )

    return {
        "has_contact": True,
        "bregma": {
            "ap": round(float(hit_bregma_ap), 4),
            "dv": round(float(hit_bregma_dv), 4),
            "ml": round(float(hit_bregma_ml), 4),
        },
        "ccf": {
            "ap": hit_ccf_ap,
            "dv": hit_ccf_dv,
            "ml": hit_ccf_ml,
        },
        "distance_from_tip": round(hit_distance, 4),
    }
