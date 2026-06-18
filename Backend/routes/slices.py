# =============================================================================
# routes/slices.py — 切片 API 路由
#
# 提供四组切面接口:
#   GET /get_bregma_slice            — Bregma 对齐灰度切片 (uint16)
#   GET /get_bregma_annotation_slice — Bregma 对齐标注切片 (int32/16/8)
#   GET /get_slice                   — 原始 CCF 灰度切片
#   GET /get_annotation_slice        — 原始 CCF 标注切片
# =============================================================================

from fastapi import APIRouter, HTTPException
from fastapi.responses import Response
from core.coord import get_bregma_aligned_slice, AP_SIZE, DV_SIZE, ML_SIZE

router = APIRouter()

VALID_PLANES = {"coronal", "sagittal", "horizontal"}


def _validate_voxel_coords(ap: int, dv: int, ml: int):
    if not (0 <= ap < AP_SIZE and 0 <= dv < DV_SIZE and 0 <= ml < ML_SIZE):
        raise HTTPException(status_code=400, detail="坐标越界")


def _validate_slice_request(plane: str, ap: int, ml: int, dv: int):
    if plane not in VALID_PLANES:
        raise HTTPException(status_code=400, detail="非法切面类型")
    _validate_voxel_coords(ap, dv, ml)


def _validate_bregma_slice_request(plane: str, bl: float):
    if plane not in VALID_PLANES:
        raise HTTPException(status_code=400, detail="非法切面类型")
    if not (3.0 <= bl <= 5.5):
        raise HTTPException(status_code=400, detail="B-L 距离超出合理范围")


# ═══════════════════════════════════════════════════════════
# Bregma 对齐切片 (灰度 + 标注)
# ═══════════════════════════════════════════════════════════

def register_slice_routes(app, template_mmap, annotation_mmap):
    """
    将切片路由注册到 FastAPI app。

    使用闭包模式将 mmap volume 对象注入路由，
    避免全局变量依赖，保持模块独立可测。
    """

    @router.get("/get_bregma_slice")
    def get_bregma_slice(plane: str = "coronal", ap: float = 0, ml: float = 0,
                         dv: float = 0, bl: float = 4.1):
        """Bregma 对齐灰度切片 (Nissl 模板)"""
        _validate_bregma_slice_request(plane, bl)
        slice_2d = get_bregma_aligned_slice(template_mmap, plane, ap, ml, dv, bl)
        return Response(content=slice_2d.tobytes(), media_type="application/octet-stream")

    @router.get("/get_bregma_annotation_slice")
    def get_bregma_annotation_slice(plane: str = "coronal", ap: float = 0, ml: float = 0,
                                    dv: float = 0, bl: float = 4.1):
        """Bregma 对齐标注切片 (脑区标签)"""
        _validate_bregma_slice_request(plane, bl)
        anno_slice = get_bregma_aligned_slice(annotation_mmap, plane, ap, ml, dv, bl)
        return Response(content=anno_slice.tobytes(), media_type="application/octet-stream")

    # ═══════════════════════════════════════════════════════════
    # 原始 CCF 切片 (灰度 + 标注)
    # ═══════════════════════════════════════════════════════════

    @router.get("/get_slice")
    def get_slice(plane: str = "coronal", ap: int = 0, ml: int = 0, dv: int = 0):
        """原始 CCF 灰度切面 (Nissl 模板)"""
        _validate_slice_request(plane, ap, ml, dv)
        if plane == "coronal":
            slice_2d = template_mmap[ap, :, :]
        elif plane == "sagittal":
            slice_2d = template_mmap[:, :, ml].T
        else:  # horizontal
            slice_2d = template_mmap[:, dv, :]
        return Response(content=slice_2d.tobytes(), media_type="application/octet-stream")

    @router.get("/get_annotation_slice")
    def get_annotation_slice(plane: str = "coronal", ap: int = 0, ml: int = 0, dv: int = 0):
        """原始 CCF 标注切面 (脑区标签)"""
        _validate_slice_request(plane, ap, ml, dv)
        if plane == "coronal":
            anno_slice = annotation_mmap[ap, :, :]
        elif plane == "sagittal":
            anno_slice = annotation_mmap[:, :, ml].T
        else:  # horizontal
            anno_slice = annotation_mmap[:, dv, :]
        return Response(content=anno_slice.tobytes(), media_type="application/octet-stream")

    app.include_router(router)
