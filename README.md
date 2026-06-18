# 🧠 SAMCS — 小鼠脑立体定位导航系统

> 一句话说清楚：**这是一个网页应用，在 3D 大脑模型上实时显示探针位置，帮助神经科学实验精确定位。**

---

## 📖 写给新手：这个项目是干什么的？

神经科学家做小鼠脑实验时，需要把一根极细的探针（Neuropixels）精准插入大脑的某个脑区。问题是——**脑壳盖着你根本看不见里面**。就像闭着眼把吸管插进奶茶里找珍珠，全靠猜。

SAMCS 解决的就是这个问题：

1. 把 Allen 研究院的 **小鼠脑图谱（CCF v3）** 做成一个 **3D 交互模型**，在浏览器里可以旋转、缩放
2. 你拖动滑块设定探针的 **立体定位坐标**（前后/左右/深度），系统实时算出探针扎到了哪个脑区
3. 同时显示 **2D 切片图**（类似 CT/MRI 的三个切面），让你从不同角度确认位置

### 🎯 核心概念小词典

| 术语 | 通俗解释 |
|------|----------|
| **Bregma（前囟）** | 小鼠头骨的十字交叉点，是脑定位的"原点"——就像测量身高时脚底是零点 |
| **CCF v3** | Allen 研究院发布的 3D 脑图谱，把整个小鼠脑切成 1320×800×1140 个立方体小块 |
| **体素（Voxel）** | 就是 3D 的"像素"——每个小方块代表 10μm×10μm×10μm 的一小块脑组织 |
| **AP / ML / DV** | 三个坐标轴：前后（Anterior-Posterior）、左右（Medial-Lateral）、深度（Dorsal-Ventral） |
| **Nissl 染色** | 一种把脑细胞染成灰白色的技术，染色深浅≈细胞密度，用来画脑区边界 |
| **Marching Cubes** | 一种算法，从 3D 数据中"挖"出表面轮廓——就像从冰块中雕刻出雕像 |

---

## 🛠️ 技术栈（小白版）

| "做什么" | "用什么" | "为什么选它" |
|----------|----------|--------------|
| 3D 渲染 | Three.js | 浏览器里就能跑 3D，不需要装任何软件 |
| 2D 切片 | Canvas 2D | 画图快，不卡顿 |
| 后端服务 | FastAPI + uvicorn | Python 写的，简单好改 |
| 数据处理 | NumPy | 处理巨型矩阵的神器 |
| 脑模型生成 | scikit-image + trimesh | 自动从数据中提取 3D 表面 |

---

## 🚀 快速开始（零基础也能跑）

### 第 1 步：安装 Python

你的电脑需要 Python 3.9 或更高版本。

```bash
# 检查是否已安装
python --version
# 如果显示 Python 3.9+ 就 OK，否则去 python.org 下载
```

### 第 2 步：下载项目 & 安装依赖

```bash
# 进入项目根目录（就是包含这个 README.md 的文件夹）
cd SAMCS_Web2

# 一键安装所有依赖（就是 requirements.txt 里列的那 5 个包）
pip install -r requirements.txt
```

> 💡 这个命令会安装 numpy、fastapi、uvicorn、scikit-image、trimesh。其中 scikit-image 和 trimesh 只在"重新生成脑模型"时才需要，日常使用可以不装。

### 第 3 步：准备数据文件

在 `Data/` 文件夹下，你需要有这些文件：

| 文件 | 大小 | 说明 | 从哪里来 |
|------|------|------|----------|
| `template_volume_10um.npy` | ~2.3 GB | Nissl 染色模板（灰度值） | Allen Institute 下载 |
| `annotation_volume_10um_by_index.npy` | ~2.3 GB | 脑区编号矩阵（每个体素属于哪个脑区） | Allen Institute 下载 |
| `structure_tree_safe_2017.csv` | 220 KB | 脑区名称字典（编号→名称） | 项目已包含 |
| `brain_*.glb` | 10 个文件 | 不同精度的 3D 脑模型 | 运行生成脚本得到 |

