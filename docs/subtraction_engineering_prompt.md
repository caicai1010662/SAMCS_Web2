# SAMCS Web 可维护性减法工程执行文档

> 目标：在功能闭环、外部行为、科研语义和 UI 表现不变的前提下，删除或合并不产生真实价值的代码与文档噪声。
>
> 本文档是执行指南，不是重构愿望清单。任何删改都必须能说明依据、影响范围和验证结果。

## 1. 工作边界

### 1.1 本次要做什么

- 校正文档中与实际文件系统不一致的描述。
- 识别未引用、废弃、重复、仅转发或已被禁用且没有现实入口的代码。
- 小步删除或合并明确冗余的实现。
- 保留现有功能、交互、API 响应格式、坐标数学和科研语义。
- 每一轮修改后运行基础检查，并记录删除理由与风险。

### 1.2 本次不做什么

- 不新增功能。
- 不重写整体架构。
- 不改变用户可见 UI 行为。
- 不改变 API 路径、参数名、响应结构或二进制数据格式。
- 不为了“代码更少”而删除还在功能闭环上的实现。
- 不删除暂时无法证明安全的候选项。此类项只进入“疑似冗余/后续验证”清单。

## 2. 当前事实基线

本节必须以磁盘上的实际项目为准。执行减法前先核对，发现不一致时先更新文档或记录差异。

### 2.1 技术栈

| 层 | 当前实现 |
| --- | --- |
| 后端 | Python FastAPI + numpy，闭包注入路由依赖 |
| 前端 | Vanilla JS ES Modules，无前端框架 |
| 3D | Three.js，GLB 脑模型 + 探针模型 + 3D 切片平面 |
| 2D | Canvas 2D，切片底图 + annotation 着色 + 边界 + 标签 |
| 样式 | 原生 CSS，通过 `styles.css` 聚合 |
| 通信 | HTTP fetch + JSON / binary API |
| 数据 | atlas `.npy` 体数据全量加载到 RAM，GLB 模型从 `data/` 提供 |

### 2.2 文件数量基线

当前仓库事实：

- `frontend/js/`：18 个 ES Module。
- `frontend/css/`：7 个 CSS 文件。
- `backend/routes/slices.py`：10 个切片相关业务 API。
- `backend/routes/regions.py`：4 个脑区/探针相关业务 API。
- `backend/routes/static.py`：2 个显式页面路由，3 个 `StaticFiles` 挂载。

因此，当前可数 HTTP 路由口径应区分为：

- 业务 API：14 个。
- 显式页面/资源路由：2 个，即 `GET /` 和 `GET /favicon.ico`。
- 静态资源挂载：3 个，即 `/models`、`/css`、`/js`。

不要再使用含糊的“17 个 API 端点”作为验收标准。后续若新增或删除端点，必须同步更新 `docs/api.md`、`docs/architecture.md` 和 `CLAUDE.md`。

### 2.3 关键功能闭环

以下功能全部视为必须保留：

| 功能闭环 | 关键文件 | 不可破坏点 |
| --- | --- | --- |
| 探针输入与位姿 | `app.js`, `probe-input-state.js`, `probe-state.js`, `probe-model.js` | 7 个滑块、Manual/External 模式、3D 探针姿态 |
| 坐标变换 | `backend/core/coord.py`, `frontend/js/coords.js`, `frontend/js/probe-state.js` | Bregma/CCF/Three.js 坐标数学等价 |
| Bregma 切片 | `routes/slices.py`, `data-fetch.js`, `slice-2d.js` | 冠状、矢状、水平切换和图层切换 |
| 探针切片 | `routes/slices.py`, `data-fetch.js`, `slice-2d.js`, `slice-3d.js` | 探针对齐切面、2D/3D 同步 |
| 2D 渲染 | `slice-2d.js`, `slice-labels.js`, `slice-viewport.js` | 灰度、annotation、边界、标签、缩放平移 |
| 3D 场景 | `three-scene.js`, `brain-model.js`, `probe-model.js`, `slice-3d.js` | 脑模型、探针、切片平面、窗口 resize |
| ContactPoint | `collision-detect.js`, `core/probe_sampling.py` | 蓝点、蓝虚线、仅显示 Bregma 坐标、不阻塞其他链路 |
| 探针脑区条带 | `probe-axis-cache.js`, `probe-areas.js`, `probe-area-strip.js`, `routes/regions.py` | Depth 高频查表、条带分段、当前脑区显示 |
| 数据与缓存 | `cache.js`, `data-fetch.js`, `probe-areas.js`, `collision-detect.js` | LRU、AbortController、过期响应丢弃 |
| 静态资源 | `routes/static.py`, `frontend/index.html`, `data/*.glb` | 页面、JS/CSS、模型和 favicon 可访问 |

