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

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
import uvicorn
import socket

from core import HOST, PORT, load_atlas_volumes
from routes import register_region_routes, register_slice_routes, register_static_routes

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

# GZip 压缩：减少切片数据的网络传输体积
app.add_middleware(GZipMiddleware, minimum_size=1024)

# ---------- 静态资源路由（无数据依赖） ----------
register_static_routes(app)


# ═══════════════════════════════════════════════════════════
# 启动入口：加载 mmap 数据 → 注册业务路由 → 启动服务
#
# 将数据加载与业务路由注册延迟到此函数中，而非模块顶层，
# 这样 import main 做测试或文档生成时不会触发 ~4.6GB
# 的 mmap 加载。
# ═══════════════════════════════════════════════════════════

def _bootstrap():
    """
    加载体数据并注册依赖 mmap 的路由。

    返回:
        (template_mmap, annotation_mmap) — 可供外部（如测试）
        直接访问 mmap 对象。
    """
    template_mmap, annotation_mmap = load_atlas_volumes()
    register_slice_routes(app, template_mmap, annotation_mmap)
    register_region_routes(app, annotation_mmap)
    return template_mmap, annotation_mmap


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
    _bootstrap()
    _ensure_port_free(HOST, PORT)

    try:
        uvicorn.run(app, host=HOST, port=PORT)
    except Exception as e:
        error_msg = str(e)
        if "10048" in error_msg or "address already in use" in error_msg.lower():
            print(f"\n>>> [ERROR] 端口 {PORT} 仍然被占用，请按上方提示手动释放端口后重试。")
        else:
            raise
