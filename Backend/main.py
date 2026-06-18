# =============================================================================
# SAMCS 后端服务 — 小鼠脑立体定位导航引擎
#
# 功能：通过 FastAPI 提供 Allen CCF v3 脑图谱数据的 HTTP 接口
# 数据流：双通道模式（灰度模板 + 彩色标注矩阵），均使用内存映射零拷贝
#
# ╔══════════════════════════════════════════════════════════╗
# ║  参数速查                                                ║
# ╠══════════════════════════════════════════════════════════╣
# ║  📐 BREGMA_CCF  = [520.0, 44.0, 570.5]                  ║
# ║  📐 SCALE_MM   = [-1.031/100, 0.885/100, 0.952/100]    ║
# ║  🔧 ROTATION_DEG = 5          (CCF Z轴偏转角)           ║
# ║  🔧 PORT        = 8000         (监听端口)               ║
# ║  🔧 max_depth   = 3.0          (探针采样最大深度 mm)     ║
# ║  🔧 step_mm     = 0.02         (探针采样步长 mm)         ║
# ╚══════════════════════════════════════════════════════════╝
# =============================================================================

import math
import numpy as np
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import Response, FileResponse
from fastapi.staticfiles import StaticFiles
import uvicorn
import os
import socket

# ═══════════════════════════════════════════════════════════
# FastAPI 应用初始化 & CORS & GZip
# ═══════════════════════════════════════════════════════════
app = FastAPI()

# 跨域资源共享：允许前端（可能运行在不同端口）访问后端 API
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],      # 生产环境应限制为具体域名
    allow_methods=["*"],
    allow_headers=["*"],
)

# ═══════════════════════════════════════════════════════════
# 路径解析 & 数据文件映射
# ═══════════════════════════════════════════════════════════
BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(BASE_DIR, "Data")
FRONTEND_DIR = os.path.join(BASE_DIR, "Frontend")

# Allen CCF v3 脑图谱的两个核心文件（10 微米分辨率）
#   - annotation: 脑区标签矩阵（每个体素的值为脑区 ID）
#   - template:   灰度模板矩阵（Nissl 染色强度值）
ANNOTATION_PATH = os.path.join(DATA_DIR, "annotation_volume_10um_by_index.npy")
TEMPLATE_PATH = os.path.join(DATA_DIR, "template_volume_10um.npy")

AP_SIZE = 1320
DV_SIZE = 800
ML_SIZE = 1140
VALID_PLANES = {"coronal", "sagittal", "horizontal"}

# 将整个 Data 文件夹挂载为静态文件目录，前端可直接获取 .obj 模型和 .csv 字典
app.mount("/models", StaticFiles(directory=DATA_DIR), name="models")

# 将前端资源目录挂载为静态文件，使后端能完整托管前端页面
app.mount("/css", StaticFiles(directory=os.path.join(FRONTEND_DIR, "css")), name="css")
app.mount("/js", StaticFiles(directory=os.path.join(FRONTEND_DIR, "js")), name="js")

# ---------------------------------------------------------------------------
# 内存映射加载大文件（零内存拷贝模式）
# mmap_mode='r' 表示文件留在硬盘上，按需读取，不会一次性加载 ~4.8GB 数据到 RAM
# 这对于 1320×800×1140 的体素矩阵至关重要
#
# ========== 加载模式切换指南 ==========
# 当前：mmap_mode='r'  — 启动快（秒级）、内存省（按需加载）、适合低配机器
# 备选：直接加载         — 将下面两行中的 , mmap_mode='r' 删除即可
#
#   直接加载效果：
#     - 启动时即占满 ~4.8GB RAM，启动耗时 30~60 秒
#     - 首次切片访问快（已在内存），后续与 mmap 无差异
#     - 仅推荐 RAM ≥ 16GB 且需要极致低延迟的场景使用
#
#   切换方法：
#     annotation_mmap = np.load(ANNOTATION_PATH)           # 删除 , mmap_mode='r'
#     template_mmap    = np.load(TEMPLATE_PATH)             # 删除 , mmap_mode='r'
# =====================================
# ---------------------------------------------------------------------------
print(">>> 正在启动 SAMCS 微电极植入模块...")

try:
    annotation_mmap = np.load(ANNOTATION_PATH, mmap_mode='r')
    template_mmap = np.load(TEMPLATE_PATH, mmap_mode='r')
    print(f">>> 映射成功！小鼠脑图谱维度: {template_mmap.shape}")