## 3. 必须先校正的文档问题

先做文档事实校正，再做代码减法。

1. `CLAUDE.md` 中若仍出现不存在的文件名，必须删除或改正。
   - 重点核对：`slice-boundary.js`、`slice-contour-path.js`、`region-tree.js`。
2. `CLAUDE.md` 中前端 JS 模块数量应为 18。
3. `CLAUDE.md` 和 `docs/architecture.md` 中的路由数量应按当前事实基线更新。
4. `docs/architecture.md` 的主交互链路应优先描述当前高频路径：
   - `prepareProbeAxis()` / `/prepare_probe_axis`
   - `getRegionAtDepth()`
   - `useProbeAreaSegments()`
   - `drawProbeAreaStripView()`
5. 文档中的“API 端点总数”必须注明统计口径，避免把业务 API、页面路由和 StaticFiles 挂载混在一起。

## 4. 真实调用链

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
      -> 4 个脑区/探针业务 API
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
          -> coords.js:getTransformMatrices()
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

任何候选删除项都必须先映射到这两条链路，确认它是否在真实运行路径上。

## 5. 候选减法清单

本节是待验证候选，不是自动删除清单。

### 5.1 文档冗余或错误

| 候选项 | 初步判断 | 处理方式 |
| --- | --- | --- |
| 不存在文件名引用 | 明确冗余 | 直接更新文档 |
| 错误模块数量、错误端点数量 | 明确冗余 | 按实际代码校正 |
| 过时调用链 | 高风险误导 | 按当前代码重写 |

### 5.2 Python re-export

候选项：`backend/core/__init__.py` 中未被外部使用的 re-export。

验证方法：

```powershell
rg "from core import|import core" backend tests -n
```

处理原则：

- 若只有 `main.py` 使用 `HOST`、`PORT`、`load_atlas_volumes`，可选择只保留这三个 re-export。
- 更彻底的方案是让 `main.py` 直接从 `core.config` 和 `core.volumes` import，然后清空 `core/__init__.py` 的 re-export。
- 不要影响 `routes/slices.py`、`routes/regions.py` 对子模块的直接 import。

### 5.3 已处理：CSS 小模块

已合并项：`tokens.css` 并入 `base.css`。

处理结果：

- `styles.css` 继续作为 `index.html` 的唯一样式入口。
- CSS 变量仍位于所有组件样式之前，级联顺序不变。
- `base.css` 现在负责 CSS 变量和 html/body 基础样式。

### 5.4 已处理：被禁用的切片预取

已删除项：`app.js` 中 `ENABLE_SLICE_PREFETCH = false` 以及 `data-fetch.js` 中的预取实现。

删除依据：

- 预取入口被恒为 `false` 的开关阻断，不在当前功能闭环上。
- 删除后等价于当前运行行为。
- 主切片加载仍由 `loadSliceData()` 负责，越界请求取消仍由 `abortActiveRequests()` 负责。

### 5.5 已处理：Legacy fallback/debug path

已删除项：`probe-areas.js:fetchProbeAreas()` 及其专用前端缓存链路。

删除依据：

- `fetchProbeAreas()` 无运行期调用方。
- 实时 Depth 更新已由 `probe-axis-cache.js` 的 `/prepare_probe_axis` dense lookup 覆盖。
- `useProbeAreaSegments()` 继续负责条带显示调度。

后续决策：

- 后端 `GET /get_probe_areas` 已按产品决策删除。当前前端实时条带只保留 `/prepare_probe_axis` dense lookup 路径。

### 5.6 GLB LOD 模型

候选项：`data/brain_10um.glb` 到 `brain_100um.glb` 中未被当前前端加载的模型。

处理原则：

- 当前前端固定加载 `brain_50um.glb` 时，其他 LOD 文件是“资源冗余候选”，但不建议在第一轮删除。
- 删除数据资源前必须确认是否有文档、脚本、README 或外部部署依赖。
- 资源清理应单独成轮，不和代码清理混在一起。

### 5.7 调试输出、旧注释、TODO

验证方法：

```powershell
rg "console\.log|TODO|FIXME|Legacy|debug|临时|旧实现" frontend backend docs -n
```

处理原则：

- 明确调试输出可删。
- 解释关键科研决策的注释必须保留。
- TODO 若指向真实风险，移动到风险清单；若已经过时，删除。

## 6. 删除判定规则

