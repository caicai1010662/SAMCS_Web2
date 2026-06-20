# =============================================================================
# core/coord.py — Bregma ↔ CCF 坐标变换核心
#
# 本模块是 SAMCS 后端所有空间计算的基础，包含：
#   - Allen CCF v3 体素空间与 Bregma 毫米空间的相互变换
#   - CCF 体积在 Bregma 空间中的包围盒计算
#   - Bregma 对齐切片网格的生成
#   - 最近邻体素采样
#   - 共享的坐标校验工具
#
# 变换链（与前端 getTransformMatrices 数学上完全一致）：
#
#   CCF 体素 → Bregma mm (正向)：
#     1. 平移：减去 Bregma 原点 CCF 坐标
#     2. 缩放：乘以各向异性缩放系数（含个体 B-L 校正）
#     3. 旋转：绕 Z 轴旋转 +5°（Allen 标准偏转角）
#
#   Bregma mm → CCF 体素 (逆向)：
#     1. 旋转：绕 Z 轴旋转 -5°
#     2. 反缩放：除以各向异性缩放系数
#     3. 反平移：加回 Bregma 原点 CCF 坐标
#
# 关键参数：
#   BREGMA_CCF  = [520.0, 44.0, 570.5]   10μm 分辨率下的 Bregma 点
#   SCALE_MM    = [-1.031/100, 0.885/100, 0.952/100]
#   ROTATION_DEG = 5                      Z 轴偏转角（度）
#   STD_BL_DIST  = 4.1                    C57BL/6J 标准 B-L 距离 (mm)
# =============================================================================

import math
import numpy as np

# ═══════════════════════════════════════════════════════════════════════════
# 基准常量
# ═══════════════════════════════════════════════════════════════════════════

# Bregma 点在 CCF 体素空间中的坐标（Allen CCF v3，10 μm 分辨率）
BREGMA_CCF = np.array([520.0, 44.0, 570.5])

# 各向异性缩放系数：将 CCF 体素坐标转换为毫米坐标
#   [0] AP 轴：-1.031/100 → 负号使得前侧为正
#   [1] DV 轴： 0.885/100 → 正值 = 腹侧方向
#   [2] ML 轴： 0.952/100 → 正值 = 右侧
SCALE_MM = np.array([-1.031 / 100, 0.885 / 100, 0.952 / 100])

# Z 轴偏转角：Allen CCF v3 的冠状面与 Bregma 标准冠状面存在约 5° 偏转
ROTATION_DEG = 5

# Allen CCF v3 体素矩阵各轴尺寸（10 μm 分辨率）
AP_SIZE = 1320   # 前后轴 (Anterior-Posterior)
DV_SIZE = 800    # 背腹轴 (Dorsal-Ventral)
ML_SIZE = 1140   # 内外轴 (Medial-Lateral)

# C57BL/6J 标准 Bregma-Lambda 距离，用于个体差异缩放校正
STD_BL_DIST = 4.1  # mm

# 合法切面类型集合 — 由 routes 层共享引用，避免多处硬编码
VALID_PLANES = {"coronal", "sagittal", "horizontal"}


# ═══════════════════════════════════════════════════════════════════════════
# 共享校验工具
# ═══════════════════════════════════════════════════════════════════════════

def validate_voxel_coords(ap: int, dv: int, ml: int):
    """
    校验 CCF 体素坐标是否位于有效体积范围内。

    任何一轴越界即抛出 ValueError，由 routes 层捕获后
    转译为 HTTP 400 响应。

    异常:
        ValueError: 任一轴坐标超出 [0, SIZE-1] 区间
    """
    if not (0 <= ap < AP_SIZE and 0 <= dv < DV_SIZE and 0 <= ml < ML_SIZE):
        raise ValueError(f"坐标越界: ap={ap}, dv={dv}, ml={ml}")


# ═══════════════════════════════════════════════════════════════════════════
# 坐标变换
# ═══════════════════════════════════════════════════════════════════════════

