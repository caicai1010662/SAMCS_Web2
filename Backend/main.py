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
# ║  🔧 max_depth   = 1.0          (探针采样最大深度 mm)     ║
# ║  🔧 step_mm     = 0.01         (探针采样步长 mm)         ║
# ╚══════════════════════════════════════════════════════════╝
# =============================================================================

import numpy as np
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
import uvicorn
import os
import socket

from core.coord import AP_SIZE, DV_SIZE, ML_SIZE
from routes.slices import register_slice_routes
from routes.regions import register_region_routes

# ═══════════════════════════════════════════════════════════
# FastAPI 应用初始化 & CORS & GZip
# ═══════════════════════════════════════════════════════════
app = FastAPI()

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

# GZip 压缩：减少 ~4.8GB 切片数据的网络传输体积
app.add_middleware(GZipMiddleware, minimum_size=1024)

# ═══════════════════════════════════════════════════════════
# 路径解析 & 数据文件映射
# ═══════════════════════════════════════════════════════════
BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(BASE_DIR, "Data")
FRONTEND_DIR = os.path.join(BASE_DIR, "Frontend")

ANNOTATION_PATH = os.path.join(DATA_DIR, "annotation_volume_10um_by_index.npy")
TEMPLATE_PATH = os.path.join(DATA_DIR, "template_volume_10um.npy")

# 将 Data 文件夹挂载为静态文件 (脑模型 .glb + 脑区字典 .csv)
app.mount("/models", StaticFiles(directory=DATA_DIR), name="models")

# 前端静态资源托管
app.mount("/css", StaticFiles(directory=os.path.join(FRONTEND_DIR, "css")), name="css")
app.mount("/js", StaticFiles(directory=os.path.join(FRONTEND_DIR, "js")), name="js")

# ---------------------------------------------------------------------------
# 内存映射加载大文件（零内存拷贝模式）
# mmap_mode='r' 表示文件留在硬盘上，按需读取，不会一次性加载 ~4.8GB 数据到 RAM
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
# 校验函数 (供路由模块使用的基础校验)
# ═══════════════════════════════════════════════════════════

VALID_PLANES = {"coronal", "sagittal", "horizontal"}


# ═══════════════════════════════════════════════════════════
# 根路径 & 静态资源
# ═══════════════════════════════════════════════════════════

@app.get("/")
def serve_frontend():
    """根路径：返回前端主页面"""
    return FileResponse(os.path.join(FRONTEND_DIR, "index.html"))


@app.get("/favicon.ico")
def serve_favicon():
    """浏览器标签页图标"""
    return FileResponse(os.path.join(FRONTEND_DIR, "BlackCatSheriff.ico"))


# ═══════════════════════════════════════════════════════════
# 注册子路由模块
# ═══════════════════════════════════════════════════════════

register_slice_routes(app, template_mmap, annotation_mmap)
register_region_routes(app, annotation_mmap)


# ═══════════════════════════════════════════════════════════
# 端口安全启动
# ═══════════════════════════════════════════════════════════

def _ensure_port_free(host: str, port: int):
    """确保目标端口可用。如果被占用，打印处理指南。"""
    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    sock.settimeout(1)
    port_in_use = sock.connect_ex((host, port)) == 0
    sock.close()

    if not port_in_use:
        return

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
        else:
            raise
