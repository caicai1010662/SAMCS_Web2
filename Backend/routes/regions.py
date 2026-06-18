# =============================================================================
# routes/regions.py — 脑区查询 API 路由
#
# 提供两组接口:
#   GET /get_voxel       — 单点脑区查询
#   GET /get_probe_areas — 探针轨迹脑区采样
#
# 采样参数:
#   max_depth = 1.0 mm  — 沿探针方向的采样总深度
#   step_mm   = 0.01 mm — 采样步长 (每步一个采样点)
# =============================================================================

from fastapi import APIRouter, HTTPException
from core.coord import validate_voxel_coords, AP_SIZE, DV_SIZE, ML_SIZE
from core.probe_sampling import sample_probe_areas

router = APIRouter()


def register_region_routes(app, annotation_mmap):
    """
    将脑区查询路由注册到 FastAPI app。

    使用闭包模式注入 annotation_mmap —— 避免模块级全局变量，
    同时保持路由函数可访问 mmap 对象。这是 FastAPI 中处理大体积
    只读数据的推荐模式。
    """

    @router.get("/get_voxel")
    def get_voxel(x: int, y: int, z: int):
        """
        单点查询：根据 CCF 坐标 (x, y, z) 返回该体素所属的脑区 ID。
        x=AP(前后), y=DV(深度), z=ML(左右)
        """
        try:
            validate_voxel_coords(x, y, z)
        except ValueError as e:
            raise HTTPException(status_code=400, detail=str(e))
        region_id = int(annotation_mmap[x, y, z])
        return {"status": "success", "region_id": region_id}

    @router.get("/get_probe_areas")
    def get_probe_areas(ap: float, ml: float, dv: float,
                        pitch: float = 0, rot: float = 0, bl: float = 4.1):
        """
        沿探针轨迹采样脑区段，返回分段列表。

        参数:
            ap, ml, dv — 针尖 Bregma 坐标 (mm)
            pitch, rot — 进针角度 (度): 0°=垂直进针, 90°=水平
            bl — B-L 距离 (mm)

        返回:
            {segments: [{depth_start, depth_end, region_id}], insertion_depth}
        """
        return sample_probe_areas(annotation_mmap, ap, ml, dv, pitch, rot, bl)

    app.include_router(router)
