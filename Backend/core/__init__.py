"""后端核心模块 — 配置、坐标变换、体数据加载、探针采样。

本包不依赖任何 HTTP 框架，可独立导入和测试。
路由处理逻辑在 Backend/routes/ 中。
"""

from core.config import (
    ANNOTATION_PATH,
    BASE_DIR,
    DATA_DIR,
    FRONTEND_DIR,
    HOST,
    PORT,
    TEMPLATE_PATH,
)
from core.coord import (
    AP_SIZE,
    BREGMA_CCF,
    DV_SIZE,
    ML_SIZE,
    ROTATION_DEG,
    SCALE_MM,
    STD_BL_DIST,
    VALID_PLANES,
    bregma_to_ccf,
    ccf_to_bregma,
    get_bregma_aligned_slice,
    validate_voxel_coords,
)
from core.probe_sampling import (
    PROBE_MAX_DEPTH_MM,
    PROBE_STEP_MM,
    sample_probe_areas,
)
from core.volumes import load_atlas_volumes

__all__ = [
    "ANNOTATION_PATH",
    "AP_SIZE",
    "BASE_DIR",
    "BREGMA_CCF",
    "DATA_DIR",
    "DV_SIZE",
    "FRONTEND_DIR",
    "HOST",
    "ML_SIZE",
    "PORT",
    "PROBE_MAX_DEPTH_MM",
    "PROBE_STEP_MM",
    "ROTATION_DEG",
    "SCALE_MM",
    "STD_BL_DIST",
    "TEMPLATE_PATH",
    "VALID_PLANES",
    "bregma_to_ccf",
    "ccf_to_bregma",
    "get_bregma_aligned_slice",
    "load_atlas_volumes",
    "sample_probe_areas",
    "validate_voxel_coords",
]
