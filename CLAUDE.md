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
| 后端 | FastAPI + uvicorn + numpy (全量 RAM 加载) |
| 数据 | Allen CCF v3 (1320×800×1140 voxels, 10μm) |

## 启动命令

```bash
# 后端 (Python 3.9+)
cd d:/MyRobot/SAMCS_Web/SAMCS_Web2
python Backend/main.py
# 启动时会将两份 .npy 体数据（合计 ~4.5 GB）全量加载到 RAM，约耗时 1.7 秒
# → http://127.0.0.1:8000

# 重新生成脑模型 (可选，仍使用 mmap 模式)
python Backend/make_3d_model.py
```

## 项目结构

```
SAMCS_Web2/
├── Backend/
│   ├── main.py              # FastAPI 入口：App初始化、中间件、路由注册、启动
│   ├── make_3d_model.py     # 脑模型 GLB 离线生成器 (Marching Cubes + Draco)
│   ├── core/
│   │   ├── __init__.py      # 包导出：统一对外接口
│   │   ├── config.py        # 路径（支持 SSD/HDD 双源）、HOST/PORT 配置
│   │   ├── volumes.py       # Allen CCF .npy 体数据加载（全量 RAM 为主，mmap 可回退）
│   │   ├── coord.py         # 坐标变换 + 切片网格 + 采样 + 共享校验
│   │   └── probe_sampling.py # 探针轨迹脑区采样算法
│   └── routes/
│       ├── __init__.py      # 包导出：函数式注册模式
│       ├── static.py        # 前端、favicon、模型、CSS、JS 静态资源
│       ├── slices.py        # 切片路由：Bregma对齐 + 探针轴向 + 原始CCF (6个端点)
│       └── regions.py       # 脑区路由：单点查询 + 探针轨迹采样
├── Frontend/
│   ├── index.html           # 主页面 (3D/2D 单视图切换)
│   ├── css/
│   │   ├── styles.css       # CSS 入口：@import 聚合 (7个子模块)
│   │   ├── tokens.css       # 设计令牌：颜色、圆角、过渡变量
│   │   ├── base.css         # html/body 重置与排版基准
│   │   ├── layout.css       # 页面大布局容器
│   │   ├── controls.css     # 表单控件 + .btn-segmented 按钮基类
│   │   ├── views-2d.css     # 2D 切片视图 (Canvas + 切面按钮 + 叠加层)
│   │   ├── views-3d.css     # 3D 脑模型视图 (渲染容器 + 定位控件 + 脑区信息)
│   │   └── probe-strip.css  # 探针脑区条带面板
│   └── js/
│       ├── app.js           # 入口 orchestrator：导入/字典/运动学循环/事件
│       ├── data-fetch.js    # 数据获取层：切片+体素查询 (LRU+Abort去重)
│       ├── cache.js         # LRU缓存 + createCachedFetcher 通用获取器
│       ├── coords.js        # Bregma↔CCF坐标变换、体积边界、cache key
│       ├── three-scene.js   # Three.js 场景/相机/渲染器/光照/动画循环
│       ├── brain-model.js   # 脑模型 GLB 加载/材质/精度切换/B-L缩放
│       ├── probe-model.js   # 探针3D模型 (杆+分段容器+引导线)
│       ├── slice-3d.js      # 3D正交切片平面 (离屏Canvas→纹理)
│       ├── slice-2d.js      # 2D切片渲染管线 (灰度+彩色+轮廓+十字线)
│       ├── slice-boundary.js # 八邻域边界检测 + 轮廓膨胀 (纯算法)
│       ├── probe-areas.js   # 探针脑区条带数据获取 (基于CachedFetcher)
│       └── probe-area-strip.js # 探针条带 Canvas 2D 绘制
├── Data/
│   ├── annotation_volume_10um_by_index.npy  # 脑区标签矩阵 (int16, ~2.3GB) — HDD 原始副本
│   ├── template_volume_10um.npy            # Nissl模板矩阵 (uint16, ~2.3GB) — HDD 原始副本
│   ├── structure_tree_safe_2017.csv        # 脑区结构字典 (1327条)
│   ├── brain_*.glb                         # 预烘焙脑模型 (10档精度, Draco压缩)
│   └── BlackCatSheriff.ico                 # 网站图标
├── C:/SAMCS_Data/                          # SSD 工作副本（config.py 当前指向这里）
│   ├── annotation_volume_10um_by_index.npy  # 同上 — NVMe SSD，读取更快
│   └── template_volume_10um.npy            # 同上 — NVMe SSD
├── requirements.txt        # Python 依赖清单（pip install -r requirements.txt）
├── README.md               # 人类阅读的项目文档（新手友好）
└── CLAUDE.md               # AI 助手的项目说明书（你正在看的）
```

