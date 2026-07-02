from collections import OrderedDict

# =============================================================================
# routes/slices.py  -  切片 API 路由
#
# 本模块提供 10 个切片相关 HTTP 端点，分为三组坐标系：
#
#   Bregma 对齐切片（用户坐标系，含渲染与轮廓增强）：
#     GET /get_bregma_slice             灰度切片 (Nissl 模板 uint16)
#     GET /get_bregma_annotation_slice  标注切片 (脑区标签 int16)
#     GET /get_rendered_slice           预渲染 RGBA 切片
#     GET /get_slice_label_components   连通域标签锚点 (JSON)
#
#   探针对齐切片（斜切面，沿电极轴线展开）：
#     GET /get_probe_slice              灰度切片
#     GET /get_probe_annotation_slice   标注切片
#     GET /get_rendered_probe_slice     预渲染 RGBA
#     GET /get_probe_slice_label_components 标签锚点 (JSON)
#
#   CCF 原始切片（体素坐标系，零变换，性能最优）：
#     GET /get_slice                    灰度切片
#     GET /get_annotation_slice         标注切片
#
# 架构说明：
#   - 使用闭包注入模式：register_slice_routes(app, volume, volume)
#     将两份体数据 ndarray 注入路由函数闭包，避免模块级全局变量。
#     这使路由函数保持纯函数特征，便于测试。
#   - 校验逻辑与领域逻辑分离：_validate_* 在本模块做参数校验，
#     坐标计算委托给 core.coord。
# =============================================================================

from fastapi import APIRouter, HTTPException
from fastapi.responses import Response
from core.coord import (
    get_bregma_aligned_slice, get_probe_aligned_slice, validate_voxel_coords,
    VALID_PLANES, AP_SIZE, DV_SIZE, ML_SIZE,
)
from core.slice_rendering import (
    label_components, render_slice_rgba,
)

router = APIRouter()
SLICE_ARTIFACT_CACHE_LIMIT = 64

SLICE_CACHE_KIND_TEMPLATE = "template"
SLICE_CACHE_KIND_ANNOTATION = "annotation"
SLICE_CACHE_KIND_RENDERED = "rendered"
SLICE_CACHE_KIND_COMPONENTS = "components"


# --- 参数校验辅助函数 ---

def _validate_slice_request(plane: str, ap: int, ml: int, dv: int):
    """
    校验原始 CCF 切片请求参数。

    异常:
        HTTPException(400): 切面类型非法 或 体素坐标越界
    """
    if plane not in VALID_PLANES:
        raise HTTPException(status_code=400, detail="非法切面类型")
    try:
        validate_voxel_coords(ap, dv, ml)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


def _validate_bregma_slice_request(plane: str, bregma_lambda_distance: float):
    """
    校验 Bregma 对齐切片请求参数。

    B-L 距离合法范围 [3.0, 5.5] mm 覆盖了绝大多数小鼠品系的
    实测值（C57BL/6J 标准值 4.1 mm），超出此范围视为输入错误。

    异常:
        HTTPException(400): 切面类型非法 或 B-L 距离超出合理范围
    """
    if plane not in VALID_PLANES:
        raise HTTPException(status_code=400, detail="非法切面类型")
    if not (3.0 <= bregma_lambda_distance <= 5.5):
        raise HTTPException(status_code=400, detail="B-L 距离超出合理范围")


def _validate_probe_slice_request(bregma_lambda_distance: float, pitch: float, rotation: float):
    if not (3.0 <= bregma_lambda_distance <= 5.5):
        raise HTTPException(status_code=400, detail="B-L 距离超出合理范围")
    if not (0.0 <= pitch <= 90.0):
        raise HTTPException(status_code=400, detail="Pitch 超出合理范围")
    if not (-180.0 <= rotation <= 180.0):
        raise HTTPException(status_code=400, detail="Rotation 超出合理范围")


def _validate_render_mode(mode: str):
    if mode not in {"template", "annotation"}:
        raise HTTPException(status_code=400, detail="mode 参数必须为 template 或 annotation")


