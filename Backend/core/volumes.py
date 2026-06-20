"""
Allen CCF v3 体数据加载器。

【当前使用】全量加载模式：
    1. 启动时将两份 .npy 文件（合计约 4.6 GB）完整读入 RAM
    2. 启动完成后所有切片/采样请求零磁盘 I/O，延迟最优
    3. 适合内存 ≥16 GB 的机器（两份体数据 + OS + 其他进程 ≈ 8~10 GB 总占用）

【已废弃】mmap 内存映射模式：
    1. 不将数据读入 RAM，仅映射虚拟地址空间
    2. 操作系统按需分页调入，首次访问略慢，热数据与磁盘缓存一致
    3. 切换方式：注释「当前使用」区块，恢复「已废弃」区块即可
"""

import sys

import numpy as np

from core.config import ANNOTATION_PATH, TEMPLATE_PATH


def load_atlas_volumes():
    """
    加载 Allen CCF v3 的两份体数据（当前模式：全量加载到 RAM）。

    加载的文件：
        - 标注矩阵 (annotation_volume_10um_by_index.npy)：脑区 ID 标签
        - 模板矩阵 (template_volume_10um.npy)：Nissl 灰度值

    返回:
        (template, annotation):
            template   — np.ndarray, dtype=uint16, shape=(1320, 800, 1140)
            annotation — np.ndarray, dtype=int16,  shape=(1320, 800, 1140)

    异常:
        SystemExit(1): npy 文件不存在或损坏时直接退出，不抛异常堆栈
    """
    print(">>> 正在启动 SAMCS 微电极植入模块...")

    try:
        # ═══════════════════════════════════════════════════════════════════
        # 【当前使用】全量加载到 RAM — 启动后零磁盘 I/O
        # ═══════════════════════════════════════════════════════════════════
        annotation = np.load(str(ANNOTATION_PATH))
        template = np.load(str(TEMPLATE_PATH))
        total_mb = (annotation.nbytes + template.nbytes) / (1024 * 1024)
        print(f">>> 全量加载成功！小鼠脑图谱维度: {template.shape}")
        print(f">>> 内存占用: {total_mb:.0f} MB ({total_mb/1024:.1f} GB)，零磁盘 I/O 模式")
        return template, annotation

        # ═══════════════════════════════════════════════════════════════════
        # 【已废弃】mmap 内存映射 — 保留以备回退
        # ═══════════════════════════════════════════════════════════════════
        # annotation_mmap = np.load(ANNOTATION_PATH, mmap_mode='r')
        # template_mmap = np.load(TEMPLATE_PATH, mmap_mode='r')
        # print(f">>> 映射成功！小鼠脑图谱维度: {template_mmap.shape}")
        # return template_mmap, annotation_mmap

    except Exception as exc:
        print(f">>> 致命错误：读取大文件失败！报错详情: {exc}")
        sys.exit(1)
