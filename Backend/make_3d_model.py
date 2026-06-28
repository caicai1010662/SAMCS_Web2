# =============================================================================
# make_3d_model.py  -  多精度脑模型批量导出工具（Bregma 坐标预变换版）
#
# 从 Allen CCF v3 标注矩阵中提取大脑 3D 表面网格，经形态学平滑处理后，
# 在 Python 端将顶点坐标从 CCF 体素空间直接转换为 Bregma 毫米空间，
# 最终输出为 Draco 压缩的 .glb 文件。
#
# 输出规格：
#   - 精度档位：10 μm ~ 100 μm，共 10 档（步长 ×10 μm）
#   - 坐标体系：Bregma mm（X=AP, Y=-DV, Z=ML），前端加载后无需再做坐标变换
#   - 文件格式：glTF 2.0 Binary (.glb) + Draco 几何压缩
#
# 依赖：
#   - scikit-image (marching_cubes, 形态学)
#   - trimesh (网格 I/O)
#   - @gltf-transform/cli (npx Draco 压缩，可选)
#
# 运行方式：
#   cd Backend && python make_3d_model.py
#
# 运行时间：10 档全部生成约需 5~15 分钟（视 CPU 和内存而定）
# =============================================================================

import numpy as np
from skimage.measure import marching_cubes
from skimage.morphology import ball, binary_closing, binary_opening
import trimesh
import os
import time
import sys
import math
import subprocess

# =============================================================================
# Allen CCF v3 -> Bregma 坐标变换参数
#
# 以下参数与 core/coord.py 及前端 getTransformMatrices() 完全一致。
# 这里没有 import core.coord 是为了保持本脚本独立可运行，
# 不依赖 FastAPI 或 PYTHONPATH 配置。
# =============================================================================

# Bregma 点在 CCF 体素空间中的坐标 (10 μm 分辨率)
BREGMA_CCF = np.array([520.0, 44.0, 570.5])

# 各向异性缩放系数（mm/体素）
#   [0]: AP 轴，负号使前侧为正
#   [1]: DV 轴，正值 = 腹侧方向
#   [2]: ML 轴，正值 = 右侧
SCALE = np.array([-1.031 / 100, 0.885 / 100, 0.952 / 100])

# Z 轴偏转角 5°（Allen CCF v3 固有偏转）
THETA = math.radians(5)
COS_T = math.cos(THETA)
SIN_T = math.sin(THETA)


def ccf_to_bregma(verts):
    """
    将顶点数组从 CCF 体素坐标批量转换为 Bregma 毫米坐标。

    变换链（与前端 getTransformMatrices 数学等价）：
        1. 平移：减去 Bregma 原点 CCF 坐标
        2. 缩放：乘以各向异性系数（使用标准 B-L = 4.1 mm）
        3. 旋转：绕 Z 轴旋转 +5°

    参数:
        verts: np.ndarray, shape=(N, 3), CCF 体素坐标 [AP, DV, ML]

    返回:
        np.ndarray, shape=(N, 3), Bregma 毫米坐标 [AP, DV, ML]
    """
    # Step 1: 平移到 Bregma 原点
    t = verts - BREGMA_CCF

    # Step 2: 各向异性缩放
    s = t * SCALE

    # Step 3: 绕 Z 轴旋转 +5°
    rx = s[:, 0] * COS_T - s[:, 1] * SIN_T
    ry = s[:, 0] * SIN_T + s[:, 1] * COS_T
    rz = s[:, 2]   # ML 轴不参与旋转

    return np.column_stack([rx, ry, rz])


# =============================================================================
# 精度档位定义
#
# 每个档位的 step 表示在 10 μm 全分辨率上的降采样步长：
#   step=1 -> 10 μm（最高精度，顶点数 ~1.5M）
#   step=10 -> 100 μm（最低精度，顶点数 ~15K）
#
# 推荐：30 μm (step=3) 在前端渲染质量和性能之间最为均衡。
# =============================================================================

RESOLUTIONS = [
    (1,  "10um"),
    (2,  "20um"),
    (3,  "30um"),
    (4,  "40um"),
    (5,  "50um"),
    (6,  "60um"),
    (7,  "70um"),
    (8,  "80um"),
    (9,  "90um"),
    (10, "100um"),
]

# =============================================================================
# 路径解析 & mmap 加载
# =============================================================================

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(BASE_DIR, "Data")
ANNOTATION_PATH = os.path.join(DATA_DIR, "annotation_volume_10um_by_index.npy")

if not os.path.exists(ANNOTATION_PATH):
    print(f">>> 错误：找不到标注文件 {ANNOTATION_PATH}")
    sys.exit(1)

print("=" * 60)
print(">>> SAMCS 多精度脑模型批量生成（GLB + Draco）")
print(f">>> 数据源: {ANNOTATION_PATH}")
print("=" * 60)

# 以只读内存映射模式加载，操作系统按需分页读取体素，
# 避免将完整标注矩阵 (~2.3 GB) 全量驻留物理内存
av = np.load(ANNOTATION_PATH, mmap_mode='r')
print(f">>> 图谱维度: {av.shape}  (AP={av.shape[0]} × DV={av.shape[1]} × ML={av.shape[2]})")

# =============================================================================
# 逐档位生成
# =============================================================================

total_start = time.time()
generated_count = 0
skipped_count = 0

