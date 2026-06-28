# SAMCS Web 项目架构

> 面向开发者和科研复现。说明模块职责、数据流向、设计原则。

## 1. 架构总览

```text
浏览器 (Three.js + Canvas 2D)
  │
  │ HTTP (localhost:8000)
  ▼
FastAPI (uvicorn)
  │
  ├-- routes/static.py      静态资源 (GLB, CSS, JS, HTML)
  ├-- routes/slices.py      切片 API (灰度 + 标注)
  └-- routes/regions.py     脑区查询 API
        │
        ▼
    core/coord.py              坐标变换 (Bregma <-> CCF)
    core/probe_sampling.py      探针脑区采样 + ContactPoint 搜索
    core/volumes.py             体数据加载 (全量 RAM)
    core/slice_rendering.py     切片 RGBA 渲染 + 轮廓提取
    core/config.py              路径与端口配置
```

## 2. 后端模块

### 2.1 main.py  -  启动入口

**职责：**
- 创建 FastAPI 实例，配置 CORS、GZip 中间件
- 注册静态资源路由（无数据依赖，最早可用）
- `_bootstrap()` 延迟加载体数据并注册业务路由
- 端口占用检测与自动释放（Windows netstat / Unix lsof）

**设计原则：** `import main` 不触发体数据加载（~4.6 GB），可在测试/文档生成时安全导入。

### 2.2 core/config.py  -  路径与配置

提供基于文件位置的路径推导（`Path(__file__).resolve().parents[2]`），确保从任意工作目录启动时路径正确。

| 配置项 | 值 | 说明 |
|--------|-----|------|
| `HOST` | `127.0.0.1` | 仅本机可访问 |
| `PORT` | `8000` | HTTP 监听端口 |
| `ANNOTATION_PATH` | `C:/SAMCS_Data/annotation_volume_10um_by_index.npy` | 脑区标签矩阵 |
| `TEMPLATE_PATH` | `C:/SAMCS_Data/template_volume_10um.npy` | Nissl 灰度模板 |

### 2.3 core/volumes.py  -  体数据加载

**当前模式：** 全量加载到 RAM（`np.load`），启动后零磁盘 I/O。
**备用模式：** 内存映射（`np.load(mmap_mode='r')`），按需分页，适合低内存机器。

| 文件 | 大小 | dtype | shape |
|------|------|-------|-------|
| annotation | ~2.3 GB | int16 | (1320, 800, 1140) |
| template | ~2.3 GB | uint16 | (1320, 800, 1140) |

### 2.4 core/coord.py  -  坐标变换核心

**职责：**
- Bregma <-> CCF 坐标变换（双向）
- Bregma 体积包围盒计算
- Bregma 对齐切片网格生成（冠状/矢状/水平）
- 探针对齐切片网格生成（任意 pitch/rot）
- 最近邻体素采样

**不依赖 HTTP 框架**，可脱离 Web 上下文独立测试。

### 2.5 core/probe_sampling.py  -  探针采样

**职责：**
- `sample_probe_areas()`  -  沿探针方向采样脑区标签，游程压缩为分段
- `find_surface_contact()`  -  沿探针方向查找脑表面第一个接触点
- `_compute_probe_direction()`  -  方向向量计算（内部辅助函数）

采样参数：`PROBE_MAX_DEPTH_MM = 1.16`, `PROBE_STEP_MM = 0.001`（约 5000 个采样点）。

### 2.6 routes/  -  路由层

| 模块 | 端点 | 依赖 |
|------|------|------|
| `static.py` | `GET /`, `/favicon.ico`, `/models/*`, `/css/*`, `/js/*` | 无 |
| `slices.py` | 12 个切片端点（Bregma/探针/CCF 三组，含渲染、轮廓、标签） | template + annotation |
| `regions.py` | `/get_voxel`, `/get_probe_areas`, `/get_surface_contact` | annotation |

**设计原则：**
- 闭包注入模式  -  体数据通过函数参数注入路由闭包，避免模块级全局变量
- 路由层只做：参数读取 -> 校验 -> 调用 core 函数 -> 返回 JSON/binary
- 复杂算法不写在路由层

## 3. 前端模块

### 3.1 模块依赖图

```text
app.js (orchestrator  -  事件绑定 + 运动学主循环)
  │
  ├-- probe-state.js       探针滑块读取 + 派生状态计算 (纯函数)
  ├-- ui-state.js           UI 文本显示更新 (纯 DOM 操作)
  ├-- data-fetch.js         切片数据获取 + 体素脑区查询 (LRU + AbortController)
  │     └-- cache.js             LRU 缓存基础设施 + createCachedFetcher
  ├-- coords.js             Bregma <-> CCF 坐标变换 (前端版)
  ├-- collision-detect.js   ContactPoint 前端 (请求 + 3D 标记 + 红虚线)
  ├-- probe-areas.js        探针脑区条带获取
  │     └-- probe-area-strip.js  条带 Canvas 渲染
  ├-- region-tree.js        Allen CCF 本体树查询 (parent/depth/LCA 缓存)
  ├-- slice-2d.js           2D 切片 Canvas 渲染
  │     ├-- slice-boundary.js    层级化边界检测 + 膨胀轮廓 + 透明度蒙版
  │     ├-- slice-contour-path.js 轮廓路径简化 + 连续路径构建
  │     ├-- slice-labels.js      脑区标签放置 (连通组件 + 碰撞避免)
  │     └-- slice-viewport.js    2D Canvas 缩放/平移视口
  ├-- slice-3d.js           3D 切片平面 (Canvas -> Texture -> Plane Mesh)
  ├-- brain-model.js        GLB 脑模型加载 (Draco) + B-L 缩放
  ├-- probe-model.js        3D 探针模型 (蓝色杆 + 红色引导虚线)
  └-- three-scene.js        Three.js 场景基础设施 (相机/光照/坐标轴/动画)
```

