# SAMCS — 小鼠脑立体定位导航系统

> 📘 **本文档的定位**：这份 CLAUDE.md 是给 AI 编程助手（Claude Code）看的项目说明书。当你让 AI 帮你改代码时，
> AI 会先读这份文档来理解项目。所以里面都是"干货"——精确的路径、函数名、参数值。
> 如果你想了解"这个项目是干什么的"、"怎么跑起来"，请先看 [README.md](README.md)。

基于 Allen CCF v3 脑图谱的三维立体定位导航 Web 应用。

## 技术栈

| 层 | 技术 |
|----|------|
| 前端 3D | Three.js 0.160 (ES Module) + OrbitControls + Draco |
| 前端 2D | Canvas 2D + PapaParse |
| 后端 | FastAPI + uvicorn + numpy (mmap) |
| 数据 | Allen CCF v3 (1320×800×1140 voxels, 10μm) |

## 启动命令

```bash
# 后端 (Python 3.9+)
cd d:/MyRobot/SAMCS_Web/SAMCS_Web2
python Backend/main.py
# → http://127.0.0.1:8000

# 重新生成脑模型 (可选)
python Backend/make_3d_model.py
```

## 项目结构

```
SAMCS_Web2/
├── Backend/
│   ├── main.py              # FastAPI 入口：App初始化、中间件、路由注册、启动
│   ├── make_3d_model.py     # 脑模型 GLB 离线生成器 (Marching Cubes + Draco)
│   ├── core/
│   │   ├── config.py        # 路径、数据文件、HOST/PORT 配置
│   │   ├── volumes.py       # Allen CCF .npy 体数据 mmap 加载
│   │   ├── coord.py         # 坐标变换工具：Bregma↔CCF、切片网格、采样
│   │   └── probe_sampling.py # 探针轨迹脑区采样算法
│   └── routes/
│       ├── static.py        # 前端、favicon、模型、CSS、JS 静态资源
│       ├── slices.py        # 切片路由：Bregma对齐切片 + 原始CCF切片
│       └── regions.py       # 脑区路由：单点查询 + 探针轨迹采样
├── Frontend/
│   ├── index.html           # 主页面 (3D/2D 单视图切换)
│   ├── css/
│   │   ├── styles.css       # CSS 入口：通过 @import 组织模块
│   │   ├── tokens.css       # 主题变量、颜色、边框、圆角
│   │   ├── base.css         # html/body 基础排版
│   │   ├── layout.css       # sidebar/workspace/topBar/stage
│   │   ├── controls.css     # 表单、滑块、复选框、控制组
│   │   ├── views.css        # 2D/3D 视图、定位控件、脑区信息
│   │   └── probe-strip.css  # 探针脑区条带面板
│   └── js/
│       ├── app.js           # 入口：导入、字典加载、事件绑定、运动学主循环
│       ├── cache.js         # LRU缓存工具 + 请求去重高阶函数
│       ├── coords.js        # Bregma↔CCF坐标变换、体积边界、cache key
│       ├── three-scene.js   # Three.js 场景/相机/渲染器/光照/动画循环
│       ├── brain-model.js   # 脑模型 GLB 加载/材质/精度切换/B-L缩放
│       ├── probe-model.js   # 探针3D模型创建/位姿更新
│       ├── slice-3d.js      # 3D正交切片平面 (离屏Canvas→纹理)
│       ├── slice-2d.js      # 2D切片渲染管线 (灰度+彩色+轮廓+十字线)
│       └── probe-areas.js   # 探针脑区条带 (API请求+3D着色+2D面板)
├── Data/
│   ├── annotation_volume_10um_by_index.npy  # 脑区标签矩阵 (int16, ~2.3GB)
│   ├── template_volume_10um.npy            # Nissl模板矩阵 (uint16, ~2.3GB)
│   ├── structure_tree_safe_2017.csv        # 脑区结构字典 (1327条)
│   ├── brain_*.glb                         # 预烘焙脑模型 (10档精度, Draco压缩)
│   └── BlackCatSheriff.ico                 # 网站图标
├── requirements.txt        # Python 依赖清单（pip install -r requirements.txt）
└── README.md               # 人类阅读的项目文档
```

