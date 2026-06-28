"""
后端核心模块包 - 配置、坐标变换、体数据加载、探针采样、切片渲染。

本包不依赖任何 HTTP 框架（FastAPI 等），可脱离 Web 上下文
独立导入和单元测试。HTTP 路由处理逻辑位于 Backend/routes/ 中。

子模块：
    config.py          - 路径与运行参数
    coord.py           - Bregma <-> CCF 坐标变换、切片网格、采样
    volumes.py         - numpy 全量加载体数据到 RAM
    probe_sampling.py  - 探针轨迹脑区采样与 ContactPoint 搜索
    slice_rendering.py - 切片 RGBA 渲染与脑区轮廓路径提取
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
    PROBE_AXIS_END_MM,
    PROBE_AXIS_START_MM,
    PROBE_GUIDE_LENGTH_MM,
    PROBE_MAX_DEPTH_MM,
    PROBE_SHAFT_LENGTH_MM,
    PROBE_STEP_MM,
    find_surface_contact,
    sample_probe_areas,
)
from core.volumes import load_atlas_volumes

__all__ = [
    # config
    "ANNOTATION_PATH",
    "BASE_DIR",
    "DATA_DIR",
    "FRONTEND_DIR",
    "HOST",
    "PORT",
    "TEMPLATE_PATH",
    # coord  -  常量
    "AP_SIZE",
    "BREGMA_CCF",
    "DV_SIZE",
    "ML_SIZE",
    "ROTATION_DEG",
    "SCALE_MM",
    "STD_BL_DIST",
    "VALID_PLANES",
    # coord  -  函数
    "bregma_to_ccf",
    "ccf_to_bregma",
    "get_bregma_aligned_slice",
    "validate_voxel_coords",
    # probe_sampling
    "PROBE_AXIS_END_MM",
    "PROBE_AXIS_START_MM",
    "PROBE_GUIDE_LENGTH_MM",
    "PROBE_MAX_DEPTH_MM",
    "PROBE_SHAFT_LENGTH_MM",
    "PROBE_STEP_MM",
    "find_surface_contact",
    "sample_probe_areas",
    # volumes
    "load_atlas_volumes",
]
