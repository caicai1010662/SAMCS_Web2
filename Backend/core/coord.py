# =============================================================================
# core/coord.py — Bregma ↔ CCF 坐标变换核心
#
# 包含完整的 Allen CCF v3 → Bregma 立体定位坐标变换链，
# 以及 Bregma 对齐切片网格生成与体素采样工具。
#
# 变换链 (与前端 getTransformMatrices 完全一致):
#   CCF体素 → 平移(-Bregma原点) → 各向异性缩放 → Z轴旋转(+5°) → Bregma mm
#   Bregma mm → Z轴旋转(-5°) → 反缩放 → 反平移 → CCF体素
#
# 关键参数:
#   BREGMA_CCF  = [520.0, 44.0, 570.5]   (10μm分辨率)
#   SCALE_MM    = [-1.031/100, 0.885/100, 0.952/100]
#   ROTATION_DEG = 5                       (Z轴偏转角)
# =============================================================================

import math
import numpy as np

# ═══════════════════════════════════════════════════════════
# 基准常量
# ═══════════════════════════════════════════════════════════

BREGMA_CCF = np.array([520.0, 44.0, 570.5])
SCALE_MM = np.array([-1.031 / 100, 0.885 / 100, 0.952 / 100])  # DV正值=腹侧
ROTATION_DEG = 5

# Allen CCF v3 体素矩阵尺寸 (10μm分辨率)
AP_SIZE = 1320
DV_SIZE = 800
ML_SIZE = 1140
STD_BL_DIST = 4.1

# 合法切面类型 — 领域常量，routes 层共享引用
VALID_PLANES = {"coronal", "sagittal", "horizontal"}


# ═══════════════════════════════════════════════════════════
# 共享校验工具
# ═══════════════════════════════════════════════════════════

def validate_voxel_coords(ap: int, dv: int, ml: int):
    """
    校验 CCF 体素坐标是否在有效体积范围内。

    任一轴越界则抛出 ValueError，由 routes 层转译为 HTTPException。
    """
    if not (0 <= ap < AP_SIZE and 0 <= dv < DV_SIZE and 0 <= ml < ML_SIZE):
        raise ValueError(f"坐标越界: ap={ap}, dv={dv}, ml={ml}")


# ═══════════════════════════════════════════════════════════
# 坐标变换
# ═══════════════════════════════════════════════════════════

def bregma_to_ccf(points_ap, points_dv, points_ml, bl_mm=4.1):
    """
    Bregma mm → CCF 体素坐标反算。

    参数:
        points_ap, points_dv, points_ml: 一维数组，Bregma空间坐标
        bl_mm: 个体B-L距离，用于各向异性缩放

    返回:
        (ccf_ap, ccf_dv, ccf_ml): 四舍五入后的整数体素坐标
    """
    scale_factor = bl_mm / STD_BL_DIST
    scale = SCALE_MM * scale_factor

    theta = math.radians(-ROTATION_DEG)  # 反向旋转
    cos_t, sin_t = math.cos(theta), math.sin(theta)

    # 反向旋转 Z 轴
    rx = points_ap * cos_t - points_dv * sin_t
    ry = points_ap * sin_t + points_dv * cos_t
    rz = points_ml

    # 反缩放
    sx = rx / scale[0]
    sy = ry / scale[1]
    sz = rz / scale[2]

    # 反平移
    ccf_ap = sx + BREGMA_CCF[0]
    ccf_dv = sy + BREGMA_CCF[1]
    ccf_ml = sz + BREGMA_CCF[2]

    return np.round(ccf_ap).astype(int), np.round(ccf_dv).astype(int), np.round(ccf_ml).astype(int)


def ccf_to_bregma(ccf_ap, ccf_dv, ccf_ml, bl_mm=4.1):
    """
    CCF 体素坐标 → Bregma mm 坐标的正向变换。

    变换链: 平移(-Bregma原点) → 各向异性缩放 → Z轴旋转(+5°)

    返回:
        (bregma_ap, bregma_dv, bregma_ml): 浮点数坐标 (mm)
    """
    scale_factor = bl_mm / STD_BL_DIST
    scale = SCALE_MM * scale_factor

    # 平移
    t_ap = ccf_ap - BREGMA_CCF[0]
    t_dv = ccf_dv - BREGMA_CCF[1]
    t_ml = ccf_ml - BREGMA_CCF[2]

    # 缩放
    rx = t_ap * scale[0]
    ry = t_dv * scale[1]
    rz = t_ml * scale[2]

    # Z轴旋转 +5°
    theta = math.radians(ROTATION_DEG)
    cos_t, sin_t = math.cos(theta), math.sin(theta)
    bregma_ap = rx * cos_t - ry * sin_t
    bregma_dv = rx * sin_t + ry * cos_t
    bregma_ml = rz

    return bregma_ap, bregma_dv, bregma_ml


