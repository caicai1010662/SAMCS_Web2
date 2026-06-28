# SAMCS Web 数据准备指南

> 说明运行项目所需的数据文件来源、路径、格式和加载模式。

## 1. 数据文件清单

### 1.1 运行时必需（后端启动必须有）

| 文件 | 路径 | 大小 | 格式 | 说明 |
|------|------|------|------|------|
| 标注矩阵 | `C:/SAMCS_Data/annotation_volume_10um_by_index.npy` | ~2.3 GB | NumPy .npy, int16 | Allen CCF v3 脑区标签，值为 1-based 的 `structure_tree_safe_2017.csv` 行号 |
| 模板矩阵 | `C:/SAMCS_Data/template_volume_10um.npy` | ~2.3 GB | NumPy .npy, uint16 | Nissl 染色灰度模板，用于生成解剖背景切片 |

两个文件维度均为 `(1320, 800, 1140)`，10 μm 各向同性分辨率。

### 1.2 启动时必需（前端加载）

| 文件 | 路径 | 大小 | 说明 |
|------|------|------|------|
| 脑模型 | `Data/brain_10um.glb` | ~12.3 MB | 最高精度 3D 脑表面模型（Draco 压缩） |
| 脑模型 | `Data/brain_20um.glb` ~ `brain_100um.glb` | 0.1~3.4 MB | 多级 LOD（前端可切换精度） |
| 脑区字典 | `Data/structure_tree_safe_2017.csv` | 221 KB | Allen CCF v3 脑区行号、ID、缩写、名称和颜色映射 |
| 网站图标 | `Frontend/BlackCatSheriff.ico` | 4 KB | favicon |

### 1.3 参考文件（非必需）

| 文件 | 说明 |
|------|------|
| `Data/AllenCCFv3_PIIS0092867420304025.pdf` | CCF v3 原始论文 |
| `Data/2022.05.09.491042v4.full.pdf` | 相关参考论文 |
| `Data/neuropixels_trajectory_explorer.m` | MATLAB 参考脚本 |

## 2. 数据来源

### 2.1 体数据

标注矩阵和模板矩阵来自 [Allen Institute for Brain Science](https://atlas.brain-map.org/) 的 Common Coordinate Framework version 3 (CCF v3)。

原始数据格式为 NIfTI / NRRD，本项目使用的 `.npy` 文件是经预处理转换后的 NumPy 格式。

### 2.2 GLB 脑模型

由 `Backend/make_3d_model.py` 从体数据离线生成：

```bash
python Backend/make_3d_model.py
```

生成过程：
1. 从标注矩阵提取脑表面等值面（Marching Cubes，阈值 = 1）
2. 将顶点坐标从 CCF 体素空间烘焙为 Bregma 毫米坐标（B-L=4.1）
3. 导出为 GLB 格式，Draco 压缩

生成 10 档精度（10μm ~ 100μm）。数字越小越精细，但文件越大、加载越慢。

### 2.3 脑区字典

`structure_tree_safe_2017.csv` 是 Allen CCF v3 的结构树导出文件，包含约 2000+ 行脑区条目，每行有：

| 列 | 说明 |
|-----|------|
| `id` | 脑区 ID（与标注矩阵中的值对应） |
| `acronym` | 缩写（如 `MOp`、`SSp`） |
| `name` | 全称（如 `Primary motor area`） |
| `color_hex_triplet` | RGB 十六进制颜色（如 `00FF00`） |

## 3. 路径配置

### 3.1 体数据路径

配置在 `Backend/core/config.py`：

```python
# 当前使用  -  SSD 高速盘路径
SSD_DATA_DIR = Path("C:/SAMCS_Data")
ANNOTATION_PATH = SSD_DATA_DIR / "annotation_volume_10um_by_index.npy"
TEMPLATE_PATH = SSD_DATA_DIR / "template_volume_10um.npy"

# 备用  -  项目内 Data/ 目录
# ANNOTATION_PATH = DATA_DIR / "annotation_volume_10um_by_index.npy"
# TEMPLATE_PATH = DATA_DIR / "template_volume_10um.npy"
```

切换方式：注释当前路径，恢复备用路径即可。

### 3.2 前端静态资源

`Backend/routes/static.py` 将 `/models` 挂载到 `Data/` 目录，因此 GLB 模型、CSV 字典等通过以下 URL 访问：

- `/models/brain_10um.glb`
- `/models/structure_tree_safe_2017.csv`

## 4. 加载模式

### 4.1 全量 RAM 模式（当前使用）

```python
annotation = np.load(str(ANNOTATION_PATH))   # ~2.3 GB -> RAM
template = np.load(str(TEMPLATE_PATH))       # ~2.3 GB -> RAM
```

- 启动耗时：约 1~2 秒（取决于磁盘速度）
- 内存占用：约 4.6 GB（两份体数据）+ 系统开销
- 运行时：零磁盘 I/O，切片采样延迟 ~10ms
- 需求：建议 ≥16 GB 系统 RAM

### 4.2 mmap 内存映射模式（备用）

```python
annotation = np.load(str(ANNOTATION_PATH), mmap_mode='r')
template = np.load(str(TEMPLATE_PATH), mmap_mode='r')
```

- 启动耗时：<1 秒
- 内存占用：仅虚拟地址空间（按需分页调入）
- 运行时：首次切片略慢（~50ms），热数据由 OS 磁盘缓存加速
- 需求：适合 <16 GB RAM 的机器

切换方式：在 `Backend/core/volumes.py` 中注释全量加载区块，恢复 mmap 区块。

## 5. 首次使用检查清单

- [ ] `C:/SAMCS_Data/` 目录存在，包含两个 `.npy` 文件
- [ ] 或 `Data/` 目录包含两个 `.npy` 文件（需修改 config.py 路径）
- [ ] `Data/` 目录包含 `brain_10um.glb`（至少一个精度）
- [ ] `Data/` 目录包含 `structure_tree_safe_2017.csv`
- [ ] 系统 RAM ≥16 GB（全量模式）或任意（mmap 模式）
- [ ] Python 3.9+，已安装 `requirements.txt` 依赖

## 6. 常见问题

**Q: .npy 文件在哪里下载？**
A: 文件来自 Allen Institute for Brain Science 的 CCF v3 数据。由于文件巨大（~5GB），联系项目负责人获取内部下载链接。

**Q: 启动时出现 "Reading .npy file required additional header parsing as it was created on Python 2" 警告？**
A: 这是无害警告。`.npy` 文件由 Python 2 创建，header 格式略有不同。不影响功能，可用 Python 3 重新保存文件以消除警告。

**Q: SSD 和 HDD 有区别吗？**
A: 首次加载时 SSD 快约 3~5 秒。运行时全量 RAM 模式下无区别；mmap 模式下 SSD 首次切片延迟更低。
