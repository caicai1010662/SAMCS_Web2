# =============================================================================
# SAMCS 后端服务入口 — 小鼠脑立体定位导航引擎
#
# 本文件是 FastAPI 应用的组装与启动入口，职责如下：
#   1. 创建 FastAPI 实例并配置中间件（CORS、GZip）
#   2. 注册静态资源路由（无数据依赖，最早可用）
#   3. 在 __main__ 中调用 _bootstrap() 加载脑图谱体数据并注册业务路由
#   4. 检查端口可用性后启动 uvicorn
#
# 设计原则：
#   - 模块顶层只做轻量初始化（app 创建 + 静态路由）
#   - 重操作（体数据加载、业务路由注册）延迟到 _bootstrap()
#   - 这样 import main 做测试 / 文档生成时不会触发 ~4.6 GB 的数据加载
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
import os
import platform
import subprocess
import time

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
# 3. 业务启动引导 — 加载体数据 + 注册切片 / 脑区路由
# ═══════════════════════════════════════════════════════════════════════════

def _bootstrap():
    """
    加载体数据并注册依赖体数据的业务路由。

    此函数仅在 __main__ 中调用，不在模块 import 时执行，
    因此 import main 不会触发 ~4.6 GB 的数据加载。

    执行顺序：
        1. load_atlas_volumes() → 将两份 .npy 体数据全量加载到 RAM
        2. register_slice_routes() → 挂载 /get_bregma_slice 等 6 个切片端点
        3. register_region_routes() → 挂载 /get_voxel 和 /get_probe_areas 端点

    返回:
        (template_volume, annotation_volume): 两份体数据 ndarray，供外部
        （如测试脚本）直接访问。
    """
    template_volume, annotation_volume = load_atlas_volumes()
    register_slice_routes(app, template_volume, annotation_volume)
    register_region_routes(app, annotation_volume)
    return template_volume, annotation_volume


# ═══════════════════════════════════════════════════════════════════════════
# 4. 端口检测工具
# ═══════════════════════════════════════════════════════════════════════════

def _ensure_port_free(host: str, port: int):
    """Free the configured HTTP port before uvicorn starts."""
    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    sock.settimeout(1)
    port_in_use = sock.connect_ex((host, port)) == 0
    sock.close()

    if not port_in_use:
        return

    pids = _find_listening_pids(port)
    pids.discard(os.getpid())
    if not pids:
        print(f"\n>>> [WARN] 端口 {port} 已被占用，但未能定位监听进程。")
        return

    print(f"\n>>> [INFO] 端口 {port} 已被占用，正在结束旧服务进程: {sorted(pids)}")
    for pid in sorted(pids):
        _kill_process(pid)

    deadline = time.time() + 5
    while time.time() < deadline:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as retry_sock:
            retry_sock.settimeout(0.2)
            if retry_sock.connect_ex((host, port)) != 0:
                print(f">>> [INFO] 端口 {port} 已释放。")
                return
        time.sleep(0.2)

    print(f">>> [WARN] 端口 {port} 仍未释放，uvicorn 启动时可能失败。")


def _find_listening_pids(port: int) -> set[int]:
    if platform.system().lower().startswith("win"):
        return _find_windows_listening_pids(port)
    return _find_unix_listening_pids(port)


def _find_windows_listening_pids(port: int) -> set[int]:
    try:
        output = subprocess.check_output(
            ["netstat", "-ano", "-p", "tcp"],
            text=True,
            encoding="utf-8",
            errors="ignore",
        )
    except Exception as exc:
        print(f">>> [WARN] netstat 查询失败: {exc}")
        return set()

    pids = set()
    suffix = f":{port}"
    for line in output.splitlines():
        parts = line.split()
        if len(parts) < 5 or parts[0].upper() != "TCP":
            continue
        local_addr = parts[1]
        state = parts[3].upper()
        pid_text = parts[4]
        if state == "LISTENING" and local_addr.endswith(suffix) and pid_text.isdigit():
            pids.add(int(pid_text))
    return pids


def _find_unix_listening_pids(port: int) -> set[int]:
    try:
        output = subprocess.check_output(
            ["lsof", "-ti", f"tcp:{port}", "-sTCP:LISTEN"],
            text=True,
            encoding="utf-8",
            errors="ignore",
        )
    except Exception as exc:
        print(f">>> [WARN] lsof 查询失败: {exc}")
        return set()
    return {int(line) for line in output.splitlines() if line.strip().isdigit()}


def _kill_process(pid: int):
    if platform.system().lower().startswith("win"):
        cmd = ["taskkill", "/PID", str(pid), "/F"]
    else:
        cmd = ["kill", "-TERM", str(pid)]

    try:
        subprocess.run(cmd, check=True, capture_output=True, text=True)
        print(f">>> [INFO] 已结束进程 PID={pid}")
    except subprocess.CalledProcessError as exc:
        msg = (exc.stderr or exc.stdout or str(exc)).strip()
        print(f">>> [WARN] 结束进程 PID={pid} 失败: {msg}")


if __name__ == "__main__":
    _ensure_port_free(HOST, PORT)
    _bootstrap()

    try:
        uvicorn.run(app, host=HOST, port=PORT)
    except Exception as e:
        error_msg = str(e)
        if "10048" in error_msg or "address already in use" in error_msg.lower():
            print(f"\n>>> [ERROR] 端口 {PORT} 仍然被占用，请按上方提示手动释放端口后重试。")
        else:
            raise
