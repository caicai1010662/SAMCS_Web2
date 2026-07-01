# =============================================================================
# routes/regions.py  -  脑区查询 API 路由
#
# 本模块提供 3 个脑区查询 HTTP 端点：
#
#   GET /get_voxel           - 单点查询：输入 CCF 体素坐标，返回该点脑区 ID
#   GET /get_probe_areas     - 探针轨迹采样：输入针尖 Bregma 坐标与角度，
#                             沿探针轴线采样，返回压缩后的脑区分段列表
#   GET /get_surface_contact - 脑表面接触点检测：沿进针方向搜索首个脑组织体素，
#                             返回 ContactPoint 的 Bregma 与 CCF 坐标
#
# 关键采样参数（定义在 core/probe_sampling.py）：
#   详见 core/probe_sampling.py 模块头部坐标系统说明
#
# 架构说明：
#   - 采用与 slices.py 一致的闭包注入模式，避免模块级全局变量
#   - 校验委托给 core.coord.validate_voxel_coords()
#   - 脑区标签含义见 data/structure_tree_safe_2017.csv
# =============================================================================

from collections import OrderedDict

from fastapi import APIRouter, HTTPException
from core.coord import validate_voxel_coords, AP_SIZE, DV_SIZE, ML_SIZE
from core.probe_sampling import (
    find_surface_contact, sample_probe_areas, sample_probe_axis_lookup,
)

router = APIRouter()
PROBE_AXIS_CACHE_LIMIT = 32


# --- 路由注册入口 ---

def register_region_routes(app, annotation_volume):
    """
    将脑区查询端点注册到 FastAPI 应用。

    参数:
        app: FastAPI 应用实例
        annotation_volume: 标注矩阵体数据 ndarray

    注册后可用端点:
        GET /get_voxel
        GET /get_probe_areas
    """
    probe_axis_cache = OrderedDict()

    def _round_key(value, digits=3):
        return round(float(value), digits)

    def _probe_axis_key(ap, ml, dv, pitch, rot, bl, axis_start, axis_end, axis_step):
        return (
            _round_key(ap), _round_key(ml), _round_key(dv),
            _round_key(pitch), _round_key(rot), _round_key(bl),
            _round_key(axis_start), _round_key(axis_end), _round_key(axis_step, 4),
        )

    def _probe_axis_get_or_set(key, factory):
        cached = probe_axis_cache.get(key)
        if cached is not None:
            probe_axis_cache.move_to_end(key)
            return cached

        value = factory()
        probe_axis_cache[key] = value
        probe_axis_cache.move_to_end(key)
        while len(probe_axis_cache) > PROBE_AXIS_CACHE_LIMIT:
            probe_axis_cache.popitem(last=False)
        return value

    @router.get("/get_voxel")
    def get_voxel(x: int, y: int, z: int):
        """
        单点脑区查询。

        根据 CCF 体素坐标 (x, y, z) 返回该体素在 Allen CCF v3
        标注矩阵中的脑区 ID。O(1) 的 ndarray 索引操作。

        查询参数:
            x: CCF AP 索引 (0~1319)，前后轴
            y: CCF DV 索引 (0~799)，背腹轴
            z: CCF ML 索引 (0~1139)，内外轴

        返回:
            {"status": "success", "region_id": int}
        """
        try:
            validate_voxel_coords(x, y, z)
        except ValueError as e:
            raise HTTPException(status_code=400, detail=str(e))
        region_id = int(annotation_volume[x, y, z])
        return {"status": "success", "region_id": region_id}

    @router.get("/get_probe_areas")
    def get_probe_areas(ap: float, ml: float, dv: float,
                        pitch: float = 90, rot: float = 0, bl: float = 4.1,
                        depth: float = None,
                        axis_start: float = -3.840,
                        axis_end: float = 1.160):
        """
        探针轨迹脑区采样。

        沿探针轴线等距采样，在标注矩阵中查询每个点的
        脑区 ID，然后将连续相同脑区合并为分段。

        查询参数:
            ap:    针尖 Bregma AP 坐标 (mm)
            ml:    针尖 Bregma ML 坐标 (mm)
            dv:    针尖 Bregma DV 坐标 (mm)
            pitch: 进针俯仰角 (度), 90°=垂直向下, 0°=水平
            rot:   进针旋转角 (度), 0°=水平分量指向 AP
            bl:    B-L 距离 (mm)

        返回:
            {
                "segments": [
                    {
                        "depth_start": 0.0,       # 分段起始深度 (mm)
                        "depth_end":   0.15,      # 分段终止深度 (mm)
                        "region_id":   315,       # 脑区 ID
                    },
                    ...
                ],
                "insertion_depth": 0.05,          # 针尖到脑表面的深度 (mm)
                "max_depth": 1.160                # 本次采样的总深度 (mm)
            }
        """
        return sample_probe_areas(annotation_volume, ap, ml, dv, pitch, rot, bl, depth, axis_start, axis_end)

    @router.get("/prepare_probe_axis")
    def prepare_probe_axis(ap: float, ml: float, dv: float,
                           pitch: float = 90, rot: float = 0, bl: float = 4.1,
                           axis_start: float = -3.840,
                           axis_end: float = 6.160,
                           axis_step: float = 0.001):
        """
        Precompute a dense absolute-depth lookup for one fixed probe axis.

        The frontend uses this during high-frequency motor Depth updates:
        it maps the current Depth to region_id locally, and slices this same
        lookup into physical probe strip segments without issuing per-frame
        HTTP requests.
        """
        if not (3.0 <= bl <= 5.5):
            raise HTTPException(status_code=400, detail="B-L 距离超出合理范围")
        if not (0.0 <= pitch <= 90.0):
            raise HTTPException(status_code=400, detail="Pitch 超出合理范围")
        if not (-180.0 <= rot <= 180.0):
            raise HTTPException(status_code=400, detail="Rot 超出合理范围")
        if not (0.0005 <= axis_step <= 0.05):
            raise HTTPException(status_code=400, detail="axis_step 超出合理范围")
        if abs(axis_end - axis_start) / axis_step > 50000:
            raise HTTPException(status_code=400, detail="axis lookup 采样点过多")

        key = _probe_axis_key(ap, ml, dv, pitch, rot, bl, axis_start, axis_end, axis_step)
        axis = _probe_axis_get_or_set(
            key,
            lambda: sample_probe_axis_lookup(
                annotation_volume, ap, ml, dv, pitch, rot, bl,
                axis_start, axis_end, axis_step,
            ),
        )
        return axis

    @router.get("/get_surface_contact")
    def get_surface_contact(ap: float = 0, ml: float = 0, dv: float = 0,
                            pitch: float = 90, rot: float = 0, bl: float = 4.1,
                            depth: float = 5.0):
        """
        探针-脑表面接触点检测。

        沿进针方向在标注矩阵中推进采样，返回首个脑组织体素的
        Bregma 毫米坐标和 CCF 体素坐标。用于碰撞检测和入脑点标记。

        查询参数:
            ap, ml, dv: 针尖 Bregma 坐标 (mm)
            pitch, rot: 进针角度 (度)
            bl: B-L 距离 (mm)
            depth: 最大搜索深度 (mm)，默认 5.0

        返回:
            {
                "has_contact": true,
                "bregma": {"ap": 1.234, "dv": -2.567, "ml": 0.890},
                "ccf": {"ap": 520, "dv": 400, "ml": 570},
                "distance_from_tip": 1.234
            }
        """
        return find_surface_contact(annotation_volume, ap, ml, dv, pitch, rot, bl, depth)

    app.include_router(router)