## 前端模块地图

### `cache.js` — 缓存基础设施
- **导出**: `SLICE_CACHE_LIMIT`, `VOXEL_CACHE_LIMIT`, `PROBE_AREAS_CACHE_LIMIT`
- **导出**: `setLruCache(map, key, value, limit)`, `getLruCache(map, key)`
- **导出**: `createCachedFetcher(config)` — 封装 AbortController + requestId 去重模式
- **依赖**: 无（纯 JS）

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
- **导出**: `loadBrainModel(resolution, onLoaded)`, `applyBrainScale(bl)`
- **依赖**: Three.js, GLTFLoader, DRACOLoader, three-scene.js, coords.js

### `probe-model.js` — 探针 3D 模型
- **导出**: `probeGroup`, `probeShaftCylinder`, `probeAreaGroup`
- **导出**: `updateProbePose(tipPoint, direction)`
- **依赖**: Three.js, three-scene.js

### `slice-3d.js` — 3D 切片平面
- **导出**: `slice3dMesh`, `showSlice3D`
- **导出**: `setShowSlice3D()`, `updateSlice3dMesh()`, `refreshSlice3D()`
- **依赖**: Three.js, coords.js

### `slice-2d.js` — 2D 切片渲染
- **导出**: `currentSliceData`, `currentAnnotationData`, `showTemplate`, `showOverlay`
- **导出**: `currentBaseImageData`, `currentBaseImageKey`
- **导出**: `setShowTemplate()`, `setShowOverlay()`, `invalidateBaseLayer()`
- **导出**: `useSliceData()`, `draw2DFromCurrentCoords()`, `drawSliceForPlane()`, `draw2DCanvas()`
- **依赖**: coords.js, cache.js, slice-boundary.js

### `slice-boundary.js` — 脑区边界检测
- **导出**: `buildBoundaryMask8()` — 八邻域扫描检测标注边界
- **导出**: `drawDilatedBoundary()` — 轮廓膨胀 + alpha 混合
- **依赖**: 无（纯 TypedArray 计算，零 DOM）

### `probe-areas.js` — 脑区条带数据
- **导出**: `probeAreaSegments`
- **导出**: `fetchProbeAreas(ap, ml, dv, pitch, rot, bl, brainDict)`
- **导出**: `update3DProbeShaftColors()`, `drawProbeAreaStrip()`, `updateProbeAreaStripSize()`
- **导出**: `abortProbeAreasRequest()`, `clearProbeAreas()`
- **依赖**: coords.js, cache.js (createCachedFetcher), probe-model.js, probe-area-strip.js

### `probe-area-strip.js` — 探针条带 Canvas 渲染
- **导出**: `drawProbeAreaStripView(brainDict, probeAreaSegments)`
- **导出**: `updateProbeAreaStripSizeView(brainDict, probeAreaSegments)`
- **依赖**: DOM (probeAreaStrip canvas)

### `data-fetch.js` — 数据获取层
- **导出**: `loadSliceData(ap, ml, dv, bl, currentPlane)` → Promise<bool>
- **导出**: `updateRegionInfo(vAP, vDV, vML, brainDict)`
- **导出**: `abortActiveRequests()`
- **导出**: `currentSliceKey`, `resetSliceCoord()`
- **依赖**: cache.js, coords.js, slice-2d.js

### `app.js` — 应用入口 (orchestrator)
- 导入所有模块，组装应用
- `autoLoadDictionary()` — PapaParse 加载 CSV
- `updateKinematics()` — 主循环：坐标变换 → 探针位姿 → 数据请求 → 渲染
- `setMainView()` — 3D/2D 视图切换
- 事件绑定：滑块 input、复选框 change、按钮 click、window resize
- **依赖**: 所有上述模块（数据获取委托给 data-fetch.js）

## 后端模块地图

### `core/coord.py` — 坐标变换核心
- `BREGMA_CCF`, `SCALE_MM`, `ROTATION_DEG`, `STD_BL_DIST`
- `AP_SIZE`, `DV_SIZE`, `ML_SIZE`, `VALID_PLANES`
- `bregma_to_ccf()`, `ccf_to_bregma()`
- `bregma_volume_bounds()`, `bregma_slice_grid()`
- `sample_volume_nearest()`, `get_bregma_aligned_slice()`
- `validate_voxel_coords()` — 体素坐标校验，routes 层共享使用

### `core/config.py` — 路径和运行配置
- `BASE_DIR`, `DATA_DIR`, `FRONTEND_DIR`, `BACKEND_DIR`
- `SSD_DATA_DIR` — NVMe SSD 数据目录 (`C:/SAMCS_Data`)
- `ANNOTATION_PATH`, `TEMPLATE_PATH` — 当前指向 SSD；旧 HDD 路径注释保留
- `HOST`, `PORT`

