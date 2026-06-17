# SAMCS — 小鼠脑立体定位导航系统

基于 Allen CCF v3 脑图谱的三维立体定位导航 Web 应用。为神经科学实验中的 Neuropixels 探针植入提供实时 3D 可视化、Bregma 坐标定位与 2D 三切面脑区识别。

## 技术栈

| 层 | 技术 |
|----|------|
| 前端 3D | Three.js (ES Module) + OrbitControls |
| 前端 2D | Canvas 2D 三切面渲染 + 脑区轮廓检测 |
| 后端 | FastAPI + uvicorn |
| 数据 | Allen CCF v3 (1320×800×1140 voxels, 10μm) |
| 网格生成 | scikit-image Marching Cubes |

## 项目结构

```
SAMCS_Web2/
├── Backend/
│   ├── main.py              # FastAPI 服务端 (Bregma切片/脑区查询/探针轨迹采样)
│   └── make_3d_model.py     # OBJ 脑模型离线生成器 (Marching Cubes)
├── Frontend/
│   ├── index.html           # 主页面
│   ├── js/
│   │   └── app.js           # 核心引擎 (3D渲染 + 2D三切面 + 运动学计算)
│   └── css/
│       └── styles.css       # VSCode Light+ 主题样式
├── Data/
│   ├── annotation_volume_10um_by_index.npy  # 脑区标签矩阵 (~5GB, 需自行下载)
│   ├── template_volume_10um.npy            # Nissl 模板矩阵 (~2.5GB, 需自行下载)
│   ├── structure_tree_safe_2017.csv        # 脑区结构字典
│   ├── brain_*.obj                         # 预烘焙脑表面模型 (6 精度)
│   └── neuropixels_trajectory_explorer.m   # MATLAB 参考实现
└── README.md
```

## 快速开始

### 1. 环境要求

- Python 3.9+
- 运行依赖：`numpy`, `fastapi`, `uvicorn`
- OBJ 重新生成依赖：`scikit-image`

```bash
pip install numpy fastapi uvicorn

# 仅在需要重新生成 Data/brain_*.obj 时安装
pip install scikit-image
```

### 2. 数据准备

从 Allen Institute 下载 CCF v3 脑图谱数据，放入 `Data/` 目录：

- `annotation_volume_10um_by_index.npy` — 脑区标注矩阵
- `template_volume_10um.npy` — Nissl 染色模板矩阵
- `structure_tree_safe_2017.csv` — 脑区结构字典
- `brain_*.obj` — 3D 脑表面模型文件

### 3. 启动后端

```bash
cd Backend
python main.py
```

服务默认运行在 `http://127.0.0.1:8000`，并自动托管前端页面。

如果 8000 端口已被占用，后端只会打印手动处理提示，不会自动终止其他进程。请按终端提示释放端口后重新启动。

### 4. 打开浏览器

推荐访问 `http://127.0.0.1:8000`。也可以通过 VSCode Live Server 打开 `Frontend/index.html`，但后端 API 仍需保持运行。

## 功能说明

### 主界面布局

- 顶部提供 `3D 模型 / 2D 切片` 主视图切换。
- 3D 与 2D 共用一个主舞台，当前只显示一个面板，避免上下分屏挤占空间。
- 3D 视图的立体定位参数面板固定在右下角，脑区信息固定在右上角。
- 2D 视图的切面切换和图层开关位于顶部工具栏。

### 3D 脑模型

- 6 档精度：50μm / 60μm / 70μm / 80μm / 90μm / 100μm
- OBJ 模型由 `make_3d_model.py` 离线生成，坐标已烘焙为 Bregma mm
- 支持旋转/缩放/平移，预设 4 个视角（3D / 冠状 / 矢状 / 水平）。

### 2D 三切面切片

- 支持冠状、矢状、水平三个切面。
- 切片由后端按 Bregma 坐标系重采样，避免直接读取 CCF 直切片造成解剖角度偏差。
- Nissl 灰度底图、彩色脑区标注、边界轮廓和结构标签可独立开关。
- 边界轮廓使用外层柔和描边 + 内层实线描边，提高轮廓清晰度。
- 白色十字线 + 红色圆点标记当前探针位置。

### 探针导航

- 立体定位参数：AP / ML / DV / Pitch / Yaw / B-L 距离
- 蓝色探针模型 + 红色虚线轨迹引导线
- 实时脑区名称显示

### 坐标变换

```
CCF 体素空间 ←→ Bregma 毫米空间

Bregma → CCF:  Bregma 毫米坐标 → Allen CCF 体素坐标
2D 切片:       在 Bregma 坐标系定义切面 → 反变换回 CCF 体素空间采样
```

参数基于 C57BL/6J 小鼠标准值：B-L = 4.1mm，Bregma CCF = (520, 44, 570.5)。

## 后端接口概览

- `GET /get_bregma_slice`：返回 Bregma 对齐的 Nissl 灰度切片。
- `GET /get_bregma_annotation_slice`：返回 Bregma 对齐的脑区标注切片。
- `GET /get_region_by_point`：根据当前探针坐标查询脑区。
- `GET /get_probe_areas`：按探针轨迹采样经过的脑区片段。
- `/models/...`：静态托管 `Data/` 下的 OBJ 模型和结构字典。

## OBJ 模型生成

如需自定义精度或重新生成：

```bash
cd Backend
python make_3d_model.py
```

生成 50/60/70/80/90/100μm 六档脑表面网格，输出到 `Data/brain_*.obj`。

## 参考

- Allen CCF v3: [Allen Institute Mouse Brain Atlas](https://atlas.brain-map.org/)
- MATLAB 参考: `Data/neuropixels_trajectory_explorer.m` (Andy Peters)
- Wang et al. (2020): *The Allen Mouse Brain Common Coordinate Framework* (CCF v3)
