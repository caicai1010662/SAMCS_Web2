# =============================================================================
# SAMCS 后端服务 - 小鼠脑立体定位导航引擎
# 功能：通过 FastAPI 提供 Allen CCF v3 脑图谱数据的 HTTP 接口
# 数据流：双通道模式（灰度模板 + 彩色标注矩阵），均使用内存映射零拷贝
# =============================================================================

import numpy as np
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response, FileResponse
from fastapi.staticfiles import StaticFiles
import uvicorn
import os

# ---------------------------------------------------------------------------
# FastAPI 应用初始化
# ---------------------------------------------------------------------------
app = FastAPI()

# 跨域资源共享：允许前端（可能运行在不同端口）访问后端 API
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],      # 生产环境应限制为具体域名
    allow_methods=["*"],
    allow_headers=["*"],
)

# ---------------------------------------------------------------------------
# 路径解析：定位项目根目录与 Data 数据文件夹
# ---------------------------------------------------------------------------
BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(BASE_DIR, "Data")
FRONTEND_DIR = os.path.join(BASE_DIR, "Frontend")

# Allen CCF v3 脑图谱的两个核心文件（10 微米分辨率）
#   - annotation: 脑区标签矩阵（每个体素的值为脑区 ID）
#   - template:   灰度模板矩阵（Nissl 染色强度值）
ANNOTATION_PATH = os.path.join(DATA_DIR, "annotation_volume_10um_by_index.npy")
TEMPLATE_PATH = os.path.join(DATA_DIR, "template_volume_10um.npy")

# 将整个 Data 文件夹挂载为静态文件目录，前端可直接获取 .obj 模型和 .csv 字典
app.mount("/models", StaticFiles(directory=DATA_DIR), name="models")

# 将前端资源目录挂载为静态文件，使后端能完整托管前端页面
app.mount("/css", StaticFiles(directory=os.path.join(FRONTEND_DIR, "css")), name="css")
app.mount("/js", StaticFiles(directory=os.path.join(FRONTEND_DIR, "js")), name="js")

# ---------------------------------------------------------------------------
# 内存映射加载大文件（零内存拷贝模式）
# mmap_mode='r' 表示文件留在硬盘上，按需读取，不会一次性加载 ~2GB 数据到 RAM
# 这对于 1320×800×1140 的体素矩阵至关重要
# ---------------------------------------------------------------------------
print(">>> 正在启动 SAMCS 医疗导航引擎 (双数据流模式)...")

try:
    annotation_mmap = np.load(ANNOTATION_PATH, mmap_mode='r')
    template_mmap = np.load(TEMPLATE_PATH, mmap_mode='r')
    print(f">>> 映射成功！图谱维度: {template_mmap.shape}")
except Exception as e:
    print(f">>> 致命错误：读取大文件失败！报错详情: {e}")
    import sys
    sys.exit(1)

# =============================================================================
# API 接口定义
# =============================================================================

@app.get("/")
def serve_frontend():
    """
    根路径：返回前端主页面 index_3d.html
    解决了直接双击打开 HTML 导致 ES Module 加载失败的问题
    """
    return FileResponse(os.path.join(FRONTEND_DIR, "index_3d.html"))


@app.get("/get_voxel")
def get_voxel(x: int, y: int, z: int):
    """
    单点查询接口：根据 CCF 坐标 (x, y, z) 返回该体素所属的脑区 ID
    坐标系统：x=AP(前后), y=DV(深度), z=ML(左右)，对应 annotation 矩阵的 [x, y, z]
    """
    try:
        region_id = int(annotation_mmap[x, y, z])
        return {"status": "success", "region_id": region_id}
    except Exception:
        return {"status": "error", "message": "坐标越界"}


@app.get("/get_slice")
def get_slice(ap: int):
    """
    灰度切面接口：返回指定 AP 位置的一整张冠状面切片（Nissl 模板图像）
    用于前端 2D 面板渲染背景灰度图
    返回原始字节流（uint16），前端按 Uint16Array 解析
    """
    try:
        slice_2d = template_mmap[ap, :, :]
        return Response(content=slice_2d.tobytes(), media_type="application/octet-stream")
    except Exception:
        return Response(content=b"", status_code=500)


@app.get("/get_annotation_slice")
def get_annotation_slice(ap: int):
    """
    彩色标注切面接口：返回指定 AP 位置的脑区标签矩阵切片
    每个体素的值 = 脑区索引 ID，前端据此叠加彩色覆盖层
    返回值可能是 uint32/uint16/uint8，前端通过字节长度自动判断类型
    """
    try:
        anno_slice = annotation_mmap[ap, :, :]
        return Response(content=anno_slice.tobytes(), media_type="application/octet-stream")
    except Exception:
        return Response(content=b"", status_code=500)


# ---------------------------------------------------------------------------
# 启动入口：本地开发模式，监听 127.0.0.1:8000
# ---------------------------------------------------------------------------
if __name__ == "__main__":
    uvicorn.run(app, host="127.0.0.1", port=8000)
