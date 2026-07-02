# SAMCS Web 数据准备指南

> 说明运行项目所需的数据文件来源、路径和加载模式。

## 数据文件

### 体数据

后端启动必须能找到以下两个 `.npy` 文件：

| 文件 | 默认路径 | 大小 | dtype | 说明 |
| --- | --- | --- | --- | --- |
| annotation 矩阵 | `C:/SAMCS_Data/annotation_volume_10um_by_index.npy` | 约 2.3 GB | int16 | Allen CCF v3 脑区标签 |
| template 矩阵 | `C:/SAMCS_Data/template_volume_10um.npy` | 约 2.3 GB | uint16 | Nissl 灰度模板 |

两文件维度均为 `(1320, 800, 1140)`，分辨率为 10 μm。路径在 `backend/core/config.py` 中配置，也可切换到项目内的 `data/` 目录。

### 前端和静态资源

| 文件 | 说明 |
| --- | --- |
| `data/brain_10um.glb` 到 `data/brain_100um.glb` | 10 档精度 3D 脑表面模型 |
| `data/structure_tree_safe_2017.csv` | 脑区字典，包含 ID、缩写、名称和颜色 |
| `frontend/BlackCatSheriff.ico` | 网站图标 |

GLB 模型由 `backend/make_3d_model.py` 离线生成。当前前端默认加载 `brain_100um.glb`，但 `brain_10um.glb` 到 `brain_100um.glb` 是同一套 3D 脑表面 LOD 资产，并通过 `/models` 静态挂载对外提供。其他档位可用于性能、质量和部署诊断对比，因此作为数据资产保留。

## 数据来源

体数据来自 [Allen Institute for Brain Science](https://atlas.brain-map.org/) 的 CCF v3。原始格式通常为 NIfTI 或 NRRD，本项目使用预处理后的 NumPy `.npy` 文件。

`structure_tree_safe_2017.csv` 是 Allen CCF v3 结构树导出的脑区字典。

## 加载模式

| 模式 | 方法 | 启动速度 | 内存 | 运行时延迟 | 适用场景 |
| --- | --- | --- | --- | --- | --- |
| 全量 RAM（当前默认） | `np.load(path)` | 约 1 到 2 秒 | 约 4.6 GB | 约 10 ms | 内存 >= 16 GB |
| mmap 映射（备用） | `np.load(path, mmap_mode='r')` | 小于 1 秒 | 按需分页 | 首次访问约 50 ms | 低内存机器 |

切换方式：在 `backend/core/volumes.py` 中注释当前加载区块，恢复备用区块。

## 首次使用检查

- [ ] 体数据文件位于 `C:/SAMCS_Data/` 或 `data/`，并与 `config.py` 路径一致。
- [ ] `data/` 下至少存在一个 `brain_*.glb`。
- [ ] `data/structure_tree_safe_2017.csv` 存在。
- [ ] Python 3.9+ 可用，且已执行 `pip install -r requirements.txt`。
- [ ] 全量 RAM 模式建议系统内存 >= 16 GB；mmap 模式可用于较低内存环境。

## 常见问题

**启动时出现 Python 2 header 警告**  
通常无害。`.npy` 文件可能由旧版本 Python 或 NumPy 创建，不影响当前读取。

**SSD 与 HDD 有什么区别**  
全量 RAM 模式下差异主要体现在启动加载阶段；mmap 模式下 SSD 首次访问延迟更低。
