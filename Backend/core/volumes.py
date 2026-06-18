"""
Allen CCF v3 体数据内存映射加载器。

使用 numpy.memmap（只读模式）实现零拷贝访问：
    1. 不将 ~4.6 GB 数据读入 RAM，仅映射虚拟地址空间
    2. 操作系统按需分页调入，首次访问略慢，热数据与磁盘缓存一致
    3. 多进程场景由 OS 页面缓存共享，无需额外 IPC

如需改为全量加载到 RAM（减少首次访问延迟，但占用数 GB 内存）：
将 np.load 的 mmap_mode='r' 参数移除即可。
"""

import sys

import numpy as np

from core.config import ANNOTATION_PATH, TEMPLATE_PATH


def load_atlas_volumes():
    """
    以只读内存映射模式加载 Allen CCF v3 的两份体数据。

    加载的文件：
        - 标注矩阵 (annotation_volume_10um_by_index.npy)：脑区 ID 标签
        - 模板矩阵 (template_volume_10um.npy)：Nissl 灰度值

    返回:
        (template_mmap, annotation_mmap):
            template_mmap  — np.memmap, dtype=uint16, shape=(1320, 800, 1140)
            annotation_mmap — np.memmap, dtype=int16,  shape=(1320, 800, 1140)

    异常:
        SystemExit(1): npy 文件不存在或损坏时直接退出，不抛异常堆栈
    """
    print(">>> 正在启动 SAMCS 微电极植入模块...")

    try:
        annotation_mmap = np.load(ANNOTATION_PATH, mmap_mode='r')
        template_mmap = np.load(TEMPLATE_PATH, mmap_mode='r')
        print(f">>> 映射成功！小鼠脑图谱维度: {template_mmap.shape}")
        return template_mmap, annotation_mmap
    except Exception as exc:
        print(f">>> 致命错误：读取大文件失败！报错详情: {exc}")
        sys.exit(1)
