"""
探针轴线脑区采样与脑表面接触点检测。

沿进针方向以固定步长在标注矩阵中采样脑区 ID，
将连续相同脑区的采样点合并为分段 (segment)；同时提供
轴线首次进入脑组织的表面接触点 (ContactPoint) 搜索。

采样轴坐标系统（0 = 针尖，负值 = 杆体方向/针尾，正值 = 引导管方向/脑内）：
    PROBE_SHAFT_LENGTH_MM = 3.84  探针杆长 (mm)
    PROBE_GUIDE_LENGTH_MM = 1.16  引导管长度 (mm)
    PROBE_AXIS_START_MM = -3.84   采样轴起点 (mm)，针尾
    PROBE_AXIS_END_MM   = +1.16   采样轴终点 (mm)，引导管末端
    PROBE_STEP_MM       = 0.001    采样步长 (mm)，1 μm
    轴总跨 5.0 mm（-3.84 至 +1.16），每 0.001 mm 一点，共约 5000 点
"""

import math

import numpy as np

from core.coord import AP_SIZE, DV_SIZE, ML_SIZE, bregma_to_ccf, ccf_to_bregma

# 采样总深度：从针尖起沿进针方向的最大采样距离
PROBE_SHAFT_LENGTH_MM = 3.84
PROBE_GUIDE_LENGTH_MM = 1.16
PROBE_AXIS_START_MM = -PROBE_SHAFT_LENGTH_MM
PROBE_AXIS_END_MM = PROBE_GUIDE_LENGTH_MM

# 采样步长：相邻采样点的间距，5 μm 避免 Nyquist 极限下 10 μm 薄区漏检
PROBE_STEP_MM = 0.005     # mm


def _compute_probe_direction(pitch: float, rotation: float):
    """
    根据进针角度计算探针方向向量在 Bregma 空间中的三个分量。

    与前端 Three.js 的约定一致：
        - 初始方向 (0, -1, 0)，对应 pitch=90° 时的垂直向下植入
        - 先围绕 Z 轴旋转 (90 - pitch)，再绕 Y 轴旋转 -rotation
        - 转换回 Bregma 轴系：pitch=90 -> 垂直向下沿 DV，
          pitch=0, rotation=0 -> 水平沿 AP，rotation 将水平分量从 AP 转向 ML

    参数:
        pitch: 进针俯仰角 (度)，90°=垂直向下，0°=水平
        rotation: 进针旋转角 (度)，0°=水平分量指向 AP

    返回:
        (dx_ap, dy_dv, dz_ml): 方向向量的 AP/DV/ML 分量
    """
    pitch_rad = math.radians(pitch)
    rotation_rad = math.radians(rotation)

    horizontal = math.cos(pitch_rad)
    dx_ap = horizontal * math.cos(rotation_rad)
    dy_dv = math.sin(pitch_rad)
    dz_ml = horizontal * math.sin(rotation_rad)

    return dx_ap, dy_dv, dz_ml