## 前端模块地图

### `cache.js` — 缓存基础设施
- **导出**: `SLICE_CACHE_LIMIT`, `VOXEL_CACHE_LIMIT`, `PROBE_AREAS_CACHE_LIMIT`
- **导出**: `setLruCache(map, key, value, limit)`, `getLruCache(map, key)`
- **导出**: `createCachedFetcher(config)` — 封装 AbortController + requestId 去重模式
- **依赖**: 无

### `coords.js` — 坐标系统
- **导出**: `BREGMA_CCF`, `CCF_SCALE_MM`, `STD_BL_DIST`
- **导出**: `getTransformMatrices(bl)` → `{ ccfToBregma, bregmaToCcf }` (4×4矩阵)
- **导出**: `getBregmaPlaneCoord(ap, ml, dv)`, `getSliceKey()`, `getVoxelKey()`, `getProbeAreasKey()`
- **导出**: `getBregmaVolumeBounds(bl)`, `axisPixel()`, `getSliceGeometry()`
- **依赖**: Three.js (Matrix4, Vector3)

### `three-scene.js` — 3D 场景
- **导出**: `scene`, `camera`, `renderer`, `controls`, `threeContainer`
- **导出**: `animate()`, `resizeThreeView()`
- **依赖**: Three.js, OrbitControls

### `brain-model.js` — 脑模型
- **导出**: `brainMesh`, `brainCenter`
- **导出**: `loadBrainModel(resolution)`, `applyBrainScale()`
- **依赖**: Three.js, GLTFLoader, DRACOLoader, three-scene.js, coords.js

### `probe-model.js` — 探针 3D 模型
- **导出**: `probeGroup`, `probeShaftCylinder`, `probeAreaGroup`
- **导出**: `updateProbePose(tipPoint, direction)`
- **依赖**: Three.js

### `slice-3d.js` — 3D 切片平面
- **导出**: `slice3dMesh`, `showSlice3D`
- **导出**: `updateSlice3dMesh(ap, ml, dv, bl)`, `refreshSlice3D(ap, ml, dv, bl)`
- **依赖**: Three.js, coords.js

### `slice-2d.js` — 2D 切片渲染
- **导出**: `currentSliceData`, `currentAnnotationData`, `showTemplate`, `showOverlay`
- **导出**: `invalidateBaseLayer()`, `useSliceData()`, `draw2DFromCurrentCoords()`
- **导出**: `drawSliceForPlane()`, `draw2DCanvas()`
- **依赖**: coords.js, cache.js

### `probe-areas.js` — 脑区条带
- **导出**: `probeAreaSegments`
- **导出**: `fetchProbeAreas(ap, ml, dv, pitch, rot, bl)`
- **导出**: `update3DProbeShaftColors()`, `drawProbeAreaStrip()`, `updateProbeAreaStripSize()`
- **依赖**: coords.js, cache.js, probe-model.js, brain-model.js (brainDict)

### `app.js` — 应用入口
- 导入所有模块，组装应用
- `autoLoadDictionary()` — PapaParse 加载 CSV
- `loadSliceData()` / `updateRegionInfo()` / `renderRegionInfo()` — 数据获取
- `updateKinematics()` — 主循环：坐标变换 → 探针位姿 → 切片请求 → 脑区查询
- `setMainView()` — 3D/2D 视图切换
- 事件绑定：滑块 input、复选框 change、按钮 click、window resize
- **依赖**: 所有上述模块

## 后端模块地图

