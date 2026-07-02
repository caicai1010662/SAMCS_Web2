# SAMCS Web

小鼠脑立体定位导航 Web 工具。基于 Allen CCF v3 图谱，提供三维脑模型交互、Bregma 坐标二维切片、探针轨迹脑区采样和脑表面 ContactPoint 检测。

## 快速开始

**环境**：Windows 10/11，Python 3.9+，≥16 GB RAM，Chrome/Edge/Firefox。

**数据**：将 `annotation_volume_10um_by_index.npy` 和 `template_volume_10um.npy` 放入 `C:/SAMCS_Data/`（或修改 `backend/core/config.py` 指向你的路径）。`data/` 下的 GLB 模型和 CSV 字典已随仓库提供。

```powershell
# 安装
pip install -r requirements.txt

# 启动
python backend\main.py

# 访问
# http://127.0.0.1:8000
```

启动后终端显示 "全量加载成功！维度: (1320, 800, 1140)"，内存占用约 4.5 GB。

## 功能

| 功能 | 说明 |
|------|------|
| 3D 脑模型 | 半透明表面模型，鼠标旋转/缩放/平移 |
| 探针位姿 | AP、ML、DV、Pitch、Rotation、Bregma-Lambda Distance、Depth 全参数控制（UI 显示 Pit、Rot、B-L 简称） |
| 2D 切片 | 冠状/矢状/水平 Bregma 对齐切片，含脑区着色、轮廓和标签 |
| 电极切片 | 沿探针轴线生成斜切面，含 ContactPoint→TargetPoint 蓝色虚线 |
| 脑区条带 | 探针路径上各脑区的彩色深度分段 |
| ContactPoint | 探针首次接触脑表面的点，蓝色标记+蓝色虚线，显示 Bregma 坐标 |

## 项目结构

```text
SAMCS_Web2/
├── backend/                  FastAPI 后端
│   ├── main.py               启动入口、端口管理
│   ├── core/                 坐标变换、体数据、探针采样、切片渲染
│   └── routes/               静态资源、切片 API (10 端点)、脑区/探针 API (3 端点)
├── frontend/
│   ├── index.html            应用页面
│   ├── js/                   18 个 ES Module (Three.js + Canvas 2D)
│   └── css/                  5 个样式模块
├── data/                     GLB 模型、CSV 字典（.npy 忽略）
├── docs/                     核心文档与外部参考脚本
│   └── references/           MATLAB/外部工具参考材料
├── scripts/                  项目检查脚本
├── CLAUDE.md                 AI 编程助手指南
└── requirements.txt          Python 依赖
```

## 文档

| 文档 | 内容 |
|------|------|
| [架构](docs/architecture.md) | 模块职责、数据流、设计决策 |
| [坐标系统](docs/coordinate_system.md) | Bregma ↔ CCF 变换公式与常量 |
| [API](docs/api.md) | 业务 API、静态路由、参数与返回格式 |
| [数据准备](docs/data_preparation.md) | 体数据来源、加载模式对比 |
| [层级化轮廓](docs/hierarchical_boundary_design.md) | 脑区边界渲染设计与当前状态 |
| [标签设计](docs/slice_labels_design.md) | 切片脑区缩写标签放置策略 |
| [验收清单](docs/validation_checklist.md) | 55+ 项手动功能验证 |

## 验证

```powershell
# 语法检查
python -m py_compile backend\main.py backend\core\*.py backend\routes\*.py
node --check frontend\js\*.js
git diff --check

# 后端快速测试
curl http://127.0.0.1:8000/
curl "http://127.0.0.1:8000/get_voxel?x=520&y=44&z=570"
curl "http://127.0.0.1:8000/prepare_probe_axis?ap=0&ml=0&dv=0&pitch=90&rotation=0&bregma_lambda_distance=4.1"
```

完整验收流程见 [docs/validation_checklist.md](docs/validation_checklist.md)。

## 常见问题

**端口 8000 占用？** `main.py` 启动时自动释放旧进程。手动：`netstat -ano | findstr :8000` → `taskkill /PID <PID> /F`。

**切片不显示？** 检查后端运行中、浏览器 Console 无错误、`.npy` 路径正确、Network 面板 API 返回 200。

**`.npy` Python 2 header 警告？** 无害，旧版 NumPy 生成文件导致，不影响功能。

## 参考

- [Allen Mouse Brain Atlas](https://atlas.brain-map.org/)
- Wang et al., 2020, The Allen Mouse Brain Common Coordinate Framework
