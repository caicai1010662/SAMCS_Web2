# SAMCS Web

SAMCS Web 是一个面向小鼠脑立体定位实验的 Web 可视化工具。项目基于 Allen CCF v3 小鼠脑图谱，在浏览器中提供三维脑模型、Bregma 坐标定位、二维切片查看、探针轨迹脑区采样和探针-脑表面 ContactPoint 检测等功能。

本项目主要用于实验前规划、探针植入路径检查和脑区定位结果辅助核对。所有坐标以 Bregma 毫米坐标作为用户交互坐标，并在后端转换至 Allen CCF 体素坐标进行数据查询。

## 1. 主要功能

- 三维半透明小鼠脑模型显示。
- 基于 AP、ML、DV、Pit、Rot、B-L 和 Depth 的探针位姿控制。
- 冠状、矢状、水平三个 Bregma 对齐二维切片。
- 沿探针轴线生成的电极切片。
- 探针轨迹经过脑区的深度分段显示。
- 探针轴线与脑表面首次接触点 ContactPoint 检测。
- ContactPoint 与 TargetPoint 在三维视图和电极切片中的辅助标记。

## 2. 技术栈

| 模块 | 技术 |
| --- | --- |
| 后端服务 | FastAPI, uvicorn |
| 数据处理 | NumPy |
| 三维渲染 | Three.js |
| 二维切片 | Canvas 2D |
| 数据格式 | Allen CCF v3, NumPy `.npy`, GLB, CSV |

## 3. 运行环境

建议环境：

- Windows 10/11
- Python 3.9 或更高版本
- 内存建议不低于 16 GB
- SSD 存放体数据文件
- 现代浏览器：Chrome、Edge 或 Firefox

后端启动时会将模板体数据和标注体数据全量加载到内存，当前内存占用约 4.5 GB。

## 4. 数据文件

运行时需要以下主要数据文件：

| 文件 | 默认路径 | 说明 |
| --- | --- | --- |
| `template_volume_10um.npy` | `C:/SAMCS_Data/` | Allen CCF v3 Nissl 灰度模板 |
| `annotation_volume_10um_by_index.npy` | `C:/SAMCS_Data/` | Allen CCF v3 脑区标注矩阵 |
| `structure_tree_safe_2017.csv` | `Data/` | 脑区 ID、缩写、名称和颜色字典 |
| `brain_*.glb` | `Data/` | 预生成三维脑模型 |

数据路径在 [Backend/core/config.py](Backend/core/config.py) 中配置。默认使用 `C:/SAMCS_Data/` 下的 SSD 数据副本。更多数据准备说明见 [docs/data_preparation.md](docs/data_preparation.md)。

## 5. 安装依赖

在项目根目录执行：

```powershell
pip install -r requirements.txt
```

如果使用虚拟环境，建议在项目根目录创建：

```powershell
python -m venv .venv
.\.venv\Scripts\activate
pip install -r requirements.txt
```

## 6. 启动服务

在项目根目录执行：

```powershell
python Backend\main.py
```

启动成功后终端应显示类似信息：

```text
>>> 正在启动 SAMCS 微电极植入模块...
>>> 全量加载成功！小鼠脑图谱维度: (1320, 800, 1140)
>>> 内存占用: 4592 MB (4.5 GB)，零磁盘 I/O 模式
INFO:     Uvicorn running on http://127.0.0.1:8000
```

随后在浏览器中访问：

```text
http://127.0.0.1:8000
```

`Backend/main.py` 会在启动前检查端口占用。如果 `8000` 端口已有旧服务进程，会先尝试结束旧进程，再启动当前服务。

## 7. 基本使用

### 7.1 三维视图

- 鼠标左键拖动：旋转脑模型。
- 鼠标滚轮：缩放视图。
- 鼠标右键拖动：平移视图。
- 右下角按钮：切换脑模型、灰度模板和切片显示状态。

### 7.2 探针参数

右侧控制面板包含：

- `B-L`：个体双侧耳杆距离，用于个体尺度校正。
- `Rot`：探针旋转角。
- `Pit`：探针俯仰角。
- `AP`、`ML`、`DV`：EntryPoint 的 Bregma 坐标。
- `Depth`：从 EntryPoint 沿探针方向推进的深度。
- `TargetPoint`：根据 EntryPoint、方向和 Depth 计算得到的目标点。

### 7.3 二维切片

左下角按钮可切换：

- 冠状切片
- 矢状切片
- 水平切片
- 电极切片

