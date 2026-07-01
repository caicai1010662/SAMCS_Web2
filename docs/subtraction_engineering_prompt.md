# SAMCS Web 减法工程 — 面向可维护性的代码精简

你现在接手的是一个**已经具备完整功能的项目**。我的目标不是新增功能，也不是大规模重写架构，而是：**从第一性原理出发，在完全保留现有各项功能、交互、数据流、UI 表现和外部行为的基础上，系统性精简项目代码。**

## 一、项目技术栈

| 层 | 技术 |
|---|---|
| 后端 | Python FastAPI + numpy，闭包注入模式（无 DI 容器） |
| 前端 | Vanilla JS ES Modules（19 个），无框架 |
| 3D | Three.js（GLB 脑模型 + 探针模型 + 切片平面） |
| 2D | Canvas 2D（切片底图 + 脑区着色 + 边界检测 + 标签放置） |
| 样式 | 原生 CSS（8 个模块，通过 @import 聚合） |
| 通信 | HTTP fetch + JSON API（localhost:8000） |
| 数据 | 两份 .npy 体数据（~4.6GB），全量加载到 RAM |

代码总量约 **8175 行**（含注释），属中型项目。

## 二、总目标

1. **所有现有功能必须保留**：探针定位、4 种切片平面、ContactPoint 检测、脑区条带、3D 脑模型、图层切换、Manual/External 输入模式、缩放平移等。
2. **所有现有 UI 元素必须保持可用**：7 个滑块、4 个切面按钮、4 个叠加按钮、立体定位面板折叠、条带面板等。
3. **所有 API 端点必须保持功能和响应格式不变**（17 个端点）。
4. **前后端坐标变换的数学等价性不能破坏**（`coord.py` ↔ `coords.js` + `probe-state.js`）。
5. **ContactPoint 显示规则不能破坏**：蓝点蓝虚线、仅 Bregma 坐标、不显示在控制面板。
6. **删除代码前必须证明它确实无用、重复、未引用、可合并或可替代。**
7. **任何会影响现有功能的删除都不允许。**

本次工作不是"美化代码"，而是让项目**更短、更清晰、更稳定**。

## 三、第一性原理判断标准

每一段代码必须回答：

1. 它服务于哪个真实功能？（探针定位？切片渲染？脑区查询？坐标变换？）
2. 它是否位于某条真实运行路径上？（从滑块输入 → 运动学更新 → HTTP 请求 → Canvas 绘制）
3. 它是否被其他模块 import / 被 DOM 事件绑定 / 被 API 端点注册？
4. 它是否只是为了"可能以后用"而存在？
5. 它是否只是对另一个函数做了一层无意义转发？
6. 它是否与其他代码功能重复？
7. 删除或合并它之后，项目是否仍能正常启动、编译检查通过、功能一致？

如果一段代码无法明确回答"它现在为哪个功能闭环服务"，标记为**候选冗余**。

## 四、执行顺序（必须严格遵守）

### 第一步：核对 CLAUDE.md 与实际文件

[CLAUDE.md](../CLAUDE.md) 的项目结构表中列出了 `slice-boundary.js`、`slice-contour-path.js`、`region-tree.js`，但**这三个文件在磁盘上不存在**。请先验证 CLAUDE.md 中描述的文件列表与实际文件系统是否一致，更新文档中过时的引用。

### 第二步：建立实际功能清单

扫描项目，列出真实存在的功能模块：

| 功能模块 | 关键文件 | 核心函数/端点 | 是否必须 |
|---|---|---|---|
| 探针定位 | `probe-state.js`, `probe-model.js` | `computeProbeState`, `updateProbePose` | ✅ |
| 坐标变换 | `coord.py`, `coords.js` | `bregma_to_ccf`, `ccf_to_bregma`, `getTransformMatrices` | ✅ |
| Bregma 切片 (4种平面) | `routes/slices.py`, `data-fetch.js`, `slice-2d.js` | 8 个 Bregma/probe 切片端点 | ✅ |
| 2D 渲染管线 | `slice-2d.js` | `drawSliceForPlane`, `draw2DCanvas` | ✅ |
| 边界检测 | `slice-2d.js` (内联) | `getBoundarySegmentsForOverlay` | ✅ |
| 标签放置 | `slice-labels.js` | `computeSliceLabels` | ✅ |
| 视口缩放平移 | `slice-viewport.js` | `initSliceViewport` | ✅ |
| 3D 脑模型 | `brain-model.js` | `loadBrainModel`, `applyBrainScale` | ✅ |
| 3D 探针模型 | `probe-model.js` | `updateProbePose` | ✅ |
| 3D 切片平面 | `slice-3d.js` | `refreshSlice3D` | ✅ |
| ContactPoint 检测 | `collision-detect.js`, `probe_sampling.py` | `updateCollisionDetection`, `find_surface_contact` | ✅ |
| 探针脑区条带 | `probe-areas.js`, `probe-area-strip.js` | `useProbeAreaSegments`, `drawProbeAreaStripView` | ✅ |
| 高频率 Depth 查表 | `probe-axis-cache.js`, `/prepare_probe_axis` | `prepareProbeAxis`, `getRegionAtDepth` | ✅ |
| Manual/External 输入 | `probe-input-state.js` | `readProbeInputState`, `toggleProbeInputMode` | ✅ |
| 脑区字典加载 | `app.js` | `autoLoadDictionary` (PapaParse CSV) | ✅ |
| 数据获取层 | `data-fetch.js` | `loadSliceData`, `updateRegionInfo` | ✅ |
| LRU 缓存 | `cache.js` | `setLruCache`, `getLruCache`, `createCachedFetcher` | ✅ |
| UI 文本更新 | `ui-state.js` | `updateTargetPointDisplay`, `updateContactPointText` | ✅ |
| Three.js 场景 | `three-scene.js` | `animate`, `resizeThreeView` | ✅ |
| 后端切片渲染 | `slice_rendering.py` | `render_slice_rgba`, `label_components` | ✅ |
| 静态资源 | `routes/static.py` | 3 个 StaticFiles 挂载 + `/` + `/favicon.ico` | ✅ |