def bregma_to_ccf(points_ap, points_dv, points_ml, bl_mm=4.1):
    """
    Bregma 毫米坐标 → CCF 体素坐标（逆向变换）。

    将探针针尖或轨迹点的 Bregma 空间坐标反算回 CCF 体素索引，
    用于在标注矩阵中查询对应脑区。

    参数:
        points_ap, points_dv, points_ml: 一维数组，Bregma 空间坐标 (mm)
        bl_mm: 个体 B-L 距离 (mm)，默认 C57BL/6J 标准值 4.1

    返回:
        (ccf_ap, ccf_dv, ccf_ml): 四舍五入后的整数体素坐标三元组
    """
    scale_factor = bl_mm / STD_BL_DIST
    scale = SCALE_MM * scale_factor

    # 绕 Z 轴反向旋转（-5°）
    theta = math.radians(-ROTATION_DEG)
    cos_t, sin_t = math.cos(theta), math.sin(theta)

    rx = points_ap * cos_t - points_dv * sin_t
    ry = points_ap * sin_t + points_dv * cos_t
    rz = points_ml                     # ML 轴不参与旋转

    # 反缩放
    sx = rx / scale[0]
    sy = ry / scale[1]
    sz = rz / scale[2]

    # 反平移：加回 Bregma 原点
    ccf_ap = sx + BREGMA_CCF[0]
    ccf_dv = sy + BREGMA_CCF[1]
    ccf_ml = sz + BREGMA_CCF[2]

    return np.round(ccf_ap).astype(int), np.round(ccf_dv).astype(int), np.round(ccf_ml).astype(int)


def ccf_to_bregma(ccf_ap, ccf_dv, ccf_ml, bl_mm=4.1):
    """
    CCF 体素坐标 → Bregma 毫米坐标（正向变换）。

    用于计算整个 CCF 体积在 Bregma 空间中的边界，
    以及脑模型生成时的坐标烘焙。

    参数:
        ccf_ap, ccf_dv, ccf_ml: CCF 体素索引（可为数组或标量）
        bl_mm: 个体 B-L 距离 (mm)

    返回:
        (bregma_ap, bregma_dv, bregma_ml): Bregma 毫米坐标（浮点数）
    """
    scale_factor = bl_mm / STD_BL_DIST
    scale = SCALE_MM * scale_factor

    # 平移：减去 Bregma 原点
    t_ap = ccf_ap - BREGMA_CCF[0]
    t_dv = ccf_dv - BREGMA_CCF[1]
    t_ml = ccf_ml - BREGMA_CCF[2]

    # 各向异性缩放
    rx = t_ap * scale[0]
    ry = t_dv * scale[1]
    rz = t_ml * scale[2]

    # 绕 Z 轴正向旋转 +5°
    theta = math.radians(ROTATION_DEG)
    cos_t, sin_t = math.cos(theta), math.sin(theta)
    bregma_ap = rx * cos_t - ry * sin_t
    bregma_dv = rx * sin_t + ry * cos_t
    bregma_ml = rz                  # ML 轴不参与旋转

    return bregma_ap, bregma_dv, bregma_ml


# ═══════════════════════════════════════════════════════════════════════════
# Bregma 空间体积边界
# ═══════════════════════════════════════════════════════════════════════════

def bregma_volume_bounds(bl_mm: float):
    """
    计算整个 CCF 体积在 Bregma 空间中的轴向包围盒 (AABB)。

    取 CCF 体积的 8 个角点，逐一正向变换到 Bregma 空间后
    取各轴 min/max，得到 Bregma 坐标系下的可达范围。

    参数:
        bl_mm: 个体 B-L 距离 (mm)

    返回:
        dict: {"ap_min", "ap_max", "dv_min", "dv_max", "ml_min", "ml_max"}
              所有值均为 float，单位 mm
    """
    corners = np.array([
        [0, 0, 0],
        [AP_SIZE - 1, 0, 0],
        [0, DV_SIZE - 1, 0],
        [AP_SIZE - 1, DV_SIZE - 1, 0],
        [0, 0, ML_SIZE - 1],
        [AP_SIZE - 1, 0, ML_SIZE - 1],
        [0, DV_SIZE - 1, ML_SIZE - 1],
        [AP_SIZE - 1, DV_SIZE - 1, ML_SIZE - 1],
    ], dtype=np.float32)
    b_ap, b_dv, b_ml = ccf_to_bregma(corners[:, 0], corners[:, 1], corners[:, 2], bl_mm)
    return {
        "ap_min": float(np.min(b_ap)), "ap_max": float(np.max(b_ap)),
        "dv_min": float(np.min(b_dv)), "dv_max": float(np.max(b_dv)),
        "ml_min": float(np.min(b_ml)), "ml_max": float(np.max(b_ml)),
    }


