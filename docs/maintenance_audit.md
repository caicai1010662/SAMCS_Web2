# SAMCS Web 项目维护审计报告

> 审计日期：2026-06-20
> 审计范围：全项目源码、配置、文档
> 审计阶段：阶段一（只读，无功能代码修改）

## 1. 项目现状概览

### 1.1 基本健康指标

| 指标 | 状态 | 备注 |
|------|------|------|
| Python 语法检查 (9 文件) | ✅ 全部通过 | `py_compile` 无错误 |
| JavaScript 语法检查 (14 文件) | ✅ 全部通过 | `node --check` 无错误 |
| Git diff --check | ✅ 通过 | 无空白字符错误 |
| 疑似乱码扫描 | ✅ 安全 | 仅在 CLAUDE.md / CLAUDE_MAINTENANCE_PLAN.md 的"示例扫描命令"中命中自身 |
| UTF-8 编码 | ✅ 正常 | 所有源码中文注释可读 |
| Git 状态 | ✅ 干净 | 工作区无未提交改动 |
| 最近提交 | `b3ba969 更新文档` | 距最近提交 1 天内 |

### 1.2 项目规模

| 层级 | 文件数 | 总行数（估） | 说明 |
|------|--------|-------------|------|
| 后端 Python | 8 个源文件 | ~1000 行 | main.py + core/* + routes/* + __init__.py |
| 前端 JavaScript | 14 个源文件 | ~2500 行 | app.js 约 520 行，其余模块 50~350 行 |
| 前端 CSS | 8 个源文件 | ~500 行 | tokens → base → layout → controls → views |
| HTML | 1 个文件 | ~135 行 | index.html |
| 文档 | 3 个文件 | ~600 行 | README.md + CLAUDE.md + CLAUDE_MAINTENANCE_PLAN.md |
| 数据文件 | ~20 个 | ~4.8 GB | .npy × 2 + .glb × 10 + .csv + .pdf + .ico |

## 2. 模块架构

### 2.1 后端模块图

```text
Backend/main.py  (FastAPI 应用入口)
  |
  +-- core/__init__.py  (统一导出：配置 + 坐标 + 采样 + 体数据)
  |     |
  |     +-- core/config.py       路径推导 (BASE_DIR/DATA_DIR/...)、HOST、PORT
  |     |
  |     +-- core/volumes.py      体数据加载 (np.load 全量 RAM ≈ 4.6 GB)
  |     |
  |     +-- core/coord.py        Bregma↔CCF 坐标变换、切片网格生成、最近邻采样
  |     |                           核心函数: bregma_to_ccf(), ccf_to_bregma(),
  |     |                           bregma_slice_grid(), probe_aligned_slice_grid(),
  |     |                           sample_volume_nearest()
  |     |
  |     +-- core/probe_sampling.py  探针脑区采样、ContactPoint 搜索
  |                                   核心函数: sample_probe_areas(),
  |                                   find_surface_contact()
  |
  +-- routes/__init__.py  (统一导出：三个注册函数)
        |
        +-- routes/static.py    静态资源 + 页面入口 (无数据依赖，最先注册)
        |
        +-- routes/slices.py    8 个切片端点 (闭包注入 template + annotation)
        |                           /get_bregma_slice, /get_bregma_annotation_slice,
        |                           /get_probe_slice, /get_probe_annotation_slice,
        |                           /get_slice, /get_annotation_slice
        |
        +-- routes/regions.py   3 个脑区端点 (闭包注入 annotation)
                                   /get_voxel, /get_probe_areas,
                                   /get_surface_contact
```

### 2.2 前端模块依赖图

```text
Frontend/index.html  →  app.js (ES Module 入口)

app.js  ← orchestrator (事件绑定 + 运动学主循环)
  |
  +-- three-scene.js       Three.js 场景/相机/渲染器/OrbitControls/光照/动画循环
  +-- brain-model.js       GLB 脑模型加载 (Draco)、B-L 缩放
  +-- probe-model.js       探针 3D 模型 (蓝色杆 + 红色引导虚线)
  +-- slice-3d.js          3D 切片平面 (离屏 Canvas → Texture → Plane Mesh)
  +-- slice-2d.js          2D Canvas 渲染 (灰度 + 脑区着色 + 边界 + 标签)
  |     +-- slice-boundary.js   八邻域边界检测 + 膨胀轮廓 + 透明度蒙版
  |     +-- slice-labels.js     连通组件脑区标签放置 (碰撞避免)
  +-- coords.js            Bregma↔CCF 坐标变换 (Three.js Matrix4)、切片几何
  +-- data-fetch.js        切片 + 体素查询 (LRU + AbortController)
  |     +-- cache.js            LRU 缓存读写 + createCachedFetcher 通用模式
  +-- collision-detect.js  ContactPoint 前端 (请求 + 3D 标记 + 红虚线)
  +-- probe-areas.js       探针脑区条带数据获取 (createCachedFetcher)
        +-- probe-area-strip.js  2D 条带 Canvas 渲染
```

### 2.3 模块职责评估

| 模块 | 职责数 | 评价 |
|------|--------|------|
| `app.js` | 9 (UI绑定、状态、运动学、视图切换、字典加载、事件、启动) | **偏重** — 约 520 行，是目前最大的单文件 |
| `coords.js` | 3 (变换矩阵、边界、切片几何) | **合理** — 纯计算，无副作用 |
| `data-fetch.js` | 2 (切片获取、体素查询) | **合理** — 数据层封装清晰 |
| `slice-2d.js` | 2 (渲染管线、调度) | **合理** — 专注 Canvas 绘制 |
| `collision-detect.js` | 2 (数据获取、3D 标记) | **合理** — 独立模块 |
| `cache.js` | 2 (LRU 读写、通用 Fetcher) | **合理** — 基础设施 |
| `slice-boundary.js` | 3 (边界检测、膨胀、蒙版) | **合理** — 纯函数，零 DOM 依赖 |
| `slice-labels.js` | 2 (标签计算、绘制) | **合理** — 独立渲染子模块 |
| `probe-areas.js` | 3 (获取、3D着色、条带调度) | **合理** |
| `probe-area-strip.js` | 2 (绘制、resize) | **合理** |
| `brain-model.js` | 2 (加载、缩放) | **合理** |
| `probe-model.js` | 1 (位姿更新) | **合理** |
| `slice-3d.js` | 2 (平面位置、纹理刷新) | **合理** |
| `three-scene.js` | 3 (场景、光照、动画) | **合理** |

## 3. 坐标系统梳理

### 3.1 三个坐标空间

| 空间 | 轴定义 | 用途 | 精度 |
|------|--------|------|------|
| **Bregma 毫米** | AP (前+后-)、DV (腹+背-)、ML (右+左-) | 用户交互、UI 显示 | 0.001 mm |
| **CCF 体素** | AP [0,1319]、DV [0,799]、ML [0,1139] | 脑图谱数据索引 | 10 μm 分辨率 |
| **Three.js 世界** | X=AP, Y=-DV, Z=ML | 3D 渲染 | 浮点 |

### 3.2 变换链（前后端一致）

```text
CCF 体素 → 平移(-Bregma原点) → 各向异性缩放 → Z轴旋转(+5°) → Bregma mm

BREGMA_CCF  = (520.0, 44.0, 570.5)
SCALE_MM    = (-1.031/100, 0.885/100, 0.952/100)  × (BL/4.1)
ROTATION_DEG = 5
```

### 3.3 关键坐标约定验证

| 约定 | 后端 (coord.py) | 前端 (coords.js) | 一致性 |
|------|-----------------|-------------------|--------|
| BREGMA_CCF | `(520.0, 44.0, 570.5)` | `(520, 44, 570.5)` | ✅ |
| SCALE_MM | `(-1.031/100, 0.885/100, 0.952/100)` | `(-1.031/100, 0.885/100, 0.952/100)` | ✅ |
| ROTATION_DEG | `5` | `5` (degToRad) | ✅ |
| STD_BL_DIST | `4.1` | `4.1` | ✅ |
| 变换顺序 | 平移→缩放→旋转 | matRotate×matScale×matTranslate | ✅ |
| BL 缩放公式 | `scale = SCALE_MM × (bl / STD_BL_DIST)` | `scaleFactor = bl / STD_BL_DIST` | ✅ |

### 3.4 三轴顺序差异（需关注）

- **后端 `SCALE_MM`**: `[AP, DV, ML]` = `[0], [1], [2]`
- **前端 `CCF_SCALE_MM`**: `new THREE.Vector3(-1.031/100, 0.885/100, 0.952/100)` 即 `(x, y, z)`
- 二者在 AP/DV/ML → xyz 映射上一致（后端 `ip_ap→[0]`, `ip_dv→[1]`, `ip_ml→[2]`；前端 Three.js `x=AP, y=DV, z=ML`）

## 4. 路由与 API 清单

### 4.1 静态资源路由（无数据依赖，启动即注册）

| 路径 | 方法 | 说明 |
|------|------|------|
| `GET /` | 显式 | 返回 `Frontend/index.html` |
| `GET /favicon.ico` | 显式 | 黑猫警长图标 |
| `/models/*` | StaticFiles | `Data/` 目录 (GLB, CSV, PDF) |
| `/css/*` | StaticFiles | `Frontend/css/` 目录 |
| `/js/*` | StaticFiles | `Frontend/js/` 目录 |

### 4.2 业务路由（体数据加载后注册）

| 端点 | 方法 | 参数 | 返回 | 核心函数 |
|------|------|------|------|----------|
| `/get_bregma_slice` | GET | plane, ap, ml, dv, bl | uint16 binary | `get_bregma_aligned_slice(template)` |
| `/get_bregma_annotation_slice` | GET | 同上 | int16 binary | `get_bregma_aligned_slice(annotation)` |
| `/get_probe_slice` | GET | ap, ml, dv, pitch, rot, bl | uint16 binary | `get_probe_aligned_slice(template)` |
| `/get_probe_annotation_slice` | GET | 同上 | int16 binary | `get_probe_aligned_slice(annotation)` |
| `/get_slice` | GET | plane, ap, ml, dv (int) | uint16 binary | 直接 ndarray 切片 (无坐标变换) |
| `/get_annotation_slice` | GET | 同上 | int16 binary | 同上 |
| `/get_voxel` | GET | x, y, z (int) | JSON `{region_id}` | `annotation_volume[x,y,z]` |
| `/get_probe_areas` | GET | ap, ml, dv, pitch, rot, bl, depth | JSON `{segments, insertion_depth}` | `sample_probe_areas()` |
| `/get_surface_contact` | GET | ap, ml, dv, pitch, rot, bl, depth | JSON `{has_contact, bregma, ccf, distance}` | `find_surface_contact()` |

### 4.3 路由设计评估

| 方面 | 评价 |
|------|------|
| 闭包注入模式 | ✅ 优秀 — 避免模块级全局变量，便于测试 |
| 参数校验 | ✅ 分离为 `_validate_*` 函数，在路由层执行 |
| 职责分离 | ✅ 路由层只做参数读/校验/调用/返回，核心逻辑在 `core/` |
| 重复代码 | ⚠️ `slices.py:102-201` 中 6 个路由函数的模板相似度较高，可抽取 |
| B-L 范围校验 | ✅ 后端 (3.0~5.5) 与前端滑块范围 (3.0~5.0) 略有差异但不冲突 |

## 5. 核心用户流程

### 5.1 完整启动流程

```text
1. python Backend/main.py
2. _ensure_port_free(HOST, PORT)  → 释放 8000 端口旧进程
3. _bootstrap()
   a. load_atlas_volumes()        → 全量加载 4.6 GB 体数据到 RAM
   b. register_slice_routes()     → 挂载切片端点
   c. register_region_routes()    → 挂载脑区端点
4. uvicorn.run(app)               → 启动 HTTP 服务
5. 浏览器访问 http://127.0.0.1:8000
6. app.js 加载
   a. autoLoadDictionary()        → PapaParse 异步加载 CSV
   b. loadBrainModel('10um')      → Draco 解压加载 GLB
   c. setContactPointChangeCallback()
   d. animate()                   → 启动渲染循环
```

### 5.2 探针交互主循环 (updateKinematics)

```text
滑块事件 → updateKinematics()
  Step 1:  读取 7 个滑块值 (BL, AP, ML, DV, Pitch, Rot, Depth)
  Step 2:  applyBrainScale(bl)         — B-L 缩放脑模型
  Step 3:  计算进针方向 (THREE.Vector3)
  Step 4:  TargetPoint = EntryPoint + direction × Depth
  Step 5:  updateProbePose()           — 移动 3D 探针
  Step 6:  Bregma → CCF 反算           — 体素坐标
  Step 6.5: updateCollisionDetection() — ContactPoint 异步请求
  Step 7:  fetchProbeAreas()           — 脑区条带异步请求
  Step 8:  loadSliceData()             — 切片数据异步请求 (await)
  Step 9:  refreshSlice3D()            — 3D 切片纹理
  Step 10: drawSliceForPlane()         — 2D Canvas 渲染
  Step 11: updateRegionInfo()          — 体素脑区查询
```

### 5.3 数据流时序

```text
滑块拖动 (高频)
  ├─ updateKinematics() 立即启动
  │   ├─ abortActiveRequests()    ← 取消旧切片请求
  │   ├─ abortProbeAreasRequest() ← 取消旧脑区请求
  │   ├─ [非阻塞] fetchProbeAreas → /get_probe_areas → segments
  │   ├─ [非阻塞] updateCollisionDetection → /get_surface_contact → contactPoint
  │   ├─ [await]   loadSliceData → /get_bregma_slice + /get_bregma_annotation_slice
  │   └─ [非阻塞] updateRegionInfo → /get_voxel
  └─ 渲染 (requestAnimationFrame 去抖)
```

## 6. 前端缓存与异步策略评估

### 6.1 缓存容量

| 缓存 | 容量 | 评估 |
|------|------|------|
| `sliceCache` | 100 | ✅ 充足，覆盖完整拖拽轨迹 |
| `voxelCache` | 600 | ✅ 充足 |
| `contactCache` | 50 | ✅ 合理，与滑块分辨率匹配 |
| `probeAreasFetcher` | 10 | ✅ 合理 |
| `slice-labels` (WeakMap) | 自动回收 | ✅ 跟随 annotation 数据生命周期 |

### 6.2 竞态保护

| 模块 | 策略 | 评价 |
|------|------|------|
| `data-fetch.js` | AbortController + requestId 递增 | ✅ 有效 |
| `collision-detect.js` | AbortController + cacheKey 版本比较 | ✅ 有效 |
| `probe-areas.js` | createCachedFetcher 封装 (AbortController + requestId) | ✅ 有效 |
| `slice-2d.js` | requestAnimationFrame 去抖 | ✅ 有效 |

### 6.3 createCachedFetcher 采用情况

| 使用者 | 采用 | 备注 |
|--------|------|------|
| `probe-areas.js` | ✅ 已采用 | 通过 `createCachedFetcher()` |
| `data-fetch.js` | ❌ 未采用 | 有注释说明原因：需要双 URL 并行 + 字节长度校验 |
| `collision-detect.js` | ❌ 未采用 | 自己实现了类似的缓存+去重逻辑，与 createCachedFetcher 语义略有不同 |

## 7. ContactPoint 功能合规检查

按照 CLAUDE.md 的 ContactPoint 约定逐条验证：

| 约定 | 代码验证 | 状态 |
|------|----------|------|
| ContactPoint 标记使用红色 | `collision-detect.js:40-48` — `color: 0xff2d2d`, `emissive: 0xff2d2d` | ✅ |
| 红色虚线连接 ContactPoint 与探针末端 | `collision-detect.js:55-72` — LineDashedMaterial, color `0xff2d2d` | ✅ |
| 右上角脑区信息面板只显示 Bregma AP/ML/DV | `app.js:142-155` — `updateContactPointDisplay()` 只格式化 bregma 坐标 | ✅ |
| 右侧控制面板不显示 ContactPoint | `index.html:62-98` — `stereotaxicCtrls` 只含 EntryPoint/Depth/TargetPoint | ✅ |
| 右上角脑区信息面板不显示 CCF 坐标 | `app.js:143-144` — 只显示 Bregma 坐标 | ✅ |
| 2D 电极切片 ContactPoint→TargetPoint 红虚线 | `slice-2d.js:213-225` — `contactTargetOverlay` 使用 `setLineDash([8,5])` | ✅ |
| 3D 视觉位置与探针轴线同步 | `collision-detect.js:275-295` — 通过轴线投影重算世界坐标 | ✅ |
| 后端异步响应过期丢弃 | `collision-detect.js:250` — `cacheKey !== _latestCacheKey` 比较 | ✅ |
| 碰撞检测失败隔离 | `app.js:246-251` — `try/catch` 包围 `updateCollisionDetection` | ✅ |

## 8. 技术债清单

### 8.1 结构性问题

| ID | 问题 | 位置 | 严重程度 | 建议 |
|----|------|------|----------|------|
| T1 | `app.js` 承担过多职责 (520 行) | `Frontend/js/app.js` | 中 | 按 CLAUDE_MAINTENANCE_PLAN.md 阶段三拆分 |
| T2 | `data-fetch.js` 未使用 `createCachedFetcher` | `data-fetch.js` | 低 | 可接受 — 有文档说明原因（双 URL + 字节校验） |
| T3 | `collision-detect.js` 有与 `createCachedFetcher` 类似但独立的去重逻辑 | `collision-detect.js:196-243` | 低 | 可选统一，但非必须 — 语义略有不同 |
| T4 | `slices.py` 中 6 个路由函数模板重复 | `routes/slices.py:102-201` | 低 | 可抽取公共模式，但当前结构清晰 |

### 8.2 注释与文档

| ID | 问题 | 位置 | 严重程度 | 建议 |
|----|------|------|----------|------|
| T5 | `slice-labels.js` 全是英文注释 | `slice-labels.js` (307行) | 中 | 应改为简体中文注释 |
| T6 | `probe-area-strip.js` 头部注释过于简略 | `probe-area-strip.js:1-7` | 低 | 缺少模块职责、输入输出说明 |
| T7 | `slice-boundary.js` 中文注释较完备 | — | — | 可作为注释规范参考 |
| T8 | 坐标体系无独立文档 | — | 高 | 将在阶段五补充 `docs/coordinate_system.md` |
| T9 | API 文档无独立说明 | — | 中 | 将在阶段五补充 `docs/api.md` |

### 8.3 代码质量

| ID | 问题 | 位置 | 严重程度 | 建议 |
|----|------|------|----------|------|
| T10 | `app.js:293-322` `getCurrentSliceRenderOptions` 和 `triggerDraw2D` 嵌套回调较深 | `app.js` | 低 | 拆分后可简化 |
| T11 | `data-fetch.js:96-99` `setState(prop, val)` 通过字符串属性名传递状态 | `data-fetch.js` | 低 | 可改用明确 setter 接口 |
| T12 | 未覆盖的 B-L 边界：前端滑块 `min=3.0 max=5.0`，后端校验 `[3.0, 5.5]` | 前后端 | 低 | 差异合理（后端略有容忍），但应文档化 |
| T13 | `probe_sampling.py:19` `PROBE_MAX_DEPTH_MM = 2.0` 与注释中的 `1.0` 不一致 | `probe_sampling.py:7-9,19` | 低 | 注释未更新，实际值为 2.0 |

### 8.4 错误处理

| ID | 问题 | 位置 | 严重程度 | 建议 |
|----|------|------|----------|------|
| T14 | 后端 API 缺少统一错误响应格式 | `routes/` | 中 | 目前通过 HTTPException 直接抛 400，JSON 体结构一致但未显式规范 |
| T15 | 前端无全局错误处理器 | — | 低 | 各模块独立 console.error，无统一上报 |
| T16 | ContactPoint 搜索深度固定 20mm（硬编码在 URL） | `collision-detect.js:194` | 低 | 可提取为常量 |

### 8.5 性能与内存

| ID | 问题 | 位置 | 严重程度 | 建议 |
|----|------|------|----------|------|
| T17 | 3D 切片离屏 Canvas 固定 1320×1320，非 probe 切面时浪费内存 | `slice-3d.js:22-23` | 低 | 可动态调整 |
| T18 | `slice-labels.js` 使用 `Int32Array(total)` 做栈和像素缓冲区，最大约 5.3M 元素 | `slice-labels.js:248-250` | 低 | 对于最大的 1320×800 切片约 1M 像素，内存可控 |
| T19 | `buildAlphaMask` 的 `dilateRadius=6` 硬编码在 `slice-2d.js:118` | `slice-2d.js:118` | 低 | 可提取为可调参数 |

## 9. 风险点

### 9.1 高风险

| ID | 风险 | 触发条件 | 影响 | 缓解 |
|----|------|----------|------|------|
| R1 | 体数据文件损坏或路径变更 | `C:/SAMCS_Data/*.npy` 不可读 | 后端启动失败 (SystemExit) | 当前处理正确 — volumes.py 有 `sys.exit(1)` 及明确错误信息 |
| R2 | 坐标变换前后端不一致 | 修改 BREGMA_CCF/SCALE_MM/ROTATION_DEG 但只改一端 | 切片位置偏移，Brain区域查询错误 | 常量已集中定义，修改需同步 |

### 9.2 中风险

| ID | 风险 | 触发条件 | 影响 | 缓解 |
|----|------|----------|------|------|
| R3 | Draco 解码器 CDN 不可用 | `unpkg.com` 挂掉 | 脑模型加载失败 | 可考虑本地托管 Draco 解码器 |
| R4 | Three.js CDN 不可用 | importmap 引用的 unpkg 挂掉 | 整体前端不可用 | 可考虑本地托管 Three.js |
| R5 | 端口释放检测跨平台不一致 | Windows netstat vs Unix lsof | 非 Windows 环境可能无法自动释放端口 | 已分别实现 `_find_windows_listening_pids` 和 `_find_unix_listening_pids` |

### 9.3 低风险

| ID | 风险 | 触发条件 | 影响 | 缓解 |
|----|------|----------|------|------|
| R6 | PapaParse CDN 不可用 | `cdnjs.cloudflare.com` 挂掉 | 脑区字典无法加载, 2D 切片仍可显示灰度图 | 已有 try/catch 兜底，字典加载失败不阻断应用 |
| R7 | 前端内存泄漏 | 长时间运行后 ContactPoint/切片缓存累积 | 页面变慢 | LRU 淘汰机制应能控制，但未在实际使用中验证长时间运行行为 |

## 10. 文件结构概览

### 10.1 实际文件树

```text
SAMCS_Web2/
  CLAUDE.md                          (264 行) — AI 助手指南
  CLAUDE_MAINTENANCE_PLAN.md         (404 行) — 维护方案
  README.md                          (219 行) — 用户友好文档
  requirements.txt                   (41 行)  — Python 依赖
  docs/                              (新建)   — 文档目录（本文件）
    maintenance_audit.md             → 本文件

  Backend/
    main.py                          (199 行) — FastAPI 启动入口
    make_3d_model.py                 (离线生成脚本，非运行时依赖)
    core/
      __init__.py                    (76 行)  — 包导出
      config.py                      (38 行)  — 路径与端口配置
      coord.py                       (365 行) — 坐标变换 + 切片采样
      probe_sampling.py              (268 行) — 探针脑区采样 + ContactPoint
      volumes.py                     (62 行)  — 体数据加载
    routes/
      __init__.py                    (24 行)  — 包导出
      regions.py                     (127 行) — 脑区查询路由
      slices.py                      (203 行) — 切片路由
      static.py                      (46 行)  — 静态资源路由

  Frontend/
    index.html                       (135 行) — 页面骨架
    css/
      styles.css                     — 入口 (7 个子模块 via @import)
      tokens.css                     — 设计令牌 (颜色/间距/圆角)
      base.css                       — 基础重置与全局样式
      layout.css                     — 网格布局与面板定位
      controls.css                   — 滑块/按钮样式
      views-3d.css                   — 3D 面板 + 脑区覆盖层样式
      views-2d.css                   — 2D 切片面板布局
      probe-strip.css                — 探针条带样式
    js/
      app.js                         (520 行) — 应用入口与编排
      cache.js                       (175 行) — 缓存基础设施
      coords.js                      (243 行) — 坐标变换 (前端版)
      data-fetch.js                  (292 行) — 数据获取层
      brain-model.js                 (104 行) — GLB 脑模型加载
      probe-model.js                 (116 行) — 3D 探针模型
      slice-3d.js                    (153 行) — 3D 切片平面
      slice-2d.js                    (258 行) — 2D Canvas 渲染
      slice-boundary.js              (176 行) — 边界检测 + 轮廓
      slice-labels.js                (307 行) — 脑区标签放置
      collision-detect.js            (343 行) — ContactPoint 前端
      probe-areas.js                 (147 行) — 探针脑区条带
      probe-area-strip.js            (150 行) — 条带 Canvas 渲染
      three-scene.js                 (114 行) — Three.js 场景基础设施

  Data/
    annotation_volume_10um_by_index.npy   (~2.3 GB) — 脑区标签矩阵
    template_volume_10um.npy              (~2.3 GB) — Nissl 灰度模板
    structure_tree_safe_2017.csv          (221 KB)  — 脑区名称字典
    brain_10um.glb ~ brain_100um.glb      (10 个)   — 脑模型 LOD
    AllenCCFv3_PIIS0092867420304025.pdf   (25 MB)   — CCF v3 论文
    2022.05.09.491042v4.full.pdf          (17 MB)   — 参考论文
    neuropixels_trajectory_explorer.m     (101 KB)  — MATLAB 参考脚本
    BlackCatSheriff.ico                   (4 KB)    — 网站图标

  C:/SAMCS_Data/
    annotation_volume_10um_by_index.npy   (~2.3 GB) — 【当前使用】SSD 路径
    template_volume_10um.npy              (~2.3 GB) — 【当前使用】SSD 路径
```

### 10.2 缺失文档

以下文档按 CLAUDE_MAINTENANCE_PLAN.md 阶段五要求尚不存在：

- [ ] `docs/architecture.md` — 项目架构与模块职责
- [ ] `docs/coordinate_system.md` — Bregma/CCF/渲染坐标体系
- [ ] `docs/api.md` — 后端 API 参数与返回值
- [ ] `docs/data_preparation.md` — 数据文件来源、路径、大小、加载模式
- [ ] `docs/validation_checklist.md` — 手动验收清单

## 11. 建议改动顺序

按 CLAUDE_MAINTENANCE_PLAN.md 的阶段划分：

```text
阶段一 (本次) ✅ 项目审计 → docs/maintenance_audit.md
阶段二         编码与注释维护 → 中文注释统一、关键算法注释
阶段三         前端解耦整理 → 提取 probe-state.js / ui-state.js
阶段四         后端整理 → 确认职责边界清晰
阶段五         文档维护 → 补充 docs/ 下的 5 份文档
阶段六         验证与回归测试 → 全量功能验证
```

每个阶段的改动范围和影响递减，可从阶段二直接开始。

## 12. 检查结果汇总

```text
验证类型              检查范围                        结果
─────────────────────────────────────────────────────────
Python 语法检查        全部 8 个 Python 源文件          全部通过
JavaScript 语法检查    全部 14 个 JavaScript 源文件     全部通过
Git diff --check      工作区                            无错误
UTF-8 乱码扫描        全部 *.py, *.js, *.html, *.css, *.md  仅文档示例自命中
ContactPoint 合规     9 条约定                          全部符合
坐标一致性            后端/前端常量对比                  一致
```

---

> 审计完成时间：2026-06-20
> 审计人：Claude Code（AI 编程助手）
> 下阶段：阶段二 — 编码与注释维护
