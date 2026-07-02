# SAMCS Web 可维护性现状说明

> 目标：说明项目当前结构、功能闭环、保留边界和验证口径。本文只描述当前状态，不记录历史删改过程。

## 1. 当前技术栈

| 层 | 当前实现 |
| --- | --- |
| 后端 | Python FastAPI + numpy，闭包注入路由依赖 |
| 前端 | Vanilla JS ES Modules，无前端框架 |
| 3D | Three.js，GLB 脑模型 + 探针模型 + 3D 切片平面 |
| 2D | Canvas 2D，切片底图 + annotation 着色 + 边界 + 标签 |
| 样式 | 原生 CSS，通过 `styles.css` 聚合 |
| 通信 | HTTP fetch + JSON / binary API |
| 数据 | atlas `.npy` 体数据全量加载到 RAM，GLB 模型从 `data/` 提供 |

## 2. 当前数量口径

- `frontend/js/`：18 个 ES Module。
- `frontend/css/`：5 个 CSS 文件。
- `backend/routes/slices.py`：10 个切片相关业务 API。
- `backend/routes/regions.py`：3 个脑区/探针相关业务 API。
- `backend/routes/static.py`：2 个显式页面/资源路由，3 个 `StaticFiles` 挂载。

HTTP 路由统计必须区分以下口径：

- 业务 API：13 个。
- 显式页面/资源路由：2 个，即 `GET /` 和 `GET /favicon.ico`。
- 静态资源挂载：3 个，即 `/models`、`/css`、`/js`。

不要把业务 API、页面路由和 StaticFiles 挂载混成一个“端点总数”。

## 3. 当前功能闭环

以下闭环属于项目核心行为，维护时默认保留：

| 功能闭环 | 关键文件 | 维护边界 |
| --- | --- | --- |
| 探针输入与位姿 | `app.js`, `probe-input-state.js`, `probe-state.js`, `probe-model.js` | 7 个滑块、Manual/External 模式、3D 探针姿态 |
| 坐标变换 | `backend/core/coord.py`, `frontend/js/coords.js`, `frontend/js/probe-state.js` | Bregma/CCF/Three.js 坐标数学等价 |
| Bregma 切片 | `routes/slices.py`, `data-fetch.js`, `slice-2d.js` | 冠状、矢状、水平切换和图层切换 |
| 探针切片 | `routes/slices.py`, `data-fetch.js`, `slice-2d.js`, `slice-3d.js` | 探针对齐切面、2D/3D 同步 |
| 2D 渲染 | `slice-2d.js`, `slice-labels.js`, `slice-viewport.js` | 灰度、annotation、边界、标签、缩放平移 |
| 3D 场景 | `three-scene.js`, `brain-model.js`, `probe-model.js`, `slice-3d.js` | 脑模型、探针、切片平面、窗口 resize |
| ContactPoint | `collision-detect.js`, `core/probe_sampling.py` | 蓝点、蓝虚线、仅显示 Bregma 坐标、不阻塞其他链路 |
| 探针脑区条带 | `probe-axis-cache.js`, `probe-areas.js`, `probe-area-strip.js`, `routes/regions.py` | `/prepare_probe_axis` dense lookup、Depth 查表、条带分段、当前脑区显示 |
| 数据与缓存 | `cache.js`, `data-fetch.js`, `probe-areas.js`, `collision-detect.js`, `probe-axis-cache.js` | LRU、AbortController、过期响应丢弃 |
| 静态资源 | `routes/static.py`, `frontend/index.html`, `data/*.glb` | 页面、JS/CSS、模型、CSV 和 favicon 可访问 |

## 4. 当前主调用链

### 4.1 后端启动与路由注册

```text
backend/main.py
  -> register_static_routes(app)
      -> /models, /css, /js
      -> GET /
      -> GET /favicon.ico
  -> load_atlas_volumes()
      -> template_volume, annotation_volume
  -> register_slice_routes(app, template_volume, annotation_volume)
      -> 10 个切片业务 API
      -> core/coord.py
      -> core/slice_rendering.py
  -> register_region_routes(app, annotation_volume)
      -> 3 个脑区/探针业务 API
      -> core/coord.py
      -> core/probe_sampling.py
```

