# =============================================================================
# SAMCS 后端服务入口 — 小鼠脑立体定位导航引擎
#
# 本文件是 FastAPI 应用的组装与启动入口，职责如下：
#   1. 创建 FastAPI 实例并配置中间件（CORS、GZip）
#   2. 注册静态资源路由（无数据依赖，最早可用）
#   3. 在 __main__ 中调用 _bootstrap() 加载脑图谱 mmap 并注册业务路由
#   4. 检查端口可用性后启动 uvicorn
#
# 设计原则：
#   - 模块顶层只做轻量初始化（app 创建 + 静态路由）
#   - 重操作（mmap 加载、业务路由注册）延迟到 _bootstrap()
#   - 这样 import main 做测试 / 文档生成时不会触发 ~4.6 GB 的 mmap
#
# 关键参数速查：
#   BREGMA_CCF  = [520.0, 44.0, 570.5]   10μm 分辨率下的 Bregma 体素坐标
#   SCALE_MM    = [-1.031/100, 0.885/100, 0.952/100]  各向异性缩放系数
#   ROTATION_DEG = 5                     CCF → Bregma 的 Z 轴偏转角
#   PORT        = 8000                   监听端口（仅本地）
#   PROBE_MAX_DEPTH_MM = 1.0             探针采样总深度
#   PROBE_STEP_MM      = 0.01            探针采样步长
# =============================================================================

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
import uvicorn
import socket

from core import HOST, PORT, load_atlas_volumes
from routes import register_region_routes, register_slice_routes, register_static_routes

# ═══════════════════════════════════════════════════════════════════════════
# 1. FastAPI 应用实例 & 中间件
# ═══════════════════════════════════════════════════════════════════════════

app = FastAPI(
    title="SAMCS 脑立体定位导航",
    description="基于 Allen CCF v3 脑图谱的三维立体定位 HTTP 服务",
    version="1.0.0",
)

# 允许任意来源的跨域请求（本机开发场景）
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

# GZip 压缩：对 >=1KB 的响应体自动压缩，显著降低切片二进制数据的传输体积
app.add_middleware(GZipMiddleware, minimum_size=1024)

# ═══════════════════════════════════════════════════════════════════════════
# 2. 静态资源路由 — 无数据依赖，启动即可用
# ═══════════════════════════════════════════════════════════════════════════

register_static_routes(app)


# ═══════════════════════════════════════════════════════════════════════════
# 3. 业务启动引导 — 加载 mmap 体数据 + 注册切片 / 脑区路由
# ═══════════════════════════════════════════════════════════════════════════

def _bootstrap():
    """
    加载体数据并注册依赖 mmap 的业务路由。

    此函数仅在 __main__ 中调用，不在模块 import 时执行，
    因此 import main 不会触发 ~4.6 GB 的 mmap 加载。

    执行顺序：
        1. load_atlas_volumes() → 以只读 mmap 模式打开两份 .npy 体数据
        2. register_slice_routes() → 挂载 /get_bregma_slice 等 4 个切片端点
        3. register_region_routes() → 挂载 /get_voxel 和 /get_probe_areas 端点

    返回:
        (template_mmap, annotation_mmap): 两份 mmap 数组，供外部（如测试脚本）
        直接访问。
    """
    template_mmap, annotation_mmap = load_atlas_volumes()
    register_slice_routes(app, template_mmap, annotation_mmap)
    register_region_routes(app, annotation_mmap)
    return template_mmap, annotation_mmap


# ═══════════════════════════════════════════════════════════════════════════
# 4. 端口检测工具
# ═══════════════════════════════════════════════════════════════════════════

def _ensure_port_free(host: str, port: int):
    """
    检查目标端口是否已被占用。

    若占用则打印各平台的手动释放命令提示，不自动终止进程，
    以避免误杀无关服务。
    """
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


# ═══════════════════════════════════════════════════════════════════════════
# 5. 启动入口
# ═══════════════════════════════════════════════════════════════════════════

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