### 3.2 设计原则

- **ES Module**  -  所有 JS 使用标准 ES import/export
- **纯函数优先**  -  坐标计算、缓存读写为纯函数，无副作用
- **缓存 + AbortController**  -  所有网络请求有 LRU 缓存和过期响应保护
- **DOM 操作集中**  -  UI 文本更新集中在 `ui-state.js`，Canvas 渲染在各渲染模块
- **异步隔离**  -  ContactPoint 检测失败不阻断切片/脑区/渲染

## 4. 数据流

### 4.1 滑块拖动完整链路

```text
滑块 input 事件
  -> readProbeSliders()                    [probe-state.js]
  -> computeProbeState(sliders)            [probe-state.js]
  -> applyBrainScale(bl)                   [brain-model.js]
  -> updateTargetPointDisplay()            [ui-state.js]
  -> updateProbePose()                     [probe-model.js]
  -> _recordProbeState()                   [app.js]
  -> _isProbeOutOfBounds()                 [app.js]
  -> updateCollisionDetection()            [collision-detect.js] (非阻塞)
  -> fetchProbeAreas()                     [probe-areas.js]     (非阻塞)
  -> loadSliceData()                       [data-fetch.js]      (await)
  -> refreshSlice3D()                      [slice-3d.js]
  -> drawSliceForPlane()                   [slice-2d.js]
  -> updateRegionInfo()                    [data-fetch.js]
```

### 4.2 ContactPoint 检测链路

```text
app.js: updateCollisionDetection(targetPoint, entryPoint, direction, bl, pitch, rot)
  -> 搜索起点 = tipPoint + direction × (-10mm)      [确保从脑外开始]
  -> GET /get_surface_contact?ap=...&depth=20        [collision-detect.js]
  -> find_surface_contact(annotation, ...)           [probe_sampling.py]
  -> 返回 {has_contact, bregma, ccf, distance}
  -> _applyContactData() 校验 cacheKey 未过期
  -> 3D 红点标记 + 红色虚线                          [collision-detect.js]
  -> updateContactPointText()                        [ui-state.js]
  -> 2D 电极切片重绘（触发 triggerDraw2D）            [app.js]
```

## 5. 关键设计决策

| 决策 | 原因 |
|------|------|
| 体数据全量加载到 RAM | 启动后零磁盘 I/O，切片响应 ~10ms |
| 闭包注入路由 | 避免模块级全局变量，便于测试 |
| LRU + AbortController 去重 | 快速拖拽时不堆积过期请求 |
| ContactPoint 搜索后退 10mm | 确保搜索一定从脑外开始，找到的是入口点而非穿出点 |
| 3D 脑模型顶点预烘焙为 Bregma 坐标 | 前端仅需均匀缩放，无需重算顶点 |
| 2D 切片使用 Bregma 对齐 | 用户坐标系（毫米），比 CCF 体素坐标直观 |

## 6. 文件清单

```text
Backend/ (11 个 Python 文件)
  main.py              197 行  -  启动入口
  core/__init__.py      84 行  -  包导出
  core/config.py        38 行  -  路径配置
  core/coord.py        361 行  -  坐标变换
  core/probe_sampling.py 286 行  -  探针采样
  core/slice_rendering.py 576 行  -  切片 RGBA 渲染+轮廓提取
  core/volumes.py        62 行  -  体数据加载
  routes/__init__.py     24 行  -  包导出
  routes/static.py       46 行  -  静态资源
  routes/slices.py      344 行  -  切片路由
  routes/regions.py     132 行  -  脑区路由

Frontend/ (19 个 JS + 8 个 CSS + 1 个 HTML)
  index.html           140 行  -  页面骨架
  css/*.css              8 个  -  样式（tokens -> base -> layout -> controls -> views -> probe）
  js/app.js            604 行  -  编排入口
  js/probe-state.js     170 行  -  探针状态计算
  js/ui-state.js        110 行  -  UI 文本更新
  js/coords.js          243 行  -  坐标变换
  js/data-fetch.js      406 行  -  数据获取
  js/cache.js           175 行  -  缓存基础设施
  js/region-tree.js      96 行  -  Allen CCF 本体树查询
  js/collision-detect.js 346 行  -  ContactPoint 前端
  js/slice-2d.js        953 行  -  2D 切片渲染
  js/slice-3d.js        153 行  -  3D 切片平面
  js/slice-boundary.js  268 行  -  层级化边界检测+轮廓
  js/slice-contour-path.js 206 行  -  轮廓路径简化
  js/slice-labels.js    456 行  -  脑区标签
  js/slice-viewport.js  236 行  -  2D Canvas 缩放/平移视口
  js/brain-model.js     103 行  -  脑模型加载
  js/probe-model.js     109 行  -  探针 3D 模型
  js/probe-areas.js     138 行  -  脑区条带获取
  js/probe-area-strip.js 209 行  -  条带渲染
  js/three-scene.js     114 行  -  场景基础设施
```