# ═══════════════════════════════════════════════════════════════════════════
# Bregma 对齐切片网格 & 采样
# ═══════════════════════════════════════════════════════════════════════════

def _axis_values(start: float, end: float, size: int):
    """
    生成从 start 到 end 的均匀分布坐标轴。

    返回:
        np.ndarray, shape=(size,), dtype=float32
    """
    return np.linspace(start, end, size, dtype=np.float32)


def bregma_slice_grid(plane: str, ap_mm: float, ml_mm: float, dv_mm: float, bl_mm: float):
    """
    在 Bregma 空间中构建切面网格，然后反变换回 CCF 体素坐标。

    这是 Bregma 对齐切片的核心步骤：
        1. 根据 plane 类型确定两个自由轴和一个固定轴
        2. 在两个自由轴上生成均匀采样网格（覆盖整个脑体积范围）
        3. 固定轴填入用户指定的 Bregma 坐标
        4. 将网格上每个点的 Bregma 坐标反变换为 CCF 体素坐标

    像素布局（与前端 Canvas 2D 一致）：
        coronal    → 宽度 = ML 轴, 高度 = DV 轴   (AP 固定)
        sagittal   → 宽度 = AP 轴, 高度 = DV 轴   (ML 固定)
        horizontal → 宽度 = ML 轴, 高度 = AP 轴   (DV 固定)

    参数:
        plane: 切面类型，"coronal" | "sagittal" | "horizontal"
        ap_mm, ml_mm, dv_mm: 切面在 Bregma 空间中的定位坐标 (mm)
        bl_mm: 个体 B-L 距离 (mm)

    返回:
        (ccf_ap, ccf_dv, ccf_ml): 三个与输出图像同形状的 2D 数组，
        包含每个像素对应的 CCF 体素坐标（整数）
    """
    bounds = bregma_volume_bounds(bl_mm)
    ap_axis = _axis_values(bounds["ap_max"], bounds["ap_min"], AP_SIZE)
    dv_axis = _axis_values(bounds["dv_min"], bounds["dv_max"], DV_SIZE)
    ml_axis = _axis_values(bounds["ml_min"], bounds["ml_max"], ML_SIZE)

    if plane == "coronal":
        # 冠状面：X=ML(宽) × Y=DV(高)，AP 固定
        plane_ml, plane_dv = np.meshgrid(ml_axis, dv_axis)
        plane_ap = np.full_like(plane_dv, ap_mm, dtype=np.float32)
    elif plane == "sagittal":
        # 矢状面：X=AP(宽) × Y=DV(高)，ML 固定
        plane_ap, plane_dv = np.meshgrid(ap_axis, dv_axis)
        plane_ml = np.full_like(plane_ap, ml_mm, dtype=np.float32)
    else:  # horizontal
        # 水平面：X=ML(宽) × Y=AP(高)，DV 固定
        plane_ml, plane_ap = np.meshgrid(ml_axis, ap_axis)
        plane_dv = np.full_like(plane_ap, dv_mm, dtype=np.float32)

    return bregma_to_ccf(plane_ap, plane_dv, plane_ml, bl_mm)


def _probe_horizontal_axis(pitch_deg: float, rot_deg: float):
    """
    Return the probe direction projected onto the Bregma AP/ML plane.
    The formula intentionally matches the frontend probe direction convention.
    """
    pitch = math.radians(pitch_deg)
    rot = math.radians(rot_deg)
    ap = math.cos(pitch) * math.cos(rot)
    ml = math.cos(pitch) * math.sin(rot)
    length = math.hypot(ap, ml)
    if length < 1e-6:
        return 0.0, 1.0
    return ap / length, ml / length


