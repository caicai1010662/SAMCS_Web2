"""
Allen CCF v3 体数据加载器。

当前模式：全量加载
    启动时将两份 .npy 文件（合计约 4.6 GB）完整读入物理内存。
    启动完成后所有切片与采样请求均为零磁盘 I/O，延迟最低。
    适用于内存 >= 16 GB 的工作站。

备选模式：mmap 内存映射
    不将数据完整读入 RAM，仅建立虚拟地址空间映射。
    操作系统按需分页调入体素页，首次访问略慢，热数据与磁盘缓存一致。
    适用于内存受限环境或需要快速启动的调试场景。
    切换方式：注释全量加载区块，恢复 mmap 区块即可。
"""

import sys

import numpy as np

from core.config import ANNOTATION_PATH, TEMPLATE_PATH


def load_atlas_volumes():
    """
    加载 Allen CCF v3 的两份体数据（当前模式：全量加载至物理内存）。

    体数据文件：
        - 标注矩阵 (annotation_volume_10um_by_index.npy)
          脑区 ID 标签，dtype=int16，值域 0~N（0=脑外背景）
        - 模板矩阵 (template_volume_10um.npy)
          Nissl 灰度值，dtype=uint16，用于生成解剖背景切片

    返回:
        (template, annotation):
            template   - np.ndarray, dtype=uint16, shape=(1320, 800, 1140)
            annotation - np.ndarray, dtype=int16,  shape=(1320, 800, 1140)

    异常:
        SystemExit(1): .npy 文件不存在或损坏时直接终止进程
    """
    print(">>> 正在启动 SAMCS 微电极植入模块...")

    try:
        # ---- 全量加载模式：将两份体数据完整读入物理内存 ----
        # annotation = np.load(str(ANNOTATION_PATH))
        # template = np.load(str(TEMPLATE_PATH))
        # total_mb = (annotation.nbytes + template.nbytes) / (1024 * 1024)
        # print(f">>> 全量加载成功！小鼠脑图谱维度: {template.shape}")
        # print(f">>> 内存占用: {total_mb:.0f} MB ({total_mb/1024:.1f} GB)，零磁盘 I/O 模式")
        # return template, annotation

        # ---- mmap 内存映射模式：按需分页加载，降低内存占用 ----
        # 如需切换至此模式，注释上方全量加载区块，恢复以下代码：
        annotation = np.load(str(ANNOTATION_PATH), mmap_mode='r')
        template = np.load(str(TEMPLATE_PATH), mmap_mode='r')
        print(f">>> 映射成功！小鼠脑图谱维度: {template.shape}")
        return template, annotation

    except Exception as exc:
        print(f">>> 致命错误：读取大文件失败！报错详情: {exc}")
        sys.exit(1)
