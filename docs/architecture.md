# SAMCS Web 项目架构

> 最后更新：2026-07-02
> 面向维护者，说明模块职责、缓存归属和科研语义边界。

## 总览

```text
浏览器（Three.js + Canvas 2D）
  |
  | HTTP localhost:8000
  v
FastAPI
  |
  +-- routes/static.py
  +-- routes/slices.py
  +-- routes/regions.py
        |
        v
    core/coord.py
    core/probe_sampling.py
    core/slice_rendering.py
    core/volumes.py
    core/config.py
```

后端负责 atlas 采样和坐标变换。前端负责交互、可视化，以及标签这类 UI 注释层。

## 后端职责

| 模块 | 职责 |
| --- | --- |
| `main.py` | FastAPI 应用、中间件、静态路由注册、延迟加载 atlas 数据 |
| `core/config.py` | 路径、主机和端口配置 |
| `core/volumes.py` | atlas 体数据加载 |
| `core/coord.py` | Bregma/CCF 坐标变换、切片网格、最近邻采样 |
| `core/probe_sampling.py` | 探针轴线脑区采样和脑表面 ContactPoint 搜索 |
| `core/slice_rendering.py` | 忠实 RGBA 渲染和标签连通域元数据 |
| `routes/slices.py` | 切片 API 和后端切片 artifact 内存缓存 |
| `routes/regions.py` | 体素查询、探针轴线查表、脑表面接触点 API |

路由层只做参数校验、调用 `core`、返回数据。科研算法应放在 `core` 中，而不是写在路由函数里。

## 前端职责

```text
app.js
  +-- probe-state.js
  +-- ui-state.js
  +-- coords.js
  +-- data-fetch.js
  |     +-- cache.js
  +-- collision-detect.js
  +-- probe-areas.js
  |     +-- probe-area-strip.js
  +-- slice-2d.js
  |     +-- slice-labels.js
  |     +-- slice-viewport.js
  +-- slice-3d.js
  +-- brain-model.js
  +-- probe-model.js
  +-- three-scene.js
```

前端使用 ES modules。数据请求模块应使用 LRU 缓存并取消过期请求，避免快速拖动时旧响应覆盖新状态。

## 缓存归属

所有缓存都是运行期内存缓存。项目不使用磁盘缓存、IndexedDB、Service Worker 缓存或 localStorage 来持久化科研数据。

| 缓存 | 所属模块 | 内容 | key 原则 |
| --- | --- | --- | --- |
| 切片数据缓存 | `data-fetch.js` | 包含灰度和 annotation typed array 的 `sliceEntry` | 精确切面、坐标和模式 |
| 切片增强缓存 | `data-fetch.js` | 写入同一个 `sliceEntry` 的 RGBA 和标签连通域 | 来自同一 annotation 切片 |
| 标签布局缓存 | `slice-labels.js` | 已接受的标签矩形 | 以 annotation typed array 为 WeakMap key，并包含模式、focus、缩放 |
| 体素查询缓存 | `data-fetch.js` | `/get_voxel` 返回的 regionId | 精确 CCF 体素坐标 |
| 探针轴线缓存 | `probe-axis-cache.js` | `/prepare_probe_axis` dense lookup JSON | 探针轴线、Depth 查表和条带分段 |
| 后端探针轴线缓存 | `routes/regions.py` | `sample_probe_axis_lookup()` 结果 | 8 条 LRU，key 包含 entry point、pitch、rotation、bregma_lambda_distance 和采样范围 |
| 接触点缓存 | `collision-detect.js` | `/get_surface_contact` JSON | 探针轴线，不随 depth 改变 |
| 后端切片 artifact 缓存 | `routes/slices.py` | 原始切片、RGBA、连通域 | artifact 类型必须进入 key |

`cache.js` 提供 LRU helper。`data-fetch.js`、`collision-detect.js` 和 `probe-axis-cache.js` 因为存在并行请求、字节长度校验、延迟派生数据或自定义节流，继续在模块内管理 `AbortController` 和请求时序。

`sliceEntry` 是前端承载切片派生数据的容器：

- `gray`
- `annotation`
- `rgba`
- `rgbaMode`
- `labelComponents`
- `derived` 元数据标记

标签和轮廓必须从 `annotation` 派生，不能从渲染颜色反推或创造空间结构。

## 静态数据资产

`/models` 挂载项目内 `data/` 目录，提供 GLB 脑模型和脑区 CSV 字典。当前前端默认加载 `brain_100um.glb`，`brain_10um.glb` 到 `brain_100um.glb` 作为同一套离线生成的 LOD 资产保留，用于性能、质量和部署诊断对比。

## 科研不变量

- annotation 渲染使用 Allen 脑区颜色，不做平滑、暗化或滤波。
- 轮廓绘制来自前端对 annotation 邻接关系的直接扫描。
- 标签只是 UI 注释层，不改变 annotation 或轮廓。
- 标签矩形必须位于同一个 annotation 连通分量内部。
- 探针和切片坐标必须遵守 `docs/coordinate_system.md`。
- API 行为必须遵守 `docs/api.md`。

## 主交互链路

```text
slider input
  -> readProbeInputState()
  -> computeProbeState()
  -> updateProbePose()
  -> updateCollisionDetection()
      -> /get_surface_contact
  -> prepareProbeAxis()
      -> /prepare_probe_axis
      -> getRegionAtDepth()
  -> useProbeAreaSegments()
  -> drawProbeAreaStripView()
  -> loadSliceData()
      -> slice binary + rendered RGBA + label components
  -> drawSliceForPlane()
  -> refreshSlice3D()
```

ContactPoint、探针脑区条带和切片加载相互独立。某一路失败不应阻塞其他模块。

代码层使用完整参数名：`pitch`、`rotation`、`bregmaLambdaDistance` / `bregma_lambda_distance`。界面层为了节省面板宽度，显示简称 `Pit`、`Rot`、`B-L`。

## 验证

合并行为变更前运行：

```powershell
powershell -ExecutionPolicy Bypass -File scripts/check.ps1
```

该脚本会检查语法、编码、核心文档和科研基准测试。
