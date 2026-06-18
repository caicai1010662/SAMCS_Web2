# =====================================================================
# make_3d_model.py — 多精度脑模型批量导出工具（Bregma mm 坐标烘焙版）
#
# 从 Allen CCF v3 标注矩阵提取大脑 3D 表面网格，
# 直接在 Python 端将坐标从 CCF 体素空间转换到 Bregma 毫米空间，
# 写入 .glb 文件并施加 Draco 几何压缩。
#
# 输出：10μm ~ 100μm 共 10 档（每 10μm 一档）
# =====================================================================

import numpy as np
from skimage.measure import marching_cubes
from skimage.morphology import ball, binary_closing, binary_opening
import trimesh
import os
import time
import sys
import math
import subprocess

# =====================================================================
# Allen CCF v3 → Bregma 坐标变换参数
# 与前端 getTransformMatrices() 完全一致，标准 B-L = 4.1mm
# =====================================================================

# Bregma 点在 CCF 体素空间中的坐标 (10μm 分辨率)
BREGMA_CCF = np.array([520.0, 44.0, 570.5])

# 各向异性缩放系数（含坐标轴翻转）→ 体素 → mm
SCALE = np.array([-1.031 / 100,   # X: AP, 取反
                   0.885 / 100,   # Y: DV, 正值=腹侧
                   0.952 / 100])  # Z: ML

# Z 轴偏转角（解剖学偏转）
THETA = math.radians(5)
COS_T = math.cos(THETA)
SIN_T = math.sin(THETA)


def ccf_to_bregma(verts):
    """
    将顶点从 CCF 体素坐标批量转换为 Bregma 毫米坐标。

    变换链：平移(Bregma原点) → 各向异性缩放 → Z轴旋转5°
    与前端 getTransformMatrices() 数学上完全等价。
    """
    # Step 1: 平移到 Bregma 原点
    t = verts - BREGMA_CCF

    # Step 2: 各向异性缩放
    s = t * SCALE

    # Step 3: Z 轴旋转 5°
    rx = s[:, 0] * COS_T - s[:, 1] * SIN_T
    ry = s[:, 0] * SIN_T + s[:, 1] * COS_T
    rz = s[:, 2]

    return np.column_stack([rx, ry, rz])


# =====================================================================
# 精度档位定义（10μm ~ 100μm，步长=整数，step×10=μm）
# =====================================================================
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

# =====================================================================
# 路径解析
# =====================================================================
BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(BASE_DIR, "Data")
ANNOTATION_PATH = os.path.join(DATA_DIR, "annotation_volume_10um_by_index.npy")

if not os.path.exists(ANNOTATION_PATH):
    print(f">>> 错误：找不到标注文件 {ANNOTATION_PATH}")
    sys.exit(1)

# =====================================================================
# 内存映射加载
# =====================================================================
print("=" * 60)
print(">>> SAMCS 多精度脑模型批量生成（GLB + Draco）")
print(f">>> 数据源: {ANNOTATION_PATH}")
print("=" * 60)

av = np.load(ANNOTATION_PATH, mmap_mode='r')
print(f">>> 图谱维度: {av.shape}  (AP × DV × ML)")

# =====================================================================
# 逐档位生成
# =====================================================================
total_start = time.time()
generated_count = 0
skipped_count = 0

for step, label in RESOLUTIONS:
    glb_path = os.path.join(DATA_DIR, f"brain_{label}.glb")
    if os.path.exists(glb_path):
        print(f">>> [{label}] GLB 已存在，跳过")
        skipped_count += 1
        continue

    t0 = time.time()
    print(f"\n{'─' * 40}")
    print(f">>> [{label}] 等效分辨率 {step * 10}μm  |  降采样步长 step={step}")

    # ---- 降采样 + 二值化 ----
    try:
        mask = (av[::step, ::step, ::step] > 1).astype(np.uint8)
    except MemoryError:
        print(f">>> [{label}] 内存不足，降采样失败，自动跳过")
        skipped_count += 1
        continue

    if np.max(mask) == 0:
        print(f">>> [{label}] 错误：mask 为空，跳过")
        skipped_count += 1
        continue

    print(f">>> [{label}] mask 维度: {mask.shape}  |  "
          f"前景体素: {np.count_nonzero(mask):,}")

    # ---- 形态学平滑：闭运算补孔 + 开运算去噪 ----
    print(f">>> [{label}] 正在形态学平滑...")
    selem = ball(1)
    mask = binary_closing(mask, selem)
    mask = binary_opening(mask, selem)
    mask = mask.astype(np.uint8)

    # ---- 包裹边界 ----
    mask_padded = np.pad(mask, pad_width=1, mode='constant', constant_values=0)

    # ---- Marching Cubes 提取表面（体素坐标）----
    print(f">>> [{label}] 正在计算表面网格...")
    try:
        verts_voxel, faces, _, _ = marching_cubes(mask_padded, level=0.5)
    except MemoryError:
        print(f">>> [{label}] Marching Cubes 内存不足，自动跳过")
        skipped_count += 1
        continue

    # ---- 坐标还原：去包裹偏移，乘回步长 → CCF 体素坐标 ----
    verts_voxel = (verts_voxel - 1) * step

    # ---- ★ 烘焙：CCF 体素坐标 → Bregma 毫米坐标 ----
    print(f">>> [{label}] 正在烘焙 Bregma 坐标...")
    verts_bregma = ccf_to_bregma(verts_voxel)

    # Y 轴取反：DV 正值=腹侧 → Three.js Y-up 世界，-Y=腹侧
    verts_bregma[:, 1] *= -1

    # ---- 写入原始 .glb 文件（trimesh 导出到临时路径）----
    print(f">>> [{label}] 正在导出 GLB...")
    raw_path = glb_path + ".tmp"
    mesh = trimesh.Trimesh(vertices=verts_bregma, faces=faces)
    mesh.export(raw_path, file_type='glb')
    pre_draco_mb = os.path.getsize(raw_path) / (1024 * 1024)

    # ---- Draco 压缩 ----
    print(f">>> [{label}] 正在 Draco 压缩...")
    result = subprocess.run(
        f'npx @gltf-transform/cli draco "{raw_path}" "{glb_path}"',
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        timeout=300, shell=True
    )
    if result.returncode == 0 and os.path.exists(glb_path):
        os.remove(raw_path)
        draco_mb = os.path.getsize(glb_path) / (1024 * 1024)
        ratio = pre_draco_mb / draco_mb if draco_mb > 0 else 0
    else:
        # Draco 失败则保留未压缩版
        os.rename(raw_path, glb_path)
        draco_mb = pre_draco_mb
        ratio = 1.0
        print(f">>> [{label}] ⚠ Draco 压缩失败，保留未压缩 GLB")

    file_size_mb = draco_mb
    elapsed = time.time() - t0
    generated_count += 1
    print(f">>> [{label}] OK 顶点: {len(verts_bregma):,}  面: {len(faces):,}  "
          f"预压缩: {pre_draco_mb:.1f}MB → Draco: {file_size_mb:.1f}MB ({ratio:.1f}×)  "
          f"耗时: {elapsed:.1f}s")

# =====================================================================
# 汇总
# =====================================================================
total_elapsed = time.time() - total_start
print(f"\n{'=' * 60}")
print(f">>> 完成！生成: {generated_count}  跳过: {skipped_count}  总耗时: {total_elapsed:.1f}s")
print(f">>> 输出目录: {DATA_DIR}")
print(f">>> 坐标体系: Bregma mm (X=AP, Y=-DV, Z=ML)")
print(f"{'=' * 60}")