def sample_probe_axis_lookup(annotation_volume, ap: float, ml: float, dv: float,
                             pitch: float = 90, rotation: float = 0,
                             bregma_lambda_distance: float = 4.1,
                             axis_start: float = -PROBE_SHAFT_LENGTH_MM,
                             axis_end: float = PROBE_AXIS_END_MM,
                             axis_step: float = PROBE_STEP_MM):
    """
    Precompute an absolute depth -> region_id lookup table for one probe axis.

    The input ap/ml/dv is the fixed entry/reference point used by the frontend
    Depth slider. A lookup depth d samples:

        entry + probe_direction * d

    This is intentionally a dense, small table. With the default 0.001 mm step,
    even a 10 mm span is only about 10k integer labels, which is cheap to keep
    in browser memory and turns high-frequency Depth updates into O(1) lookup.
    """
    axis_start = float(axis_start)
    axis_end = float(axis_end)
    axis_step = float(axis_step)
    if axis_step <= 0:
        raise ValueError("axis_step must be positive")
    if axis_end < axis_start:
        axis_start, axis_end = axis_end, axis_start

    dx_ap, dy_dv, dz_ml = _compute_probe_direction(pitch, rotation)
    depths = np.arange(axis_start, axis_end + axis_step / 2, axis_step)

    samples_ap = ap + dx_ap * depths
    samples_dv = dv + dy_dv * depths
    samples_ml = ml + dz_ml * depths

    ccf_ap, ccf_dv, ccf_ml = bregma_to_ccf(
        samples_ap, samples_dv, samples_ml, bregma_lambda_distance
    )

    region_ids = np.zeros(depths.shape, dtype=np.int32)
    valid = (
        (ccf_ap >= 0) & (ccf_ap < AP_SIZE) &
        (ccf_dv >= 0) & (ccf_dv < DV_SIZE) &
        (ccf_ml >= 0) & (ccf_ml < ML_SIZE)
    )
    region_ids[valid] = annotation_volume[ccf_ap[valid], ccf_dv[valid], ccf_ml[valid]].astype(np.int32)

    in_brain = region_ids > 1
    insertion_depth = float(depths[int(np.argmax(in_brain))]) if in_brain.any() else 0.0

    segments = []
    if len(region_ids):
        curr_id = int(region_ids[0])
        curr_start = float(depths[0])
        curr_end = curr_start
        for i in range(1, len(region_ids)):
            rid = int(region_ids[i])
            d = float(depths[i])
            if rid == curr_id:
                curr_end = d
            else:
                if curr_id > 1:
                    segments.append({
                        "depth_start": round(curr_start, 3),
                        "depth_end": round(curr_end, 3),
                        "region_id": curr_id,
                    })
                curr_id = rid
                curr_start = d
                curr_end = d
        if curr_id > 1:
            segments.append({
                "depth_start": round(curr_start, 3),
                "depth_end": round(curr_end, 3),
                "region_id": curr_id,
            })

    return {
        "axis_start": axis_start,
        "axis_end": axis_end,
        "axis_step": axis_step,
        "region_ids": region_ids.tolist(),
        "segments": segments,
        "insertion_depth": insertion_depth,
        "max_depth": axis_end,
    }


# --- 探针-脑表面接触点检测 ---

def find_surface_contact(annotation_volume, ap: float, ml: float, dv: float,
                         pitch: float = 90, rotation: float = 0,
                         bregma_lambda_distance: float = 4.1,
                         max_depth: float = 5.0):
    """
    沿进针方向查找脑表面第一个接触点。

    从探针尖端出发，以 0.01 mm 步长沿进针方向推进，
    在标注矩阵中查找首个真实脑组织体素 (region_id > 1)。
    找到后立即停止并返回该点的 Bregma + CCF 坐标。

    本函数只返回第一个接触点坐标；探针脑区条带由
    sample_probe_axis_lookup() 预计算的 dense lookup 驱动。

    方向向量定义（与前端完全一致）：
        - pitch = 90° -> 探针沿 DV 轴垂直向下
        - pitch = 0°, rotation = 0° -> 水平沿 AP 方向
        - rotation 将水平分量从 AP 方向旋转到 ML 方向

    参数:
        annotation_volume: 标注矩阵 ndarray, shape=(AP_SIZE, DV_SIZE, ML_SIZE)
        ap, ml, dv: 针尖 Bregma 坐标 (mm)
        pitch, rotation: 进针角度 (度)
        bregma_lambda_distance: Bregma-Lambda distance (mm)
        max_depth: 最大搜索深度 (mm)，默认 5.0 覆盖整个脑体积

    返回:
        dict:
            has_contact: bool   -  是否找到脑表面接触点
            bregma: {ap, dv, ml} | None   -  接触点 Bregma 毫米坐标
            ccf: {ap, dv, ml} | None      -  接触点 CCF 体素坐标
            distance_from_tip: float      -  从针尖到接触点的距离 (mm)
    """
    dx_ap, dy_dv, dz_ml = _compute_probe_direction(pitch, rotation)

    step = 0.01  # mm
    depths = np.arange(0, max_depth + step, step)

    samples_ap = ap + dx_ap * depths
    samples_dv = dv + dy_dv * depths
    samples_ml = ml + dz_ml * depths

    ccf_ap, ccf_dv, ccf_ml = bregma_to_ccf(
        samples_ap, samples_dv, samples_ml, bregma_lambda_distance
    )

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

    # 命中点 CCF -> Bregma 毫米坐标
    hit_bregma_ap, hit_bregma_dv, hit_bregma_ml = ccf_to_bregma(
        hit_ccf_ap, hit_ccf_dv, hit_ccf_ml, bregma_lambda_distance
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
