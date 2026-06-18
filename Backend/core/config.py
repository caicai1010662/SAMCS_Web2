"""
路径与运行时配置。

所有路径均基于本文件的绝对路径计算，因此可从任意目录启动服务。
"""

from pathlib import Path

# ── 目录层级 ──
# config.py → core/ → Backend/ → SAMCS_Web2/
BASE_DIR = Path(__file__).resolve().parents[2]   # 项目根目录
BACKEND_DIR = BASE_DIR / "Backend"               # 后端根目录
DATA_DIR = BASE_DIR / "Data"                     # 脑图谱数据目录 (npy, csv, glb)
FRONTEND_DIR = BASE_DIR / "Frontend"             # 前端静态资源目录

# ── Allen CCF v3 体数据路径 ──
ANNOTATION_PATH = DATA_DIR / "annotation_volume_10um_by_index.npy"  # 脑区标签 (int16, ~2.3GB)
TEMPLATE_PATH = DATA_DIR / "template_volume_10um.npy"               # Nissl 模板 (uint16, ~2.3GB)

# ── 服务绑定 ──
HOST = "127.0.0.1"   # 仅本地访问；对外暴露时改为 "0.0.0.0"
PORT = 8000