### `core/coord.py` — 坐标变换核心
- BREGMA_CCF, SCALE_MM, ROTATION_DEG
- `bregma_to_ccf()`, `ccf_to_bregma()`
- `bregma_volume_bounds()`, `bregma_slice_grid()`
- `sample_volume_nearest()`, `get_bregma_aligned_slice()`

### `core/config.py` — 路径和运行配置
- `BASE_DIR`, `DATA_DIR`, `FRONTEND_DIR`
- `ANNOTATION_PATH`, `TEMPLATE_PATH`
- `HOST`, `PORT`

### `core/volumes.py` — 体数据加载
- `load_atlas_volumes()` — mmap 方式加载 template 和 annotation 体数据

### `core/probe_sampling.py` — 探针轨迹采样
- `PROBE_MAX_DEPTH_MM`, `PROBE_STEP_MM`
- `sample_probe_areas()` — 沿探针方向采样 annotation volume 并压缩为脑区分段

### `routes/static.py` — 静态资源路由
- `/` — 前端入口页面
- `/favicon.ico`
- `/models`, `/css`, `/js`

### `routes/slices.py` — 切片路由
- `GET /get_bregma_slice` — Bregma对齐灰度切片
- `GET /get_bregma_annotation_slice` — Bregma对齐标注切片
- `GET /get_slice` — 原始CCF灰度切片
- `GET /get_annotation_slice` — 原始CCF标注切片

### `routes/regions.py` — 脑区路由
- `GET /get_voxel` — 单点脑区查询
- `GET /get_probe_areas` — 探针轨迹脑区采样

### `main.py` — 入口
- FastAPI app 初始化、CORS、GZip
- 调用 `load_atlas_volumes()` 加载 mmap 数据
- 注册 static/slices/regions 子路由
- uvicorn 启动

## 数据流

```
用户拖动滑块
  → updateKinematics()
    ├─ applyBrainScale()                     # B-L个体差异缩放
    ├─ updateProbePose(tipPoint, direction)   # 探针3D位姿
    ├─ bregmaToCcf.transform(tipVoxel)        # Bregma→CCF反算
    ├─ [越界?] → 清空条带+隐藏切片+提示"脑外"
    ├─ fetchProbeAreas()  ───→ GET /get_probe_areas  → 后端101点采样
    │   └─ drawProbeAreaStrip() + update3DProbeShaftColors()
    ├─ loadSliceData()     ───→ GET /get_bregma_slice + /get_bregma_annotation_slice
    │   └─ draw2DCanvas() + refreshSlice3D()
    └─ updateRegionInfo()  ───→ GET /get_voxel
        └─ renderRegionInfo() → 更新脑区名称显示
```

## 坐标变换链

```
CCF体素空间 ←→ Bregma毫米空间

Bregma→CCF (后端采样):
  Bregma(mm) → 反向Z旋转(-5°) → 反缩放(÷scale) → 反平移(+Bregma原点) → CCF体素

CCF→Bregma (模型烘焙):
  CCF体素 → 平移(-Bregma原点) → 缩放(×scale) → Z旋转(+5°) → Bregma(mm)

关键参数: BREGMA_CCF=(520, 44, 570.5), STD_BL_DIST=4.1mm, θ=5°
```

## 关键参数速查

| 参数 | 位置 | 默认值 | 说明 |
|------|------|--------|------|
| 脑模型精度 | `app.js` loadBrainModel() | `'30um'` | 30μm最均衡 |
| B-L距离 | `coords.js` STD_BL_DIST | `4.1` | C57BL/6J标准 |
| Bregma CCF | `coords.js` BREGMA_CCF | `(520,44,570.5)` | 10μm分辨率 |
| 探针采样深度 | `core/probe_sampling.py` PROBE_MAX_DEPTH_MM | `1.0` mm | 沿探针方向 |
| 探针采样步长 | `core/probe_sampling.py` PROBE_STEP_MM | `0.01` mm | 每步一个采样点 |
| 切片缓存上限 | `cache.js` SLICE_CACHE_LIMIT | `8` | LRU淘汰 |
| 体素缓存上限 | `cache.js` VOXEL_CACHE_LIMIT | `600` | 覆盖轨迹 |
| 探针条带缓存 | `cache.js` PROBE_AREAS_CACHE_LIMIT | `10` | LRU淘汰 |
| 探针轴长 | `probe-model.js` shaftLength | `2.0` mm | 蓝色圆柱 |
| 脑模型透明度 | `brain-model.js` opacity | `0.25` | 0~1 |