except Exception as e:
    print(f">>> 致命错误：读取大文件失败！报错详情: {e}")
    import sys
    sys.exit(1)

# ═══════════════════════════════════════════════════════════
# 校验函数
# ═══════════════════════════════════════════════════════════

# ═══════════════════════════════════════════════════════════
# 校验函数
# ═══════════════════════════════════════════════════════════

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
# API: 根路径 & 单点体素查询
# ═══════════════════════════════════════════════════════════

@app.get("/")
def serve_frontend():
    """
    根路径：返回前端主页面 index_3d.html
    解决了直接双击打开 HTML 导致 ES Module 加载失败的问题
    """
    return FileResponse(os.path.join(FRONTEND_DIR, "index.html"))


@app.get("/favicon.ico")
def serve_favicon():
    """浏览器标签页图标"""
    return FileResponse(os.path.join(FRONTEND_DIR, "BlackCatSheriff.ico"))


@app.get("/get_voxel")
def get_voxel(x: int, y: int, z: int):
    """
    单点查询接口：根据 CCF 坐标 (x, y, z) 返回该体素所属的脑区 ID
    坐标系统：x=AP(前后), y=DV(深度), z=ML(左右)，对应 annotation 矩阵的 [x, y, z]
    """
    _validate_voxel_coords(x, y, z)
    region_id = int(annotation_mmap[x, y, z])
    return {"status": "success", "region_id": region_id}


@app.get("/get_slice")
def get_slice(plane: str = "coronal", ap: int = 0, ml: int = 0, dv: int = 0):
    """
    灰度切面接口：根据 plane 参数返回不同切面（Nissl 模板图像）
    plane=coronal: AP切面  plane=sagittal: ML切面  plane=horizontal: DV切面
    返回原始字节流（uint16）
    """
    _validate_slice_request(plane, ap, ml, dv)
    if plane == "coronal":
        slice_2d = template_mmap[ap, :, :]
    elif plane == "sagittal":
        slice_2d = template_mmap[:, :, ml].T
    else:  # horizontal
        slice_2d = template_mmap[:, dv, :]
    return Response(content=slice_2d.tobytes(), media_type="application/octet-stream")


@app.get("/get_annotation_slice")
def get_annotation_slice(plane: str = "coronal", ap: int = 0, ml: int = 0, dv: int = 0):
    """
    彩色标注切面接口：根据 plane 参数返回不同切面的脑区标签矩阵
    """
    _validate_slice_request(plane, ap, ml, dv)
    if plane == "coronal":
        anno_slice = annotation_mmap[ap, :, :]
    elif plane == "sagittal":
        anno_slice = annotation_mmap[:, :, ml].T
    else:  # horizontal
        anno_slice = annotation_mmap[:, dv, :]
    return Response(content=anno_slice.tobytes(), media_type="application/octet-stream")


# ═══════════════════════════════════════════════════════════
# Bregma 坐标变换
# 📐 BREGMA_CCF / SCALE_MM — 与前端 getTransformMatrices 一致
# 🔧 ROTATION_DEG = 5  — Z轴偏转角
# ═══════════════════════════════════════════════════════════
BREGMA_CCF = np.array([520.0, 44.0, 570.5])
SCALE_MM = np.array([-1.031 / 100, 0.885 / 100, 0.952 / 100])  # DV 正值=腹侧，与 MATLAB 一致
ROTATION_DEG = 5


def _bregma_to_ccf(points_ap, points_dv, points_ml, bl_mm=4.1):
    """
    Bregma mm → CCF 体素坐标反算

    points_ap, points_dv, points_ml: 一维数组，Bregma 空间坐标
    bl_mm: 个体 B-L 距离，用于各向异性缩放

    返回 CCF 体素坐标 [AP, DV, ML]
    """
    scale_factor = bl_mm / 4.1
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


def _ccf_to_bregma(ccf_ap, ccf_dv, ccf_ml, bl_mm=4.1):
    """
    CCF 体素坐标 → Bregma mm 坐标的正向变换（_bregma_to_ccf 的逆变换）

    变换链：平移(-Bregma原点) → 各向异性缩放 → Z轴旋转(+5°)

    返回 Bregma 坐标 [AP, DV, ML]，均为浮点数（不取整）
    """
    scale_factor = bl_mm / 4.1
    scale = SCALE_MM * scale_factor

    # 反平移
    t_ap = ccf_ap - BREGMA_CCF[0]
    t_dv = ccf_dv - BREGMA_CCF[1]
    t_ml = ccf_ml - BREGMA_CCF[2]

    # 反缩放（乘回缩放系数）
    rx = t_ap * scale[0]
    ry = t_dv * scale[1]
    rz = t_ml * scale[2]

    # Z 轴旋转 +5°（正向旋转，与 _bregma_to_ccf 的 -5° 互为逆操作）
    theta = math.radians(ROTATION_DEG)
    cos_t, sin_t = math.cos(theta), math.sin(theta)
    bregma_ap = rx * cos_t - ry * sin_t
    bregma_dv = rx * sin_t + ry * cos_t
    bregma_ml = rz

    return bregma_ap, bregma_dv, bregma_ml