# --- 路由注册入口 ---

def register_slice_routes(app, template_volume, annotation_volume):
    """
    将切片端点注册到 FastAPI 应用。

    参数:
        app: FastAPI 应用实例
        template_volume: Nissl 模板体数据 ndarray
        annotation_volume: 标注矩阵体数据 ndarray

    注册后可用端点:
        GET /get_bregma_slice
        GET /get_bregma_annotation_slice
        GET /get_probe_slice
        GET /get_probe_annotation_slice
        GET /get_slice
        GET /get_annotation_slice
    """

    # In-memory slice artifact cache.
    #
    # This cache is intentionally process-local and non-persistent. Keys encode
    # the spatial request and artifact kind so raw slices, rendered RGBA images,
    # and label components cannot overwrite each other.
    slice_artifact_cache = OrderedDict()

    def _round_key(value):
        return round(float(value), 2)  # 0.01 mm = 1 voxel

    def _slice_artifact_get_or_set(key, factory):
        cached = slice_artifact_cache.get(key)
        if cached is not None:
            slice_artifact_cache.move_to_end(key)
            return cached

        value = factory()
        slice_artifact_cache[key] = value
        slice_artifact_cache.move_to_end(key)
        while len(slice_artifact_cache) > SLICE_ARTIFACT_CACHE_LIMIT:
            slice_artifact_cache.popitem(last=False)
        return value

    def _bregma_slice_key(kind, plane, ap, ml, dv, bregma_lambda_distance):
        return (
            "bregma", kind, plane, _round_key(ap), _round_key(ml), _round_key(dv),
            _round_key(bregma_lambda_distance),
        )

    def _probe_slice_key(kind, ap, ml, dv, pitch, rotation, bregma_lambda_distance):
        return (
            "probe", kind, _round_key(ap), _round_key(ml), _round_key(dv),
            _round_key(pitch), _round_key(rotation), _round_key(bregma_lambda_distance),
        )

    def _get_bregma_template(plane, ap, ml, dv, bregma_lambda_distance):
        return _slice_artifact_get_or_set(
            _bregma_slice_key(SLICE_CACHE_KIND_TEMPLATE, plane, ap, ml, dv, bregma_lambda_distance),
            lambda: get_bregma_aligned_slice(template_volume, plane, ap, ml, dv, bregma_lambda_distance),
        )

    def _get_bregma_annotation(plane, ap, ml, dv, bregma_lambda_distance):
        return _slice_artifact_get_or_set(
            _bregma_slice_key(SLICE_CACHE_KIND_ANNOTATION, plane, ap, ml, dv, bregma_lambda_distance),
            lambda: get_bregma_aligned_slice(annotation_volume, plane, ap, ml, dv, bregma_lambda_distance),
        )

    def _get_probe_template(ap, ml, dv, pitch, rotation, bregma_lambda_distance):
        return _slice_artifact_get_or_set(
            _probe_slice_key(SLICE_CACHE_KIND_TEMPLATE, ap, ml, dv, pitch, rotation, bregma_lambda_distance),
            lambda: get_probe_aligned_slice(template_volume, ap, ml, dv, pitch, rotation, bregma_lambda_distance),
        )

    def _get_probe_annotation(ap, ml, dv, pitch, rotation, bregma_lambda_distance):
        return _slice_artifact_get_or_set(
            _probe_slice_key(SLICE_CACHE_KIND_ANNOTATION, ap, ml, dv, pitch, rotation, bregma_lambda_distance),
            lambda: get_probe_aligned_slice(annotation_volume, ap, ml, dv, pitch, rotation, bregma_lambda_distance),
        )

    @router.get("/get_bregma_slice")
    def get_bregma_slice(plane: str = "coronal", ap: float = 0, ml: float = 0,
                         dv: float = 0, bregma_lambda_distance: float = 4.1):
        """
        Bregma 对齐灰度切片。

        在 Bregma 坐标系中定位切面位置，经坐标反变换后从 Nissl
        模板中采样。返回的 uint16 原始数据由前端渲染为灰度图。

        查询参数:
            plane: 切面类型 (coronal / sagittal / horizontal)
            ap:    Bregma AP 坐标 (mm)，coronal 时为此值固定
            ml:    Bregma ML 坐标 (mm)，sagittal 时为此值固定
            dv:    Bregma DV 坐标 (mm)，horizontal 时为此值固定
            bregma_lambda_distance: Bregma-Lambda distance (mm)，默认 4.1
        """
        _validate_bregma_slice_request(plane, bregma_lambda_distance)
        slice_2d = _get_bregma_template(plane, ap, ml, dv, bregma_lambda_distance)
        return Response(content=slice_2d.tobytes(), media_type="application/octet-stream")

    @router.get("/get_bregma_annotation_slice")
    def get_bregma_annotation_slice(plane: str = "coronal", ap: float = 0, ml: float = 0,
                                    dv: float = 0, bregma_lambda_distance: float = 4.1):
        """
        Bregma 对齐标注切片。

        与灰度切片的空间定位完全一致，但从标注矩阵中采样，
        返回的 int16 值直接对应 Allen CCF v3 脑区 ID。

        查询参数: 同 get_bregma_slice
        """
        _validate_bregma_slice_request(plane, bregma_lambda_distance)
        anno_slice = _get_bregma_annotation(plane, ap, ml, dv, bregma_lambda_distance)
        return Response(content=anno_slice.tobytes(), media_type="application/octet-stream")

    @router.get("/get_rendered_slice")
    def get_rendered_slice(plane: str = "coronal", ap: float = 0, ml: float = 0,
                           dv: float = 0, bregma_lambda_distance: float = 4.1, mode: str = "template"):
        _validate_bregma_slice_request(plane, bregma_lambda_distance)
        _validate_render_mode(mode)
        key = (SLICE_CACHE_KIND_RENDERED, mode) + _bregma_slice_key("rgba", plane, ap, ml, dv, bregma_lambda_distance)
        rgba = _slice_artifact_get_or_set(
            key,
            lambda: render_slice_rgba(
                _get_bregma_template(plane, ap, ml, dv, bregma_lambda_distance),
                _get_bregma_annotation(plane, ap, ml, dv, bregma_lambda_distance),
                mode,
            ),
        )
        return Response(content=rgba.tobytes(), media_type="application/octet-stream")

    @router.get("/get_slice_label_components")
    def get_slice_label_components(plane: str = "coronal", ap: float = 0, ml: float = 0,
                                   dv: float = 0, bregma_lambda_distance: float = 4.1, min_area: int = 80):
        _validate_bregma_slice_request(plane, bregma_lambda_distance)
        safe_min_area = max(1, min_area)
        key = (
            SLICE_CACHE_KIND_COMPONENTS,
            safe_min_area,
        ) + _bregma_slice_key(SLICE_CACHE_KIND_ANNOTATION, plane, ap, ml, dv, bregma_lambda_distance)
        return {
            "components": _slice_artifact_get_or_set(
                key,
                lambda: label_components(_get_bregma_annotation(plane, ap, ml, dv, bregma_lambda_distance), safe_min_area),
            )
        }

    @router.get("/get_probe_slice")
    def get_probe_slice(ap: float = 0, ml: float = 0, dv: float = 0,
                        pitch: float = 90, rotation: float = 0,
                        bregma_lambda_distance: float = 4.1):
        """
        电极轴向灰度切片。切面穿过当前 TargetPoint，并沿电极水平投影展开。
        """
        _validate_probe_slice_request(bregma_lambda_distance, pitch, rotation)
        slice_2d = _get_probe_template(ap, ml, dv, pitch, rotation, bregma_lambda_distance)
        return Response(content=slice_2d.tobytes(), media_type="application/octet-stream")

    @router.get("/get_probe_annotation_slice")
    def get_probe_annotation_slice(ap: float = 0, ml: float = 0, dv: float = 0,
                                   pitch: float = 90, rotation: float = 0,
                                   bregma_lambda_distance: float = 4.1):
        """
        电极轴向标注切片。几何定义与 /get_probe_slice 完全一致。
        """
        _validate_probe_slice_request(bregma_lambda_distance, pitch, rotation)
        anno_slice = _get_probe_annotation(ap, ml, dv, pitch, rotation, bregma_lambda_distance)
        return Response(content=anno_slice.tobytes(), media_type="application/octet-stream")

    @router.get("/get_rendered_probe_slice")
    def get_rendered_probe_slice(ap: float = 0, ml: float = 0, dv: float = 0,
                                 pitch: float = 90, rotation: float = 0,
                                 bregma_lambda_distance: float = 4.1, mode: str = "template"):
        _validate_probe_slice_request(bregma_lambda_distance, pitch, rotation)
        _validate_render_mode(mode)
        key = (SLICE_CACHE_KIND_RENDERED, mode) + _probe_slice_key("rgba", ap, ml, dv, pitch, rotation, bregma_lambda_distance)
        rgba = _slice_artifact_get_or_set(
            key,
            lambda: render_slice_rgba(
                _get_probe_template(ap, ml, dv, pitch, rotation, bregma_lambda_distance),
                _get_probe_annotation(ap, ml, dv, pitch, rotation, bregma_lambda_distance),
                mode,
            ),
        )
        return Response(content=rgba.tobytes(), media_type="application/octet-stream")

    @router.get("/get_probe_slice_label_components")
    def get_probe_slice_label_components(ap: float = 0, ml: float = 0, dv: float = 0,
                                         pitch: float = 90, rotation: float = 0,
                                         bregma_lambda_distance: float = 4.1, min_area: int = 80):
        _validate_probe_slice_request(bregma_lambda_distance, pitch, rotation)
        safe_min_area = max(1, min_area)
        key = (
            SLICE_CACHE_KIND_COMPONENTS,
            safe_min_area,
        ) + _probe_slice_key(SLICE_CACHE_KIND_ANNOTATION, ap, ml, dv, pitch, rotation, bregma_lambda_distance)
        return {
            "components": _slice_artifact_get_or_set(
                key,
                lambda: label_components(_get_probe_annotation(ap, ml, dv, pitch, rotation, bregma_lambda_distance), safe_min_area),
            )
        }

    @router.get("/get_slice")
    def get_slice(plane: str = "coronal", ap: int = 0, ml: int = 0, dv: int = 0):
        """
        原始 CCF 灰度切片。

        直接从 Nissl 模板矩阵沿指定轴切取一层，不做任何坐标变换。
        性能最优（仅一次 ndarray 切片操作），适用于需要体素精度
        的场景。

        查询参数:
            plane: 切面类型
            ap:    CCF AP 体素索引 (0~1319)，coronal 时为切面位置
            ml:    CCF ML 体素索引 (0~1139)，sagittal 时为切面位置
            dv:    CCF DV 体素索引 (0~799)，horizontal 时为切面位置
        """
        _validate_slice_request(plane, ap, ml, dv)
        if plane == "coronal":
            slice_2d = template_volume[ap, :, :]
        elif plane == "sagittal":
            slice_2d = template_volume[:, :, ml].T
        else:  # horizontal
            slice_2d = template_volume[:, dv, :]
        return Response(content=slice_2d.tobytes(), media_type="application/octet-stream")

    @router.get("/get_annotation_slice")
    def get_annotation_slice(plane: str = "coronal", ap: int = 0, ml: int = 0, dv: int = 0):
        """
        原始 CCF 标注切片。

        直接从标注矩阵沿指定轴切取一层，不做坐标变换。
        返回的 int16 值直接对应脑区 ID。

        查询参数: 同 get_slice
        """
        _validate_slice_request(plane, ap, ml, dv)
        if plane == "coronal":
            anno_slice = annotation_volume[ap, :, :]
        elif plane == "sagittal":
            anno_slice = annotation_volume[:, :, ml].T
        else:  # horizontal
            anno_slice = annotation_volume[:, dv, :]
        return Response(content=anno_slice.tobytes(), media_type="application/octet-stream")

    app.include_router(router)