for step, label in RESOLUTIONS:
    glb_path = os.path.join(DATA_DIR, f"brain_{label}.glb")

    # 增量生成：已生成完毕的精度档位直接跳过，支持中断后继续
    if os.path.exists(glb_path):
        print(f">>> [{label}] GLB 已存在，跳过")
        skipped_count += 1
        continue

    t0 = time.time()
    print(f"\n{'-' * 40}")
    print(f">>> [{label}] 等效分辨率 {step * 10} μm  |  降采样步长 step={step}")

    # -- 降采样与前景二值化 --
    # 标注矩阵值域：0=背景(脑外)，1=非脑组织(纤维束等)，>=2=脑区
    # > 1 筛选出脑组织体素，转为 0/1 二值掩膜
    try:
        mask = (av[::step, ::step, ::step] > 1).astype(np.uint8)
    except MemoryError:
        print(f">>> [{label}] 内存不足，降采样失败，自动跳过")
        skipped_count += 1
        continue

    if np.max(mask) == 0:
        print(f">>> [{label}] 错误：mask 为空（降采样后无前景体素），跳过")
        skipped_count += 1
        continue

    print(f">>> [{label}] mask 维度: {mask.shape}  |  "
          f"前景体素: {np.count_nonzero(mask):,}")

    # -- 形态学平滑 --
    # 闭运算（先膨胀后腐蚀）：填充脑组织内部的微小空洞，消除二值化产生的锯齿
    # 开运算（先腐蚀后膨胀）：去除孤立的前景噪点，断开细窄的伪连接
    print(f">>> [{label}] 正在形态学平滑...")
    selem = ball(1)  # 半径=1 的结构元素（3×3×3 球）
    mask = binary_closing(mask, selem)
    mask = binary_opening(mask, selem)
    mask = mask.astype(np.uint8)

    # -- 零填充边界扩展 --
    # 在掩膜六个面各填充一层背景体素 (值=0)，
    # 使脑组织在所有方向均被背景包围，
    # 确保 Marching Cubes 提取的表面网格为封闭流形
    mask_padded = np.pad(mask, pad_width=1, mode='constant', constant_values=0)

    # -- Marching Cubes 表面重建 --
    # 在二值掩膜上以 level=0.5 提取等值面（即 0 与 1 的中点），
    # 该等值面恰穿过脑组织的外表面。
    # 返回顶点坐标为 mask_padded 的体素索引（含 padding 偏移）
    print(f">>> [{label}] 正在计算表面网格...")
    try:
        verts_voxel, faces, _, _ = marching_cubes(mask_padded, level=0.5)
    except MemoryError:
        print(f">>> [{label}] Marching Cubes 内存不足，自动跳过")
        skipped_count += 1
        continue

    # -- 坐标恢复至原始分辨率 --
    # (verts - 1)：扣除 padding 引入的 1 体素偏移
    # 乘 step：将降采样坐标恢复至 10 μm 全分辨率 CCF 体素空间
    verts_voxel = (verts_voxel - 1) * step

    # -- 坐标预变换：CCF 体素 -> Bregma 毫米 --
    # 将坐标变换从浏览器端移到生成阶段，
    # 前端加载后顶点即已是 Bregma 坐标系，无需运行时变换
    print(f">>> [{label}] 正在转换为 Bregma 坐标...")
    verts_bregma = ccf_to_bregma(verts_voxel)

    # Y 轴取反：DV 正值=腹侧 -> Three.js Y-up 世界坐标系，-Y=腹侧
    verts_bregma[:, 1] *= -1

    # -- 导出 .glb --
    # 先写入临时文件，Draco 压缩成功后替换
    print(f">>> [{label}] 正在导出 GLB...")
    raw_path = glb_path + ".tmp"
    mesh = trimesh.Trimesh(vertices=verts_bregma, faces=faces)
    mesh.export(raw_path, file_type='glb')
    pre_draco_mb = os.path.getsize(raw_path) / (1024 * 1024)

    # -- Draco 几何压缩 --
    # Google Draco 算法通过顶点量化与熵编码
    # 将三角形网格压缩 5~15 倍，大幅减少前端网络传输体积
    print(f">>> [{label}] 正在 Draco 压缩...")
    draco_failed = False
    try:
        result = subprocess.run(
            ["npx", "@gltf-transform/cli", "draco", raw_path, glb_path],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=300,
        )
        if result.returncode == 0 and os.path.exists(glb_path):
            os.remove(raw_path)
            draco_mb = os.path.getsize(glb_path) / (1024 * 1024)
            ratio = pre_draco_mb / draco_mb if draco_mb > 0 else 0
        else:
            draco_failed = True
    except subprocess.TimeoutExpired:
        draco_failed = True
    if draco_failed:
        # Draco 压缩失败（npx 不可用、超时或返回非零退出码）时，
        # 保留未压缩 GLB 作为降级输出，确保构建流程不中断
        if os.path.exists(raw_path):
            os.rename(raw_path, glb_path)
        draco_mb = pre_draco_mb
        ratio = 1.0
        print(f">>> [{label}] [WARNING] Draco 压缩失败，保留未压缩 GLB")

    elapsed = time.time() - t0
    generated_count += 1
    print(f">>> [{label}] OK  顶点: {len(verts_bregma):,}  "
          f"面: {len(faces):,}  "
          f"{pre_draco_mb:.1f} MB -> {draco_mb:.1f} MB "
          f"({ratio:.1f}×)  "
          f"耗时: {elapsed:.1f}s")

# =============================================================================
# 生成结果汇总
# =============================================================================

total_elapsed = time.time() - total_start
print(f"\n{'=' * 60}")
print(f">>> 完成！生成: {generated_count}  跳过: {skipped_count}  "
      f"总耗时: {total_elapsed:.1f}s")
print(f">>> 输出目录: {DATA_DIR}")
print(f">>> 坐标体系: Bregma mm (X=AP, Y=-DV, Z=ML)   -   前端加载后即用")
print(f"{'=' * 60}")