def _bregma_volume_bounds(bl_mm: float):
    corners = np.array([
        [0, 0, 0], [AP_SIZE - 1, 0, 0], [0, DV_SIZE - 1, 0], [AP_SIZE - 1, DV_SIZE - 1, 0],
        [0, 0, ML_SIZE - 1], [AP_SIZE - 1, 0, ML_SIZE - 1],
        [0, DV_SIZE - 1, ML_SIZE - 1], [AP_SIZE - 1, DV_SIZE - 1, ML_SIZE - 1],
    ], dtype=np.float32)
    b_ap, b_dv, b_ml = _ccf_to_bregma(corners[:, 0], corners[:, 1], corners[:, 2], bl_mm)
    return {
        "ap_min": float(np.min(b_ap)), "ap_max": float(np.max(b_ap)),
        "dv_min": float(np.min(b_dv)), "dv_max": float(np.max(b_dv)),
        "ml_min": float(np.min(b_ml)), "ml_max": float(np.max(b_ml)),
    }


def _axis_values(start: float, end: float, size: int):
    return np.linspace(start, end, size, dtype=np.float32)


def _bregma_slice_grid(plane: str, ap_mm: float, ml_mm: float, dv_mm: float, bl_mm: float):
    """
    Build a Bregma-aligned sampling plane and transform it back to CCF voxels.

    The output pixel layout intentionally matches the existing frontend geometry:
    coronal   -> W=ML, H=DV
    sagittal  -> W=AP, H=DV
    horizontal-> W=ML, H=AP
    """
    bounds = _bregma_volume_bounds(bl_mm)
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

    return _bregma_to_ccf(plane_ap, plane_dv, plane_ml, bl_mm)


def _sample_volume_nearest(volume, ccf_ap, ccf_dv, ccf_ml):
    out = np.zeros(ccf_ap.shape, dtype=volume.dtype)
    valid = (
        (ccf_ap >= 0) & (ccf_ap < AP_SIZE) &
        (ccf_dv >= 0) & (ccf_dv < DV_SIZE) &
        (ccf_ml >= 0) & (ccf_ml < ML_SIZE)
    )
    out[valid] = volume[ccf_ap[valid], ccf_dv[valid], ccf_ml[valid]]
    return out


def _get_bregma_aligned_slice(volume, plane: str, ap: float, ml: float, dv: float, bl: float):
    ccf_ap, ccf_dv, ccf_ml = _bregma_slice_grid(plane, ap, ml, dv, bl)
    return _sample_volume_nearest(volume, ccf_ap, ccf_dv, ccf_ml)


# ═══════════════════════════════════════════════════════════
# API: Bregma 对齐切片 (灰度 + 标注)
# ═══════════════════════════════════════════════════════════

@app.get("/get_bregma_slice")
def get_bregma_slice(plane: str = "coronal", ap: float = 0, ml: float = 0,
                     dv: float = 0, bl: float = 4.1):
    """
    Bregma 对齐灰度切片：在 Bregma 坐标系中定义切面，再反变换回 CCF 采样。
    """
    _validate_bregma_slice_request(plane, bl)
    slice_2d = _get_bregma_aligned_slice(template_mmap, plane, ap, ml, dv, bl)
    return Response(content=slice_2d.tobytes(), media_type="application/octet-stream")


@app.get("/get_bregma_annotation_slice")
def get_bregma_annotation_slice(plane: str = "coronal", ap: float = 0, ml: float = 0,
                                dv: float = 0, bl: float = 4.1):
    """
    Bregma 对齐标注切片：使用 nearest 采样，保留离散脑区标签 ID。
    """
    _validate_bregma_slice_request(plane, bl)
    anno_slice = _get_bregma_aligned_slice(annotation_mmap, plane, ap, ml, dv, bl)
    return Response(content=anno_slice.tobytes(), media_type="application/octet-stream")


