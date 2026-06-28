# SAMCS Web 项目架构

> 面向开发者和科研复现。说明模块职责、数据流向和设计决策。

## 1. 架构总览

```text
浏览器 (Three.js + Canvas 2D)
  |
  | HTTP (localhost:8000)
  v
FastAPI (uvicorn)
  |
  +-- routes/static.py         静态资源
  +-- routes/slices.py         切片 API (12 端点)
  +-- routes/regions.py        脑区查询 API (3 端点)
        |
        v
    core/coord.py              坐标变换 (Bregma <-> CCF)
    core/probe_sampling.py     探针采样 + ContactPoint
    core/volumes.py            体数据加载
    core/slice_rendering.py    切片渲染 + 轮廓提取
    core/config.py             路径与端口配置
```text

## 2. 后端模块

| 模块 | 职责 |
|------|------|
| `main.py` | FastAPI 实例创建、CORS/GZip 中间件、端口自愈、`_bootstrap()` 延迟加载 |
| `core/config.py` | 基于 `Path(__file__).resolve().parents[2]` 的路径推导，SSD/HDD 双路径 |
| `core/volumes.py` | 全量加载 4.6 GB 体数据到 RAM，备用 mmap 模式 |
| `core/coord.py` | Bregma <-> CCF 双向变换、切片网格生成、最近邻采样，纯算法无 HTTP 依赖 |
| `core/probe_sampling.py` | 探针轴线脑区采样 (0.001mm 步长)、游程压缩分段、ContactPoint 搜索 |
| `core/slice_rendering.py` | RGBA 渲染、层级化轮廓路径提取、连通域标签锚点 |
| `routes/static.py` | `GET /` `/favicon.ico` + StaticFiles 挂载，无体数据依赖 |
| `routes/slices.py` | 12 个切片端点，闭包注入体数据，含 64 项 LRU 缓存 |
| `routes/regions.py` | `get_voxel` `get_probe_areas` `get_surface_contact`，同闭包注入模式 |

设计原则：路由层只做参数读取 -> 校验 -> 调用 core -> 返回，复杂算法不写在路由层。

## 3. 前端模块

```text
app.js (编排入口 - 事件绑定 + 运动学主循环)
  |
  +-- probe-state.js       探针滑块读取 + 派生状态计算 (纯函数)
  +-- ui-state.js          UI 文本显示 (纯 DOM 操作)
  +-- data-fetch.js        切片获取 + 体素查询 (LRU + AbortController)
  |     +-- cache.js            LRU 缓存基础设施
  +-- coords.js            Bregma <-> CCF 变换 (前端版)
  +-- collision-detect.js  ContactPoint 检测 + 3D 标记
  +-- probe-areas.js       探针脑区条带获取
  |     +-- probe-area-strip.js 条带 Canvas 渲染
  +-- region-tree.js       Allen CCF 本体树 (parent/depth/LCA)
  +-- slice-2d.js          2D 切片渲染管线
  |     +-- slice-boundary.js       边界检测 + alpha 蒙版
  |     +-- slice-contour-path.js   轮廓路径简化
  |     +-- slice-labels.js         脑区标签放置
  |     +-- slice-viewport.js       缩放/平移视口
  +-- slice-3d.js          3D 切片平面 (Canvas -> Texture)
  +-- brain-model.js       GLB 脑模型加载 + B-L 缩放
  +-- probe-model.js       3D 探针模型
  +-- three-scene.js       Three.js 场景/相机/光照/坐标轴
```text

设计原则：ES Module、纯函数优先、LRU+AbortController 去重、异步隔离（ContactPoint 失败不阻断其他模块）。

## 4. 数据流

### 4.1 滑块拖动链路

```text
滑块 input 事件
  -> readProbeSliders()                [probe-state.js]
  -> computeProbeState(sliders)        [probe-state.js]
  -> applyBrainScale(bl)               [brain-model.js]
  -> updateProbePose()                 [probe-model.js]
  -> updateCollisionDetection()        [collision-detect.js]  非阻塞
  -> fetchProbeAreas()                 [probe-areas.js]       非阻塞
  -> loadSliceData()                   [data-fetch.js]        await
  -> refreshSlice3D()                  [slice-3d.js]
  -> drawSliceForPlane()               [slice-2d.js]
  -> updateRegionInfo()                [data-fetch.js]
```text

### 4.2 ContactPoint 检测链路

```text
updateCollisionDetection(targetPoint, entryPoint, direction, bl, pitch, rot)
  -> 搜索起点 = tipPoint + direction * (-10mm)   确保从脑外开始搜索
  -> GET /get_surface_contact                     [collision-detect.js]
  -> find_surface_contact(annotation, ...)         [probe_sampling.py]
  -> cacheKey 校验 -> 3D 红点 + 红色虚线标记       [collision-detect.js]
  -> updateContactPointText()                      [ui-state.js]
```text

## 5. 关键设计决策

| 决策 | 原因 |
|------|------|
| 体数据全量加载到 RAM | 启动后零磁盘 I/O，切片延迟约 10ms |
| 闭包注入路由 | 避免模块级全局变量，便于单元测试 |
| LRU + AbortController | 快速拖拽时不堆积过期网络请求 |
| ContactPoint 搜索后退 10mm | 确保搜索从脑外开始，找到入口点而非穿出点 |
| 3D 模型顶点预变换为 Bregma 坐标 | 前端仅需 B-L 均匀缩放，无需逐顶点重算 |
| 2D 切片使用 Bregma 对齐 | 用户坐标系（毫米），比体素坐标直观 |