### 第三步：建立调用链和依赖关系

**后端调用链：**

```text
main.py:_bootstrap()
  → load_atlas_volumes()  → 返回 template, annotation ndarray
  → register_slice_routes(app, template, annotation)
      → 闭包内 12 个端点 → core/coord.py + core/slice_rendering.py
  → register_region_routes(app, annotation)
      → 闭包内 4 个端点 → core/probe_sampling.py + core/coord.py
```

**前端调用链（主循环）：**

```text
滑块 input 事件
  → handleManualProbeInput() [probe-input-state.js]
  → scheduleKinematics() [app.js]  (RAF 防抖)
  → updateKinematics() [app.js]
      → readProbeInputState() [probe-input-state.js]
      → computeProbeState() [probe-state.js]
          → computeProbeDirection() → computeTargetPoint() → computeTargetVoxel()
              → getTransformMatrices() [coords.js]
      → applyBrainScale(bl) [brain-model.js]
      → updateProbePose() [probe-model.js]
      → _isProbeOutOfBounds() → _onProbeOutOfBounds() 或继续
      → updateCollisionDetection() [collision-detect.js]
          → fetch /get_surface_contact → 更新 contactPoint 状态 → 更新 3D 标记
      → applyRealtimeAxisLookup() [app.js]
          → prepareProbeAxis() [probe-axis-cache.js]
              → fetch /prepare_probe_axis → getRegionAtDepth() O(1) 查表
          → useProbeAreaSegments() [probe-areas.js]
              → drawProbeAreaStripView() [probe-area-strip.js]
      → refreshSlicePipelineLatest() [app.js]
          → loadSliceData() [data-fetch.js]
              → 三路并行 fetch (gray + annotation + RGBA)
              → useSliceData() [slice-2d.js]
          → refreshSlice3D() [slice-3d.js]
          → drawSliceForPlane() [slice-2d.js]
              → draw2DCanvas() → getBoundarySegmentsForOverlay() (内联)
              → redrawSliceOverlay() → drawScreenLabels() [slice-labels.js]
```

请基于以上调用链，**逐模块验证每个 import / 函数 / 端点是否在真实运行路径上**。

重点检查：

1. JS import 是否真的被调用（不仅是 import，而是后续有函数调用）
2. Python import 是否真的被使用
3. CSS 选择器是否匹配实际 DOM 元素
4. API 端点是否被前端 fetch
5. `__init__.py` 的 re-export 是否真的被外部使用（vs 直接 import 子模块）
6. `createCachedFetcher` 工厂函数是否只有一处使用（`probe-areas.js`）
7. `fetchProbeAreas()` 是否还有调用方（标注为 "Legacy fallback/debug path"）

### 第四步：按类别执行精简

#### 4.1 删除不存在的文件引用

- [CLAUDE.md](../CLAUDE.md) 中删除 `slice-boundary.js`、`slice-contour-path.js`、`region-tree.js` 的条目，更新前端 JS 文件数为实际值
- 确认 `docs/architecture.md` 中前端模块图是否也需要同步更新

#### 4.2 合并过小的 CSS 模块

当前 8 个 CSS 文件，其中 `tokens.css`(40行)、`base.css`(33行)、`layout.css`(52行)、`styles.css`(23行，仅 @import) 非常小。评估是否可以合并：

- `styles.css` 仅是 @import 聚合器 — 保留（index.html 唯一引用）
- `tokens.css` + `base.css` 可考虑合并为 `base.css`
- **风险**：合并 CSS 需确认 `@import` 加载顺序不变，且不破坏级联