# ═══════════════════════════════════════════════════════════
# Bregma 体积边界
# ═══════════════════════════════════════════════════════════

def bregma_volume_bounds(bl_mm: float):
    """
    计算整个 CCF 体积在 Bregma 空间中的包围盒。

    返回:
        {ap_min, ap_max, dv_min, dv_max, ml_min, ml_max}
    """
    corners = np.array([
        [0, 0, 0], [AP_SIZE - 1, 0, 0], [0, DV_SIZE - 1, 0], [AP_SIZE - 1, DV_SIZE - 1, 0],
        [0, 0, ML_SIZE - 1], [AP_SIZE - 1, 0, ML_SIZE - 1],
        [0, DV_SIZE - 1, ML_SIZE - 1], [AP_SIZE - 1, DV_SIZE - 1, ML_SIZE - 1],
    ], dtype=np.float32)
    b_ap, b_dv, b_ml = ccf_to_bregma(corners[:, 0], corners[:, 1], corners[:, 2], bl_mm)
    return {
        "ap_min": float(np.min(b_ap)), "ap_max": float(np.max(b_ap)),
        "dv_min": float(np.min(b_dv)), "dv_max": float(np.max(b_dv)),
        "ml_min": float(np.min(b_ml)), "ml_max": float(np.max(b_ml)),
    }


# ═══════════════════════════════════════════════════════════
# Bregma 对齐切片网格 & 采样
# ═══════════════════════════════════════════════════════════

def _axis_values(start: float, end: float, size: int):
    """生成均匀分布的坐标轴"""
    return np.linspace(start, end, size, dtype=np.float32)


def bregma_slice_grid(plane: str, ap_mm: float, ml_mm: float, dv_mm: float, bl_mm: float):
    """
    在 Bregma 空间中构建切面网格 → 反变换回 CCF 体素坐标。

    像素布局与前端一致:
      coronal   → W=ML, H=DV
      sagittal  → W=AP, H=DV
      horizontal→ W=ML, H=AP

    返回:
        (ccf_ap, ccf_dv, ccf_ml): 与输出图像同形状的 CCF 坐标网格
    """
    bounds = bregma_volume_bounds(bl_mm)
    ap_axis = _axis_values(bounds["ap_max"], bounds["ap_min"], AP_SIZE)
    dv_axis = _axis_values(bounds["dv_min"], bounds["dv_max"], DV_SIZE)
    ml_axis = _axis_values(bounds["ml_min"], bounds["ml_max"], ML_SIZE)

    if plane == "coronal":
        plane_ml, plane_dv = np.meshgrid(ml_axis, dv_axis)
        plane_ap = np.full_like(plane_dv, ap_mm, dtype=np.float32)
    elif plane == "sagittal":
        plane_ap, plane_dv = np.meshgrid(ap_axis, dv_axis)
        plane_ml = np.full_like(plane_ap, ml_mm, dtype=np.float32)
    else:  # horizontal
        plane_ml, plane_ap = np.meshgrid(ml_axis, ap_axis)
        plane_dv = np.full_like(plane_ap, dv_mm, dtype=np.float32)

    return bregma_to_ccf(plane_ap, plane_dv, plane_ml, bl_mm)


def sample_volume_nearest(volume, ccf_ap, ccf_dv, ccf_ml):
    """
    最近邻采样：从 volume[AP, DV, ML] 中按 CCF 坐标取点。
    越界部分填充 0。
    """
    out = np.zeros(ccf_ap.shape, dtype=volume.dtype)
    valid = (
        (ccf_ap >= 0) & (ccf_ap < AP_SIZE) &
        (ccf_dv >= 0) & (ccf_dv < DV_SIZE) &
        (ccf_ml >= 0) & (ccf_ml < ML_SIZE)
    )
    out[valid] = volume[ccf_ap[valid], ccf_dv[valid], ccf_ml[valid]]
    return out


def get_bregma_aligned_slice(volume, plane: str, ap: float, ml: float, dv: float, bl: float):
    """
    一站式 Bregma 对齐切片：
    在 Bregma 坐标系中定义切面 → 反变换回 CCF → 最近邻采样。

    参数:
        volume: np.memmap 或 np.ndarray，形状 (AP_SIZE, DV_SIZE, ML_SIZE)
        plane: 'coronal' | 'sagittal' | 'horizontal'
        ap, ml, dv: Bregma 空间坐标 (mm)
        bl: B-L 距离 (mm)

    返回:
        2D numpy 数组 (与原始 volume 同 dtype)
    """
    ccf_ap, ccf_dv, ccf_ml = bregma_slice_grid(plane, ap, ml, dv, bl)
    return sample_volume_nearest(volume, ccf_ap, ccf_dv, ccf_ml)