电极切片沿当前探针轴线生成，用于观察探针路径附近的组织结构。ContactPoint 与 TargetPoint 的关系会在该视图中以红色虚线辅助显示。

### 7.4 ContactPoint

ContactPoint 表示探针轴线首次进入脑表面的点。当前显示规则为：

- 三维视图中以红色点标记 ContactPoint。
- 红色虚线连接 ContactPoint 与探针末端。
- 右上角信息面板显示 ContactPoint 的 Bregma AP/ML/DV 坐标。
- 右上角不显示 CCF 坐标。
- 右侧控制面板不显示 ContactPoint 字段。

## 8. 项目结构

```text
SAMCS_Web2/
  Backend/
    main.py                  后端入口，FastAPI app 初始化和启动
    core/
      config.py              路径、HOST、PORT 配置
      volumes.py             体数据加载
      coord.py               Bregma/CCF 坐标变换与切片采样
      probe_sampling.py      探针脑区采样与 ContactPoint 搜索
    routes/
      static.py              前端与静态资源路由
      slices.py              切片 API
      regions.py             脑区、探针轨迹和 ContactPoint API

  Frontend/
    index.html               前端页面骨架
    css/                     样式模块
    js/
      app.js                 应用编排入口
      probe-state.js         探针状态读取与派生计算
      ui-state.js            UI 文本显示更新
      coords.js              前端坐标变换
      data-fetch.js          切片和体素数据请求
      collision-detect.js    ContactPoint 前端逻辑
      slice-2d.js            2D Canvas 渲染
      slice-3d.js            3D 切片平面渲染

  Data/                      CSV、GLB 和原始数据副本
  docs/                      架构、坐标、API、数据和验收文档
  requirements.txt           Python 依赖
  CLAUDE.md                  AI 编程助手规则
```

更详细的模块说明见 [docs/architecture.md](docs/architecture.md)。

## 9. API 文档

主要后端接口包括：

- `GET /`
- `GET /get_voxel`
- `GET /get_probe_areas`
- `GET /get_surface_contact`
- `GET /get_bregma_slice`
- `GET /get_bregma_annotation_slice`
- `GET /get_probe_slice`
- `GET /get_probe_annotation_slice`

参数和返回格式见 [docs/api.md](docs/api.md)。

## 10. 验证

基础语法检查：

```powershell
python -m py_compile Backend\main.py Backend\core\*.py Backend\routes\*.py
Get-ChildItem Frontend\js\*.js | ForEach-Object { node --check $_.FullName }
git diff --check
```

后端接口快速检查：

```powershell
curl http://127.0.0.1:8000/
curl "http://127.0.0.1:8000/get_voxel?x=520&y=44&z=570"
curl "http://127.0.0.1:8000/get_probe_areas?ap=0&ml=0&dv=0&pitch=90&rot=0&bl=4.1&depth=2.0"
curl "http://127.0.0.1:8000/get_surface_contact?ap=0&ml=0&dv=-1&pitch=90&rot=0&bl=4.1&depth=20"
```

完整手动验收清单见 [docs/validation_checklist.md](docs/validation_checklist.md)。

## 11. 常见问题

### 11.1 后端启动时提示 `.npy` Python 2 header warning

该警告来自 NumPy 读取旧版本生成的 `.npy` 文件，不影响当前功能。若需要消除警告，可在确认数据无误后用 Python 3 重新保存体数据文件。由于文件体积约 4.5 GB，不建议在普通维护中直接重写。

### 11.2 端口 8000 被占用

当前启动脚本会自动检查并释放旧服务进程。若仍然失败，可手动检查：

```powershell
netstat -ano | findstr :8000
taskkill /PID <PID> /F
```

### 11.3 页面无法显示切片

请依次检查：

- 后端是否正在运行。
- 浏览器 Console 是否有错误。
- `.npy` 数据文件路径是否正确。
- Network 面板中切片 API 是否返回 200。

## 12. 参考资料

- Allen Mouse Brain Atlas: https://atlas.brain-map.org/
- Wang et al., 2020, The Allen Mouse Brain Common Coordinate Framework.
- Allen CCF v3 data documentation.

## 13. 维护文档

- [docs/architecture.md](docs/architecture.md)
- [docs/coordinate_system.md](docs/coordinate_system.md)
- [docs/api.md](docs/api.md)
- [docs/data_preparation.md](docs/data_preparation.md)
- [docs/validation_checklist.md](docs/validation_checklist.md)