# ═══════════════════════════════════════════════════════════
# API: 探针轨迹脑区采样
# 🔧 max_depth=3.0 — 采样最大深度 (mm)
# 🔧 step_mm=0.02  — 采样步长 (mm)
# ═══════════════════════════════════════════════════════════

@app.get("/get_probe_areas")
def get_probe_areas(ap: float, ml: float, dv: float,
                    pitch: float = 0, rot: float = 0, bl: float = 4.1):
    """
    沿探针轨迹采样脑区段，返回分段列表。

    参数：
        ap, ml, dv — 针尖 Bregma 坐标 (mm)
        pitch, rot — 进针角度 (度)
        bl — B-L 距离 (mm)

    返回：
        segments: [{depth_start, depth_end, region_id}]
    """
    pitch_rad = math.radians(90 - pitch)  # UI:0°=垂直进针
    rot_rad = math.radians(-rot)  # 负号颠倒方向

    # 探针方向向量（Bregma 空间，针尖 → 针尾）
    # DV 正值=腹侧，探针从针尖向腹侧深入
    dx_ap = math.sin(rot_rad)
    dy_dv = math.cos(pitch_rad) * math.cos(rot_rad)
    dz_ml = math.sin(pitch_rad) * math.cos(rot_rad)

    # 采样 1mm 长度，每 0.01mm 一个点
    max_depth = 1.0
    step_mm = 0.01
    depths = np.arange(0, max_depth + step_mm, step_mm)

    samples_ap = ap + dx_ap * depths
    samples_dv = dv + dy_dv * depths
    samples_ml = ml + dz_ml * depths

    # Bregma → CCF
    ccf_ap, ccf_dv, ccf_ml = _bregma_to_ccf(samples_ap, samples_dv, samples_ml, bl)

    # 越界裁剪
    valid = (ccf_ap >= 0) & (ccf_ap < 1320) & (ccf_dv >= 0) & (ccf_dv < 800) & (ccf_ml >= 0) & (ccf_ml < 1140)
    if not valid.any():
        return {"segments": []}

    ccf_ap = ccf_ap[valid]
    ccf_dv = ccf_dv[valid]
    ccf_ml = ccf_ml[valid]
    depths_valid = depths[valid]

    # 查询标注
    region_ids = annotation_mmap[ccf_ap, ccf_dv, ccf_ml].astype(int)

    # 过滤脑外背景 (region_id <= 1)，与 MATLAB 参考一致
    in_brain = region_ids > 1
    if not in_brain.any():
        return {"segments": []}

    # 找到第一个入脑点，以此为深度零点（与 MATLAB 参考一致）
    brain_depths = depths_valid[in_brain]
    brain_regions = region_ids[in_brain]
    insertion_depth = float(brain_depths[0])

    # 压缩为分段（连续相同 ID 合并），深度相对于入脑点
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


# ═══════════════════════════════════════════════════════════
# 端口安全启动
# 🔧 HOST="127.0.0.1"  🔧 PORT=8000
# ═══════════════════════════════════════════════════════════
def _ensure_port_free(host: str, port: int):
    """
    确保目标端口可用。
    如果端口已被占用，只打印明确的处理指南，不自动终止其他进程。
    """
    # 先用 socket 快速探测端口是否空闲，不依赖平台命令。
    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    sock.settimeout(1)
    port_in_use = sock.connect_ex((host, port)) == 0
    sock.close()

    if not port_in_use:
        return  # 端口空闲，无需处理

    # 这里只提示，不自动 kill 进程，避免误杀用户正在运行的其他服务。
    print(f"\n>>> [WARN] 端口 {port} 已被占用，服务可能无法启动。")
    print(f">>> 请手动执行以下命令后重试：")
    print(f">>>   Windows: netstat -ano | findstr :{port}  →  taskkill /PID <PID> /F")
    print(f">>>   Mac/Linux: lsof -ti tcp:{port} | xargs kill -9")


if __name__ == "__main__":
    HOST = "127.0.0.1"
    PORT = 8000

    _ensure_port_free(HOST, PORT)

    try:
        uvicorn.run(app, host=HOST, port=PORT)
    except Exception as e:
        error_msg = str(e)
        if "10048" in error_msg or "address already in use" in error_msg.lower():
            print(f"\n>>> [ERROR] 端口 {PORT} 仍然被占用，请按上方提示手动释放端口后重试。")
            print(f">>> 请手动关闭占用程序后重试。")
        else:
            raise