#### 4.3 检查 Python re-export 冗余

`backend/core/__init__.py` 大量 re-export，但：

- `main.py` 通过 `from core import HOST, PORT, load_atlas_volumes` 使用
- `routes/slices.py` 直接从 `core.coord` import，不走 `__init__`
- `routes/regions.py` 直接从 `core.probe_sampling` import，不走 `__init__`

建议：简化 `__init__.py`，仅保留 `main.py` 实际使用的 re-export（`HOST`, `PORT`, `load_atlas_volumes`），或者评估是否让 `main.py` 也改为直接 import 子模块从而删除 `__init__.py` 的 re-export 部分。

#### 4.4 检查遗留/废弃代码路径

- `probe-areas.js:fetchProbeAreas()` — 标注为 "Legacy fallback/debug path"，检查是否有任何调用方
- `app.js:ENABLE_SLICE_PREFETCH = false` — 预取代码 (`prefetchAdjacentSlices`, `fetchSliceIntoCache`, `abortPrefetch`) 约 120 行被禁用。决策：保留（优化开关）还是删除（YAGNI）？
- `data/` 中有 9 个 LOD 级别的脑模型 GLB (10um~100um)，但 `app.js` 固定加载 `brain_50um.glb`。其他 8 个文件约 34MB — 是保留（未来可能需要）还是清理？

#### 4.5 删除废弃注释和调试代码

- 搜索 `console.log` 中非必要的调试输出
- 搜索注释掉的代码块（`#` 或 `//` 开头的大段旧实现）
- 搜索 `TODO` 注释并评估是否仍有价值

#### 4.6 合并重复逻辑

- `backend/core/coord.py` 的 `_probe_horizontal_axis` 和 `frontend/js/coords.js` 的 `getProbeSliceAxes` 是相同公式的前后端重复 — **这是必须保留的设计冗余**（前后端独立验证），不要合并
- `render_slice_rgba` (Python) 和 `slice-2d.js:draw2DCanvas` 的前端像素循环是相同逻辑的前后端重复 — **同样是必须保留的**
- 检查是否有**同一端内部**的真正重复（如多处相同的参数校验、相同的 DOM 操作模式）

## 五、不能破坏的核心功能（精简后必须逐项验证）

1. `python -m py_compile backend\*.py backend\core\*.py backend\routes\*.py` 全部通过
2. `node --check frontend\js\*.js` 全部通过
3. `git diff --check` 无警告
4. 后端能正常启动并加载体数据
5. 所有 17 个 API 端点返回正确数据
6. 前端页面能正常加载（无 404、无 JS 报错）
7. 3D 脑模型 + 探针模型正常显示
8. 4 种切面（冠状/矢状/水平/探针）切换正常
9. 模板/脑区图层切换正常
10. 7 个滑块拖动时实时更新
11. ContactPoint 蓝色标记 + 蓝色虚线正确显示
12. 探针脑区条带面板正确渲染
13. Manual/External 输入模式切换正常
14. 2D 切片缩放平移正常
15. 脑区标签正确放置
16. Bregma/CCF 坐标变换精度不变（Pitch=90° 时探针切片 ≈ 冠状切片）

## 六、具体工作方式

请按"小步修改、每步可验证"的方式进行。每轮修改：

1. 说明准备删除/合并什么
2. 说明为什么它是冗余的
3. 说明它被哪些地方引用
4. 说明将如何替代
5. 执行修改
6. 运行 `python -m py_compile` + `node --check` + `git diff --check`
7. 输出本轮修改总结

**不要一次性大面积改十几个文件。**

## 七、删除规则

只有满足以下条件之一才可删除：

1. 全项目搜索无引用（函数、类、变量、CSS 选择器、API 端点）
2. 仅被另一个也标记为冗余的代码引用
3. 是已注释掉的旧实现 / 调试代码 / 临时测试代码
4. 是重复实现，且已有更清晰的实现替代
5. 是文件系统中不存在的文件在文档中的引用

**不确定的先标记为"疑似冗余"，说明风险，不要直接删除。**

## 八、最终交付

1. **精简报告**：删除了哪些文件/函数/代码块，每一项的理由
2. **保留说明**：哪些看似冗余但实际不能删的代码及其原因（特别是前后端重复的坐标变换逻辑）
3. **功能验证清单**：逐项确认核心功能不受影响
4. **风险清单**：哪些代码暂不敢删、为什么、后续如何验证
5. **更新后的 CLAUDE.md**：如果文件结构有变化，同步更新项目结构表

---

**核心原则：不是重写项目，而是把项目中"不产生真实功能价值的代码"删掉。不是为了少代码而少代码，而是在功能完全不变的前提下降低复杂度。任何会影响现有功能的删除都不允许。**