### 4.2 前端主更新链路

```text
用户输入滑块或外部位姿
  -> probe-input-state.js
  -> app.js:scheduleKinematics()
  -> app.js:updateKinematics()
      -> probe-state.js:computeProbeState()
      -> brain-model.js:applyBrainScale()
      -> probe-model.js:updateProbePose()
      -> collision-detect.js:updateCollisionDetection()
          -> GET /get_surface_contact
      -> probe-axis-cache.js:prepareProbeAxis()
          -> GET /prepare_probe_axis
          -> getRegionAtDepth()
      -> probe-areas.js:useProbeAreaSegments()
      -> probe-area-strip.js:drawProbeAreaStripView()
      -> data-fetch.js:loadSliceData()
          -> GET /get_bregma_slice 或 /get_probe_slice
          -> GET /get_bregma_annotation_slice 或 /get_probe_annotation_slice
          -> GET /get_rendered_slice 或 /get_rendered_probe_slice
      -> slice-2d.js:drawSliceForPlane()
      -> slice-3d.js:refreshSlice3D()
```

ContactPoint、探针脑区条带和切片加载相互独立。某一路失败或过期时，不应阻塞其他链路更新。

## 5. GLB LOD 保留说明

当前前端默认调用：

```text
loadBrainModel('100um', initialBregmaLambdaDistance)
  -> GET /models/brain_100um.glb
```

`data/brain_10um.glb` 到 `data/brain_100um.glb` 是同一套离线生成的 3D 脑表面 LOD 资产，来源于 `backend/make_3d_model.py`。它们通过 `/models` 静态挂载对外提供。

这些 GLB 文件当前保留，原因如下：

- `brain-model.js` 的加载函数仍支持传入 `10um` 到 `100um` 的精度标签。
- 多档 LOD 可用于性能、质量、部署体积和可视化诊断对比。
- GLB 属于数据资产，不属于普通运行时代码；资源调整应作为单独数据资产决策处理。
- 当前维护口径要求页面、模型和 CSV 均可通过静态资源挂载访问。

## 6. 保留边界

以下内容即使看起来有重复，也属于当前设计边界：

- 前后端各自实现坐标公式：用于后端采样和前端交互，必须保持数学一致。
- 前后端各自拥有切片渲染能力：后端用于预渲染 artifact，前端用于交互绘制和覆盖层。
- ContactPoint 失败保护、AbortController、过期响应丢弃：用于避免快速交互时旧响应覆盖新状态。
- `probe-axis-cache.js` 的 dense lookup：用于高频 Depth 查表，避免每次 depth 变化都请求后端。
- 代码层使用完整参数名 `pitch`、`rotation`、`bregmaLambdaDistance` / `bregma_lambda_distance`；UI 显示层保留 `Pit`、`Rot`、`B-L` 简称。

## 7. 验证口径

基础检查：

```powershell
powershell -ExecutionPolicy Bypass -File scripts/check.ps1
git diff --check
```

后端和接口：

- 后端能启动。
- atlas 体数据能加载。
- 13 个业务 API 可返回数据或合理错误。
- `GET /` 返回前端页面。
- `/models`、`/css`、`/js` 静态挂载可访问。

前端和视觉：

- 页面加载无 404。
- 浏览器控制台无启动错误。
- 3D 脑模型显示。
- 3D 探针显示并随输入更新。
- 冠状、矢状、水平、探针切片切换正常。
- 模板/annotation 图层切换正常。
- 2D 切片缩放和平移正常。
- 脑区边界和标签正常。
- 探针脑区条带正常。
- Manual/External 输入模式切换正常。

科研与显示不变量：

- Bregma/CCF 坐标变换精度不变。
- `Pitch=90°` 时，探针切片应近似冠状切片。
- ContactPoint 3D 标记为蓝点。
- 探针末端到 ContactPoint 的 3D 连接线为蓝色虚线。
- 2D 探针切片中 ContactPoint 到 TargetPoint 为蓝色虚线。
- ContactPoint 信息只显示 Bregma 坐标。
- 右侧控制面板不出现 ContactPoint 字段。
- ContactPoint 请求失败或过期不阻断探针位姿、切片和条带更新。
