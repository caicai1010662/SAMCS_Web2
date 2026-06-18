# =====================================================================
# make_3d_model.py — 多精度脑模型批量导出工具（Bregma mm 坐标烘焙版）
#
# 从 Allen CCF v3 标注矩阵提取大脑 3D 表面网格，
# 直接在 Python 端将坐标从 CCF 体素空间转换到 Bregma 毫米空间，
# 写入 .obj 文件。前端不再需要 ccfToBregma 矩阵变换。
#
# 输出：50μm / 60μm / 70μm / 80μm / 90μm / 100μm 六档
# =====================================================================

import numpy as np
from skimage.measure import marching_cubes
from skimage.morphology import ball, binary_closing, binary_opening
import os
import time
import sys
import math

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
# 精度档位定义（仅 50μm - 100μm）
# =====================================================================
RESOLUTIONS = [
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
print(">>> SAMCS 多精度脑模型批量生成（Bregma mm 坐标）")
print(f">>> 数据源: {ANNOTATION_PATH}")
print("=" * 60)

av = np.load(ANNOTATION_PATH, mmap_mode='r')
print(f">>> 图谱维度: {av.shape}  (AP × DV × ML)")

# =====================================================================
# 逐档位生成
# =====================================================================
total_start = time.time()

for step, label in RESOLUTIONS:
    obj_path = os.path.join(DATA_DIR, f"brain_{label}.obj")
    if os.path.exists(obj_path):
        print(f">>> [{label}] already exists, skipping")
        continue
    t0 = time.time()

    print(f"\n{'─' * 40}")
    print(f">>> [{label}] 等效分辨率 {step * 10}μm  |  降采样步长 step={step}")

    # ---- 降采样 + 二值化 ----
    mask = (av[::step, ::step, ::step] > 1).astype(np.uint8)
    if np.max(mask) == 0:
        print(f">>> [{label}] 错误：mask 为空，跳过")
        continue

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
    verts_voxel, faces, _, _ = marching_cubes(mask_padded, level=0.5)

    # ---- 坐标还原：去包裹偏移，乘回步长 → CCF 体素坐标 ----
    verts_voxel = (verts_voxel - 1) * step

    # ---- ★ 烘焙：CCF 体素坐标 → Bregma 毫米坐标 ----
    print(f">>> [{label}] 正在烘焙 Bregma 坐标...")
    verts_bregma = ccf_to_bregma(verts_voxel)

    # ---- 写入 .obj 文件（顶点已是 Bregma mm）----
    with open(obj_path, 'w') as f:
        # 文件头标注坐标系
        f.write("# SAMCS brain model — Bregma mm coordinates\n")
        f.write(f"# Resolution: {step * 10}um  |  Vertices: {len(verts_bregma)}  |  Faces: {len(faces)}\n")
        f.write("# Coordinate system: X=AP(mm) Y=-DV(mm) Z=ML(mm)\n\n")
        for v in verts_bregma:
            f.write(f"v {v[0]:.4f} {-v[1]:.4f} {v[2]:.4f}\n")  # Y = -DV: 腹侧→负Y(向下)
        for face in faces:
            f.write(f"f {face[0]+1} {face[1]+1} {face[2]+1}\n")

    file_size_mb = os.path.getsize(obj_path) / (1024 * 1024)
    elapsed = time.time() - t0
    print(f">>> [{label}] OK 顶点: {len(verts_bregma):,}  面: {len(faces):,}  "
          f"文件: {file_size_mb:.1f}MB  耗时: {elapsed:.1f}s")

# =====================================================================
# 汇总
# =====================================================================
total_elapsed = time.time() - total_start
print(f"\n{'=' * 60}")
print(f">>> 全部完成！共生成 {len(RESOLUTIONS)} 个模型，总耗时 {total_elapsed:.1f}s")
print(f">>> 输出目录: {DATA_DIR}")
print(f">>> 坐标体系: Bregma mm (X=AP, Y=-DV, Z=ML)")
print(f"{'=' * 60}")
