"""
路径与运行时配置。

本模块是后端配置的唯一来源。所有路径均基于本文件的磁盘位置
向上两级推导得到项目根目录，因此可从任意工作目录启动服务，
无需设置 PYTHONPATH 或 os.chdir()。
"""

from pathlib import Path

# -- 目录层级 --
# config.py -> core/ -> Backend/ -> SAMCS_Web2/ (项目根)
BASE_DIR = Path(__file__).resolve().parents[2]   # 项目根目录
BACKEND_DIR = BASE_DIR / "Backend"               # 后端代码及入口
DATA_DIR = BASE_DIR / "Data"                     # 脑图谱数据：npy、csv、glb
FRONTEND_DIR = BASE_DIR / "Frontend"             # 前端静态资源

# -- Allen CCF v3 体数据文件 --
# 两文件均为 1320×800×1140 的 10 μm 分辨率矩阵

# SSD 数据目录（NVMe 高速盘，读写性能优于 HDD）
SSD_DATA_DIR = Path("C:/SAMCS_Data")

# 【当前使用】SSD 路径  -  从 NVMe 固态盘读取，切片请求延迟更低
ANNOTATION_PATH = SSD_DATA_DIR / "annotation_volume_10um_by_index.npy"
# ↑ 脑区标签矩阵，dtype=int16，约 2.3 GB，值 1~N 对应 structure_tree 中的脑区 ID

TEMPLATE_PATH = SSD_DATA_DIR / "template_volume_10um.npy"
# ↑ Nissl 染色灰度模板，dtype=uint16，约 2.3 GB，用于生成解剖背景切片

# 【已废弃】HDD 原始路径  -  保留以备回退
# ANNOTATION_PATH = DATA_DIR / "annotation_volume_10um_by_index.npy"
# TEMPLATE_PATH = DATA_DIR / "template_volume_10um.npy"

# -- 服务绑定 --
HOST = "127.0.0.1"   # 仅本机可访问；如需局域网访问改为 "0.0.0.0"
PORT = 8000           # HTTP 监听端口