## 调试技巧

```bash
# 端口被占用时手动释放
netstat -ano | findstr :8000
taskkill /PID <PID> /F

# 查看 npy 文件是否 Python 3 格式 (无 UserWarning)
python -c "import numpy as np; np.load('Data/template_volume_10um.npy', mmap_mode='r'); print('OK')"

# 前端调试：浏览器 DevTools → Network 面板
# 验证缓存命中：同一位置拖动两次，第二次应无网络请求
# 验证 AbortController：快速拖动时 Network 面板应看到 cancelled 请求
```

## 注释规范

> ⚠️ **强制要求**：以下规范适用于本项目所有代码文件（Python / JavaScript / HTML / CSS）。
> 每次改代码时必须遵守，AI 助手不得以"改动太小"为由跳过。

### 语言

**后端 Python 文件**：全部使用**简体中文**写注释。

**前端 JavaScript / HTML / CSS 文件**：使用**简体中文**写注释。

> 唯一的例外：`README.md` 保留中英双语。

### 文件级注释

每个 `.py` / `.js` 文件必须以注释块开头，包含：

```python
# =============================================================================
# 模块名 — 一句话定位
#
# 本模块包含 / 提供的功能概述（3~5 行）。
#
# 关键参数 / 导出:
#   参数名 = 值   含义
# =============================================================================
```

### 函数注释

**所有公开函数**（非 `_` 前缀）必须有完整 docstring，格式：

```python
def func_name(arg1, arg2):
    """
    一句话概括函数的作用。

    补充说明（算法思路 / 注意事项 / 边界条件），必要时列出步骤。

    参数:
        arg1: 类型，含义，取值范围
        arg2: 类型，含义

    返回:
        类型，含义；嵌套结构给出 JSON 示例

    异常:
        SomeError: 触发条件
    """
```

**私有函数**（`_` 前缀）：至少一行 docstring 说明作用。

### 行内注释

- 解释 **为什么**（Why），不解释做什么（What）——代码本身已说明 What
- 数学公式必须注明物理含义（如 `# 绕 Z 轴反向旋转 -5°`，而非 `# 计算旋转`）
- 非直觉的数值必须有来源说明（如 `# C57BL/6J 标准 B-L 距离`）
- 注释用 `# ` 开头，与代码同级缩进

### 逻辑分区

模块内用统一的分隔线划分逻辑区块：

```python
# ═══════════════════════════════════════════════════════════════════════════
# 区块名称
# ═══════════════════════════════════════════════════════════════════════════
```

区块划分原则：

- 按职责分（常量 → 工具函数 → 核心逻辑 → 入口），不按行数分
- 同一区块内不放无关内容
- 区块数量：`core/coord.py` 级别约 4~5 个区块，`routes/` 级别约 2~3 个

### 检查清单

改代码时逐条确认：

| # | 检查项 |
| --- | --- |
| 1 | 文件头注释块存在且包含模块定位 + 关键参数 |
| 2 | 所有公开函数有完整的 参数 / 返回 / 异常 docstring |
| 3 | 私有函数至少一行 docstring |
| 4 | 行内注释说明 Why，数学/数值有物理含义 |
| 5 | 逻辑分区用 `═══` 分隔且有中文标题 |
| 6 | 全文注释语言统一为简体中文 |
| 7 | 无死代码注释（被注释掉的旧代码段），无废话注释（如 `i += 1  # i 加 1`） |
