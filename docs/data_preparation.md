# SAMCS Web 数据准备指南

> 说明运行项目所需的数据文件来源、路径与加载模式。

## 1. 数据文件

### 1.1 体数据（后端启动必需）

| 文件 | 默认路径 | 大小 | dtype | 说明 |
|------|---------|------|-------|------|
| 标注矩阵 | `C:/SAMCS_Data/annotation_volume_10um_by_index.npy` | ~2.3 GB | int16 | Allen CCF v3 脑区标签 |
| 模板矩阵 | `C:/SAMCS_Data/template_volume_10um.npy` | ~2.3 GB | uint16 | Nissl 染色灰度模板 |

两文件维度均为 `(1320, 800, 1140)`，10 μm 分辨率。路径在 `Backend/core/config.py` 中配置，可切换至项目 `Data/` 目录。

### 1.2 前端资源（启动时加载）

| 文件 | 说明 |
|------|------|
| `Data/brain_10um.glb` ~ `brain_100um.glb` | 10 档精度 3D 脑表面模型 |
| `Data/structure_tree_safe_2017.csv` | 脑区字典 (ID、缩写、名称、颜色) |
| `Frontend/BlackCatSheriff.ico` | 网站图标 |

GLB 模型由 `Backend/make_3d_model.py` 离线生成。

## 2. 数据来源

体数据来自 [Allen Institute for Brain Science](https://atlas.brain-map.org/) 的 CCF v3。原始格式为 NIfTI/NRRD，经预处理转为 NumPy `.npy`。脑区字典 `structure_tree_safe_2017.csv` 是 Allen CCF v3 结构树导出。

## 3. 加载模式

| 模式 | 方法 | 启动 | 内存 | 运行时延迟 | 适用 |
|------|------|------|------|-----------|------|
| 全量 RAM（当前） | `np.load(path)` | 1~2s | ~4.6 GB | ~10ms | >=16GB RAM |
| mmap 映射（备用） | `np.load(path, mmap_mode='r')` | <1s | 按需分页 | ~50ms(首次) | 低内存 |

切换方式：在 `Backend/core/volumes.py` 中注释当前区块，恢复备用区块。

## 4. 首次使用检查

- [ ] 体数据文件就位（`C:/SAMCS_Data/` 或 `Data/`，与 `config.py` 路径一致）
- [ ] `Data/` 下至少有一个 `brain_*.glb`
- [ ] `Data/structure_tree_safe_2017.csv` 存在
- [ ] Python 3.9+，`pip install -r requirements.txt` 已完成
- [ ] 系统 RAM >=16 GB（全量模式）或任意（mmap 模式）

## 5. 常见问题

**启动时 Python 2 header 警告？** 无害。`.npy` 由旧版 Python 创建，不影响功能。

**SSD vs HDD？** 全量 RAM 模式下无区别；mmap 模式下 SSD 首次访问延迟更低。