> ⚠️ 两个 `.npy` 文件加起来约 4.6 GB，是最大的文件。如果没有，联系项目负责人获取，或从 [Allen Brain Atlas](https://atlas.brain-map.org/) 下载原始数据后转换。

### 第 4 步：启动后端

```bash
# 在项目根目录执行（不是 Backend/ 里面！）
python Backend/main.py
```

看到类似这样的输出就说明成功了：

```
INFO:     Started server process
INFO:     Uvicorn running on http://127.0.0.1:8000
```

### 第 5 步：打开浏览器

访问 **http://127.0.0.1:8000**，就能看到 3D 脑模型了！

> 💡 也可以用 VSCode 的 Live Server 打开 `Frontend/index.html`，但后端 API 必须保持运行（否则切片和脑区数据拿不到）。

---

## 🎮 怎么用？

### 主界面

```
┌──────────────────────────────────────────────┐
│  [3D 模型]  [2D 切片]     ← 视图切换        │
├──────────────────────────────────────────────┤
│                                              │
│                   主舞台                      │
│           (3D 大脑 / 2D 切片图)               │
│                                              │
│                                    ┌───────┐ │
│                                    │脑区信息│ │
│                                    │       │ │
│                                    └───────┘ │
│                        ┌─────────────────┐   │
│                        │ 探针定位参数     │   │
│                        │ AP  ML  DV  ... │   │
│                        └─────────────────┘   │
└──────────────────────────────────────────────┘
```

### 3D 视图操作

| 操作 | 怎么玩 |
|------|--------|
| 🔄 旋转 | 鼠标左键拖拽 |
| 🔍 缩放 | 鼠标滚轮 |
| ✋ 平移 | 鼠标右键拖拽 |
| 🎯 预设视角 | 点击"冠状面"/"矢状面"/"水平面"按钮 |

### 探针定位

1. 拖动 **AP / ML / DV** 滑块改变探针尖端的坐标
2. 拖动 **Pitch / Yaw** 滑块改变探针倾斜角度
3. 调整 **B-L 距离** 滑块适配不同小鼠个体的头骨大小
4. 右侧面板会**实时显示**探针经过的脑区名称和颜色条带

### 2D 切片视图

- 切换**冠状面 / 矢状面 / 水平面**三个切面
- 可以开关：灰度底图、彩色脑区标注、边界轮廓、红色十字线

---

## 📁 项目结构（简化版）

```
SAMCS_Web2/
├── Backend/               ← 后端（Python FastAPI）
│   ├── main.py            ← 启动入口，运行这个就启动了整个后端
│   ├── make_3d_model.py   ← 离线生成 3D 脑模型（一般不需要跑）
│   ├── core/              ← 核心算法：坐标变换、体数据加载、探针采样
│   └── routes/            ← API 接口：静态资源、切片、脑区查询
├── Frontend/              ← 前端（HTML + JS + CSS）
│   ├── index.html         ← 网页入口
│   ├── css/               ← 7 个 CSS 模块（tokens → base → layout → controls → views → probe）
│   └── js/                ← 12 个 JS 模块（app 入口 + data-fetch 数据层 + 8 个渲染/工具模块）
├── Data/                  ← 数据文件（脑图谱 .npy + 模型 .glb + 字典 .csv）
├── requirements.txt       ← Python 依赖清单
├── CLAUDE.md              ← 给 AI 助手的项目文档（技术细节）
└── README.md              ← 你正在读的文件（新手友好）
```

---

## 🔧 可选：重新生成脑模型

如果你需要不同精度的 3D 脑模型：

```bash
python Backend/make_3d_model.py
```

会生成 10 档精度（10μm ~ 100μm）的 GLB 模型文件到 `Data/` 目录。数字越小越精细，但文件越大、加载越慢。日常推荐使用 **30μm** 版本。

---

## 🐛 常见问题

### Q: 端口 8000 被占用了怎么办？

```bash
# Windows (PowerShell)
netstat -ano | findstr :8000        # 找到占用端口的 PID
taskkill /PID <PID> /F              # 杀掉它
```

### Q: 启动后浏览器一片空白？

1. 打开浏览器按 F12 → Console 面板，看有没有红色报错
2. 确认后端是否正在运行（终端里有没有 uvicorn 的输出）
3. 确认 Data 文件夹下的 `.npy` 和 `.glb` 文件是否存在

### Q: 拖动滑块很卡？

- 检查 Network 面板（F12 → Network），看 API 请求是否正常返回
- 如果请求一直 pending，可能是数据文件太大导致后端处理慢
- 尝试切换脑模型精度（选 50μm 或 100μm 会更快）

### Q: 数据文件从哪里下载？

`.npy` 文件来自 Allen Institute for Brain Science 的 CCF v3 数据。由于文件巨大（~5GB），建议联系项目组获取内部下载链接，而不是从官网慢慢下载。

---

## 📚 参考资源

- [Allen Mouse Brain Atlas](https://atlas.brain-map.org/) — 官方脑图谱
- Wang et al. (2020) — *The Allen Mouse Brain Common Coordinate Framework* (CCF v3 论文)
- 项目内的 `CLAUDE.md` — 更详细的技术参数和调试技巧
