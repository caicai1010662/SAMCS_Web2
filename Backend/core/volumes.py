"""Memory-mapped Allen CCF volume loading."""

import sys

import numpy as np

from core.config import ANNOTATION_PATH, TEMPLATE_PATH


def load_atlas_volumes():
    """
    Load atlas volumes in zero-copy mmap mode.

    To force full RAM loading, remove mmap_mode='r' in the two np.load calls.
    That costs several GB of RAM but can reduce first-access latency.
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