### `core/volumes.py` — 体数据加载
- `load_atlas_volumes()` — 全量加载 template 和 annotation 到 RAM（~4.5 GB）
- 旧 mmap 模式代码注释保留，修改两行即可回退

### `core/probe_sampling.py` — 探针轨迹采样
- `PROBE_MAX_DEPTH_MM` (1.0 mm), `PROBE_STEP_MM` (0.01 mm)
- `sample_probe_areas()` — 沿探针方向采样 annotation volume 并压缩为脑区分段

### `routes/static.py` — 静态资源路由
- `/` — 前端入口页面
- `/favicon.ico`
- `/models`, `/css`, `/js`

### `routes/slices.py` — 切片路由
- `GET /get_bregma_slice` — Bregma对齐灰度切片
- `GET /get_bregma_annotation_slice` — Bregma对齐标注切片
- `GET /get_probe_slice` — 探针轴向灰度切片
- `GET /get_probe_annotation_slice` — 探针轴向标注切片
- `GET /get_slice` — 原始CCF灰度切片
- `GET /get_annotation_slice` — 原始CCF标注切片

### `routes/regions.py` — 脑区路由
- `GET /get_voxel` — 单点脑区查询
- `GET /get_probe_areas` — 探针轨迹脑区采样

### `main.py` — 入口
- FastAPI app 初始化、CORS、GZip
- 调用 `load_atlas_volumes()` 全量加载体数据到 RAM（~4.5 GB，启动耗时约 1.7 秒）
- 注册 static/slices/regions 子路由
- uvicorn 启动

## 数据流

```
用户拖动滑块
  → updateKinematics()                          [app.js]
    ├─ applyBrainScale(bl)                      [brain-model.js]
    ├─ updateProbePose(tipPoint, direction)     [probe-model.js]
    ├─ bregmaToCcf.transform(tipVoxel)          [coords.js]
    ├─ [越界?] → abortActiveRequests() + 提示   [data-fetch.js]
    ├─ fetchProbeAreas() ──→ GET /get_probe_areas  [probe-areas.js → 后端]
    │   └─ drawProbeAreaStrip()                 [probe-area-strip.js]
    ├─ loadSliceData() ──→ GET /get_bregma_slice*2  [data-fetch.js → 后端]
    │   └─ draw2DCanvas() + refreshSlice3D()    [slice-2d.js, slice-3d.js]
    └─ updateRegionInfo() ──→ GET /get_voxel    [data-fetch.js → 后端]
        └─ renderRegionInfo()                   [data-fetch.js]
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
| 脑模型精度 | `app.js` loadBrainModel() | `'10um'` | 启动加载10μm最高精度 |
| B-L距离 | `coords.js` STD_BL_DIST | `4.1` | C57BL/6J标准 |
| Bregma CCF | `coords.js` BREGMA_CCF | `(520,44,570.5)` | 10μm分辨率 |
| 探针采样深度 | `core/probe_sampling.py` PROBE_MAX_DEPTH_MM | `2.0` mm | 沿探针方向（前端默认 Depth=2.0） |
| 探针采样步长 | `core/probe_sampling.py` PROBE_STEP_MM | `0.01` mm | 每步一个采样点 |
| 切片缓存上限 | `cache.js` SLICE_CACHE_LIMIT | `100` | LRU淘汰 |
| 体素缓存上限 | `cache.js` VOXEL_CACHE_LIMIT | `600` | 覆盖拖拽轨迹 |
| 探针条带缓存 | `cache.js` PROBE_AREAS_CACHE_LIMIT | `10` | LRU淘汰 |
| 探针轴长 | `probe-model.js` shaftLength | `2.0` mm | 蓝色圆柱 |
| 脑模型透明度 | `brain-model.js` opacity | `0.25` | 0~1 |

## 调试技巧

```bash
# 端口被占用时手动释放
netstat -ano | findstr :8000
taskkill /PID <PID> /F

# 验证体数据加载是否正常（全量 RAM 模式，启动约 1.7 秒）
python -c "import sys; sys.path.insert(0,'Backend'); from core.volumes import load_atlas_volumes; t,a = load_atlas_volumes(); print(f'OK: {t.shape}, {t.nbytes/1e9:.1f} GB')"

# 体数据加载模式切换：编辑 Backend/core/volumes.py
#   全量 RAM：np.load(path)              ← 当前使用
#   mmap 映射：np.load(path, mmap_mode='r') ← 注释保留，取消注释即可回退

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