def _probe_slice_width(x_ap: float, x_ml: float):
    """
    Return the pixel width for a probe-aligned slice.

    The width follows the projected AP/ML span in voxel units. This keeps
    degenerate probe planes identical to their canonical planes:
    vertical pitch -> coronal width (ML_SIZE), rot=0 horizontal -> sagittal
    width (AP_SIZE).
    """
    return int(math.ceil(abs(x_ap) * (AP_SIZE - 1) + abs(x_ml) * (ML_SIZE - 1))) + 1


def probe_aligned_slice_grid(ap_mm: float, ml_mm: float, dv_mm: float,
                             pitch_deg: float, rot_deg: float, bl_mm: float):
    """
    Build a probe-aligned oblique slice in Bregma space.

    X axis: horizontal projection of the probe direction on AP/ML.
    Y axis: Bregma DV, spanning the whole brain DV range.
    Center: current TargetPoint. The AP/ML span is chosen by projecting the
    Bregma volume bounding box onto the X axis, so the slice covers the brain.
    """
    bounds = bregma_volume_bounds(bl_mm)
    x_ap, x_ml = _probe_horizontal_axis(pitch_deg, rot_deg)

    corners = np.array([
        [bounds["ap_min"], bounds["ml_min"]],
        [bounds["ap_min"], bounds["ml_max"]],
        [bounds["ap_max"], bounds["ml_min"]],
        [bounds["ap_max"], bounds["ml_max"]],
    ], dtype=np.float32)
    projections = (corners[:, 0] - ap_mm) * x_ap + (corners[:, 1] - ml_mm) * x_ml
    width = _probe_slice_width(x_ap, x_ml)
    x_axis = _axis_values(float(np.min(projections)), float(np.max(projections)), width)
    dv_axis = _axis_values(bounds["dv_min"], bounds["dv_max"], DV_SIZE)

    plane_x, plane_dv = np.meshgrid(x_axis, dv_axis)
    plane_ap = ap_mm + plane_x * x_ap
    plane_ml = ml_mm + plane_x * x_ml

    return bregma_to_ccf(plane_ap, plane_dv, plane_ml, bl_mm)


def sample_volume_nearest(volume, ccf_ap, ccf_dv, ccf_ml):
    """
    从体数据中按 CCF 坐标执行最近邻采样。

    先创建一个与坐标网格同形状的零数组，然后仅对有效坐标
    （位于 [0, SIZE-1] 范围内的）填入体数据值。越界区域保持为零。

    参数:
        volume: np.memmap 或 np.ndarray, shape=(AP_SIZE, DV_SIZE, ML_SIZE)
        ccf_ap, ccf_dv, ccf_ml: 2D 整数数组，CCF 体素坐标网格

    返回:
        2D numpy 数组，dtype 与 volume 一致，越界区域值为 0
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
    一站式 Bregma 对齐切片接口。

    将以下三步封装为单个调用：
        bregma_slice_grid() → 构建 Bregma 网格并反变换到 CCF
        sample_volume_nearest() → 从体数据中最近邻采样

    参数:
        volume: 体数据数组, shape=(AP_SIZE, DV_SIZE, ML_SIZE)
        plane: 切面类型，"coronal" | "sagittal" | "horizontal"
        ap, ml, dv: Bregma 空间坐标 (mm)，固定轴取对应值
        bl: 个体 B-L 距离 (mm)

    返回:
        2D numpy 数组，dtype 与 volume 一致
    """
    ccf_ap, ccf_dv, ccf_ml = bregma_slice_grid(plane, ap, ml, dv, bl)
    return sample_volume_nearest(volume, ccf_ap, ccf_dv, ccf_ml)


def get_probe_aligned_slice(volume, ap: float, ml: float, dv: float,
                            pitch: float, rot: float, bl: float):
    """
    One-stop sampler for the probe-aligned 2D slice.
    Output width follows the projected AP/ML axis, matching the frontend
    probe geometry. For pitch=90 this is identical to a coronal slice.
    """
    ccf_ap, ccf_dv, ccf_ml = probe_aligned_slice_grid(ap, ml, dv, pitch, rot, bl)
    return sample_volume_nearest(volume, ccf_ap, ccf_dv, ccf_ml)
