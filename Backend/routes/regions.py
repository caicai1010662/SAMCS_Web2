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

import math
import numpy as np
from fastapi import APIRouter, HTTPException
from core.coord import bregma_to_ccf, AP_SIZE, DV_SIZE, ML_SIZE

router = APIRouter()


def _validate_voxel_coords(ap: int, dv: int, ml: int):
    if not (0 <= ap < AP_SIZE and 0 <= dv < DV_SIZE and 0 <= ml < ML_SIZE):
        raise HTTPException(status_code=400, detail="坐标越界")


def register_region_routes(app, annotation_mmap):
    """
    将脑区查询路由注册到 FastAPI app。

    使用闭包模式注入 annotation_mmap，
    避免全局变量依赖。
    """

    @router.get("/get_voxel")
    def get_voxel(x: int, y: int, z: int):
        """
        单点查询：根据 CCF 坐标 (x, y, z) 返回该体素所属的脑区 ID。
        x=AP(前后), y=DV(深度), z=ML(左右)
        """
        _validate_voxel_coords(x, y, z)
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
        pitch_rad = math.radians(90 - pitch)
        rot_rad = math.radians(-rot)

        # 探针方向向量 (Bregma 空间，针尖→针尾)
        dx_ap = math.sin(rot_rad)
        dy_dv = math.cos(pitch_rad) * math.cos(rot_rad)
        dz_ml = math.sin(pitch_rad) * math.cos(rot_rad)

        # 采样参数
        max_depth = 1.0
        step_mm = 0.01
        depths = np.arange(0, max_depth + step_mm, step_mm)

        samples_ap = ap + dx_ap * depths
        samples_dv = dv + dy_dv * depths
        samples_ml = ml + dz_ml * depths

        # Bregma → CCF
        ccf_ap, ccf_dv, ccf_ml = bregma_to_ccf(samples_ap, samples_dv, samples_ml, bl)

        # 越界裁剪
        valid = (
            (ccf_ap >= 0) & (ccf_ap < AP_SIZE) &
            (ccf_dv >= 0) & (ccf_dv < DV_SIZE) &
            (ccf_ml >= 0) & (ccf_ml < ML_SIZE)
        )
        if not valid.any():
            return {"segments": [], "insertion_depth": 0}

        ccf_ap = ccf_ap[valid]
        ccf_dv = ccf_dv[valid]
        ccf_ml = ccf_ml[valid]
        depths_valid = depths[valid]

        # 查询标注
        region_ids = annotation_mmap[ccf_ap, ccf_dv, ccf_ml].astype(int)

        # 过滤脑外背景 (region_id <= 1)
        in_brain = region_ids > 1
        if not in_brain.any():
            return {"segments": [], "insertion_depth": 0}

        # 找到第一个入脑点作为深度零点
        brain_depths = depths_valid[in_brain]
        brain_regions = region_ids[in_brain]
        insertion_depth = float(brain_depths[0])

        # 压缩为分段 (连续相同ID合并)
        segments = []
        curr_id = brain_regions[0]
        curr_start = 0.0
        curr_end = 0.0

        for i in range(1, len(brain_regions)):
            rid = brain_regions[i]
            d = round(float(brain_depths[i] - insertion_depth), 3)
            if rid == curr_id:
                curr_end = d
            else:
                segments.append({
                    "depth_start": curr_start,
                    "depth_end": curr_end,
                    "region_id": int(curr_id),
                })
                curr_id = rid
                curr_start = d
                curr_end = d

        # 最后一段
        segments.append({
            "depth_start": curr_start,
            "depth_end": round(float(brain_depths[-1] - insertion_depth), 3),
            "region_id": int(curr_id),
        })

        return {"segments": segments, "insertion_depth": insertion_depth}

    app.include_router(router)
