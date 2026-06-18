"""Core backend utilities.

This package contains pure configuration, coordinate transforms, atlas volume
loading, and probe sampling logic. HTTP route handlers live in Backend/routes.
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
    bregma_to_ccf,
    ccf_to_bregma,
    get_bregma_aligned_slice,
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
    "bregma_to_ccf",
    "ccf_to_bregma",
    "get_bregma_aligned_slice",
    "load_atlas_volumes",
    "sample_probe_areas",
]
