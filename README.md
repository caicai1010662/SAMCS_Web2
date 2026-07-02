# SAMCS Web

SAMCS Web 是一个面向小鼠脑立体定位导航的科研 Web 工具。项目基于 Allen CCF v3 atlas，提供 3D 脑模型交互、Bregma 坐标切片、探针轴线脑区采样、脑区条带显示和脑表面 ContactPoint 检测。

后端使用 FastAPI + NumPy 处理 atlas 体数据、坐标变换和采样；前端使用 Three.js + Canvas 2D 完成 3D/2D 可视化与交互。

## 项目预览

<img src="./data/image.png" alt="SAMCS Web 运行界面" width="100%">

## 快速开始

环境建议：

- Windows 10/11
- Python 3.9+
- 16 GB 以上内存
- Chrome、Edge 或 Firefox

数据准备：

- 将 `annotation_volume_10um_by_index.npy` 和 `template_volume_10um.npy` 放入 `C:/SAMCS_Data/`
- 如需使用其他路径，修改 `backend/core/config.py`
- `data/` 下的 GLB 脑模型和脑区 CSV 字典由项目静态挂载提供

启动：

```powershell
pip install -r requirements.txt
python backend\main.py
```

访问：

```text
http://127.0.0.1:8000
```

启动后后端会全量加载 atlas 体数据，体数据维度为 `(1320, 800, 1140)`，运行时内存占用约 4.5 GB。

## 关键设计

- 坐标系统以 `docs/coordinate_system.md` 为真理源
- 脑区轮廓、标签和条带均由 annotation 数据驱动
- 探针轴线预计算使用 5 um 步长，前端基于 dense lookup 做 Depth 查表
- 切片 raw 数据与 rendered RGBA 分开缓存，避免图层切换重复请求 raw 切片
- 所有缓存均为运行期内存缓存，不持久化科研数据

## 文档入口

| 文档 | 内容 |
| --- | --- |
| [architecture.md](docs/architecture.md) | 模块职责、数据流、缓存归属和设计边界 |
| [coordinate_system.md](docs/coordinate_system.md) | Bregma、CCF、Three.js 坐标约定 |
| [api.md](docs/api.md) | 后端 API、External 输入接口、参数和返回格式 |
| [data_preparation.md](docs/data_preparation.md) | atlas 数据、GLB 资产和字典文件说明 |
| [slice_labels_design.md](docs/slice_labels_design.md) | 2D 切片脑区标签策略 |
| [validation_checklist.md](docs/validation_checklist.md) | 自动化检查和浏览器验收口径 |

## 常见问题

**端口 8000 被占用**

`backend/main.py` 会尝试释放旧进程。如需手动处理：

```powershell
netstat -ano | findstr :8000
taskkill /PID <PID> /F
```

## 参考文献

1. Allen Institute for Brain Science. (2011). *Allen Mouse Brain Atlas*. <https://atlas.brain-map.org/>
2. Wang Q, Ding S, Li Y ...The Allen Mouse Brain Common Coordinate Framework: A 3D Reference Atlas Cell, 2020; 181, 936-953.e20 <https://www.cell.com/cell/fulltext/S0092-8674(20)30402-5>
3. Peters, A. J. (2024). *neuropixels_trajectory_explorer* [Computer software]. GitHub. <https://github.com/petersaj/neuropixels_trajectory_explorer>
4. Steinmetz, N. (2024). *Modified Allen CCF 2017 for cortex-lab/allenCCF* [Data set]. Figshare. <https://doi.org/10.6084/m9.figshare.25365829>
5. Peters, A. (2023). *Allen CCF atlas* [Data set]. OSF. <https://osf.io/fv7ed/>