只有满足至少一条规则，才允许删除：

1. 全项目搜索无引用。
2. 仅被另一个已判定冗余的代码引用。
3. 是注释掉的旧实现、临时调试代码或无入口测试代码。
4. 是同一端内部重复实现，且已有更清晰的等价实现替代。
5. 是文档中引用的不存在文件、错误数量或过时路径。

以下情况默认不删：

- 前后端各自实现同一坐标公式。这是跨端一致性所需的设计冗余。
- 前后端各自拥有切片渲染逻辑。后端用于预渲染 artifact，前端用于交互绘制与覆盖层。
- ContactPoint 失败保护、AbortController、过期响应丢弃等防故障代码。
- 仅凭“看起来暂时不用”但无法证明无运行入口的代码。

## 7. 推荐执行顺序

每轮只处理一个主题，避免一次修改过多文件。

### 第 0 轮：建立基线

1. 运行基础检查。
2. 记录当前 `git status --short`，区分用户已有修改和本轮修改。
3. 核对 JS/CSS 文件数、业务 API 数、显式路由数、StaticFiles 挂载数。

### 第 1 轮：文档事实校正

目标：

- 修正 `CLAUDE.md`、`docs/architecture.md` 中不存在文件名、错误模块数、错误端点数。
- 更新主调用链描述。

验收：

- 文档与实际文件系统一致。
- 不涉及代码行为。

### 第 2 轮：低风险代码清理

目标：

- 清理无调用方函数。
- 清理明确调试输出。
- 精简 `core/__init__.py` 中未使用的 re-export。
- 删除已无入口的 legacy fallback 和禁用预取路径。

验收：

- Python/JS 语法检查通过。
- 全项目搜索证明删除项无引用。

### 第 3 轮：中风险结构减法

目标：

- 评估 CSS 小模块合并。

验收：

- 页面加载无 404。
- 浏览器控制台无 JS 错误。
- 2D/3D 基本交互正常。

### 第 4 轮：资源清理评估

目标：

- 单独评估未加载 GLB LOD 文件是否需要保留。

验收：

- 确认部署、文档、脚本和用户工作流不依赖这些文件。
- 资源删除必须单独提交，便于回滚。

## 8. 每轮交付格式

每一轮修改后输出以下内容：

```text
本轮主题：
修改文件：
删除/合并项：
删除依据：
引用检查：
验证命令：
验证结果：
保留项与原因：
风险与后续：
```

不要只写“已优化”。必须说明删了什么、为什么能删、如何证明没破坏闭环。

## 9. 验证清单

### 9.1 基础检查

```powershell
python -m py_compile backend\main.py backend\core\*.py backend\routes\*.py
node --check frontend\js\*.js
git diff --check
powershell -ExecutionPolicy Bypass -File scripts/check.ps1
```

如 `scripts/check.ps1` 覆盖以上检查，可优先运行脚本，但最终报告中仍要说明它检查了哪些内容。

### 9.2 后端验证

- 后端能启动。
- atlas 体数据能加载。
- 14 个业务 API 可返回数据或合理错误。
- `GET /` 返回前端页面。
- `/models`、`/css`、`/js` 静态挂载可访问。

### 9.3 前端验证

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

### 9.4 科研与显示不变量

- Bregma/CCF 坐标变换精度不变。
- `Pitch=90°` 时，探针切片应近似冠状切片。
- ContactPoint 3D 标记为蓝点。
- 探针末端到 ContactPoint 的 3D 连接线为蓝色虚线。
- 2D 探针切片中 ContactPoint 到 TargetPoint 为蓝色虚线。
- ContactPoint 信息只显示 Bregma 坐标。
- 右侧控制面板不出现 ContactPoint 字段。
- ContactPoint 请求失败或过期不阻断探针位姿、切片和条带更新。

## 10. 最终交付物

减法工程结束时，需要给出一份简明报告：

1. 删除或合并了哪些文件、函数、变量、样式或文档项。
2. 每一项删除的证据：搜索结果、调用链判断、替代实现。
3. 哪些候选项最终保留，以及保留原因。
4. 哪些候选项仍有风险，需要后续人工或浏览器验证。
5. 已运行的验证命令和结果。
6. 与实际文件系统一致的 `CLAUDE.md` / `docs/architecture.md` 更新结果。

## 11. 总原则

减法工程的判断标准不是“少”，而是“少而不漏”。

如果一段代码正在服务真实功能闭环，就保留。
如果一段代码无法连接到任何真实入口，就标记、验证、删除。
如果无法证明安全，就不要删除，把它写进风险清单。
