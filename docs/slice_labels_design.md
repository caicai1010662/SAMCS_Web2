# 2D 切片脑区标签系统  -  现状分析与改进方向

> 目标读者：AI 编程助手
> 用途：理解当前标签系统的实现细节，参照层级化轮廓渲染的成熟方案，提出标签系统的改进设计
> 最后更新：2026-06-26

---

## 一、当前标签系统概述

### 1.1 文件位置

| 文件 | 职责 |
|------|------|
| [slice-labels.js](../Frontend/js/slice-labels.js) | 标签计算 + 绘制 |
| [slice-2d.js](../Frontend/js/slice-2d.js) | 渲染管线，调用标签模块 |
| [slice-boundary.js](../Frontend/js/slice-boundary.js) | **参照对象**：层级化轮廓渲染（成熟方案） |
| [hierarchical_boundary_design.md](hierarchical_boundary_design.md) | **参照对象**：层级化轮廓完整设计文档 |

### 1.2 调用链路

```
slice-2d.js: draw2DCanvas()
  │
  ├- Pass 1: 灰度底图 + 彩色脑区填充
  ├- Pass 2: 层级化轮廓描边 (buildHierarchicalBoundaryMasks + drawBoundaryPixels)
  ├- Pass 3: 标签 (computeSliceLabels + drawSliceLabels)  <- 本系统
  └- Pass 4: 十字线 + 探针覆盖层
```

### 1.3 CSV 数据字段

`structure_tree_safe_2017.csv` 列名（PapaParse 解析后存入 `brainDict[labelIndex]`，其中 `labelIndex = CSV 行号 + 1`）：

```
id, atlas_id, name, acronym, st_level, ontology_id, hemisphere_id,
weight, parent_structure_id, depth, graph_id, graph_order,
structure_id_path, color_hex_triplet, ...
```

前端 `app.js` 额外添加：`row.rgb = [R, G, B]`（从 `color_hex_triplet` 解析）。

**关键发现：`brainDict[regionId].depth` 已可用**，即该脑区在 Allen CCF 本体树中的深度（0=root）。这里的 `regionId` 是 by-index 标注体中的 1-based 行号，不是 Allen 结构 ID。标签系统可以直接使用此字段实现层级区分，无需额外数据加载。

`region-tree.js` 暴露的查询接口：
- `depthMap: Map<labelIndex, depth>`  -  每个脑区的层级深度
- `parentMap: Map<labelIndex, parentLabelIndex>`  -  父节点映射
- `getLCA(a, b): number`  -  两个脑区的最近公共祖先深度

### 1.4 当前算法流程

```
computeSliceLabels(annotationData, W, H, brainDict, ctx)
  │
  ├- Step 1: 八邻域洪水填充
  │    扫描 annotationData 每个像素
  │    对每个未访问的脑区 ID，BFS 提取连通组件 (connected component)
  │    记录: regionId, area, sumX/sumY, minX/maxX/minY/maxY, anchorX/anchorY
  │
  ├- Step 2: 组件过滤 + 字号适配
  │    面积 < LABEL_MIN_AREA_PX (900px) -> 丢弃
  │    三档自适应字号:
  │      - 14px: area >= 3200
  │      - 12px: area >= 1800
  │      - 10px: area >= 900
  │    每档检查: 文本宽度 + 余量 <= bbox 宽度
  │             行高 <= bbox 高度
  │    不满足 -> 尝试下一档 -> 全部不满足 -> 丢弃
  │
  ├- Step 3: 锚点选择 (chooseAnchorForLabel)
  │    遍历组件内所有像素
  │    找"离质心最近，且标签矩形不超出画布边界"的像素
  │    无合法位置 -> 回退到离质心最近的任意像素
  │
  ├- Step 4: 碰撞检测
  │    按 font-size 降序 > area 降序 排序
  │    贪心放置: 与已放置标签不重叠 -> 加入; 重叠 -> 跳过
  │    上限: LABEL_MAX_COUNT = 56
  │
  └- 缓存: WeakMap<annotationData, Map<cacheKey, labels[]>>
```

### 1.4 绘制

```
drawSliceLabels(ctx, labels, options)
  │
  ├- 文本颜色: 红色 (#ff0000)
  ├- 文本对齐: center / middle
  ├- 支持旋转变换: flipX / rotateCW / none
  └- 绘制位置: label.textX, label.textY (组件锚点中心)
```

---

## 二、当前问题

### 2.1 无层级区分

当前所有标签同等对待 -  - 无论是大脑皮层大区（如 Isocortex）还是小核团（如某个丘脑亚核），标签样式完全一致（红色、同优先级）。

对比参照：**层级化轮廓系统**使用 Allen CCF 本体树的 LCA 深度，将边界分为 4 层：
- `surface` (LCA=0): 大脑表面 -> 最粗轮廓
- `coarse` (LCA ≤ 2): 跨大区边界 -> 粗轮廓
- `medium` (LCA ≤ 5): 中层级边界 -> 细轮廓
- `fine` (LCA > 5): 细粒度边界 -> 最细单像素

标签系统没有利用这个已有的 LCA 层级信息来区分标签的重要性或视觉权重。

### 2.2 标签与轮廓无协调

标签和轮廓是两个独立的 Pass，彼此没有协调：
- 标签可能压在轮廓线上，视觉杂乱
- 轮廓系统知道哪些区域是"重要的"，但这个信息没有传递给标签系统
- 同一脑区的标签和轮廓没有关联

### 2.3 标签放置算法简陋

当前算法：
- 贪心排序 + 矩形碰撞检测
- 标签只能放在组件质心附近
- 没有考虑标签之间的视觉关系（如父子脑区的标签是否需要避免遮挡）
- 没有"标签引线"机制 -  - 当标签无法放入组件内部时，没有备选方案

### 2.4 视觉样式单一

- 所有标签统一红色
- 无脑区层级对应的颜色/字号/透明度差异
- 无背景色块（可能在某些底图上可读性差）

### 2.5 缓存 Key 未关联层级信息

当前 cacheKey = `WxH|sparse-acronym-v2|brainDictSize`，不包含 `regionTree` 信息。如果层级化标签方案引入（根据 LCA 深度决定标签样式），需要更新缓存策略。

---

## 三、成熟的参照方案：层级化轮廓系统

[详细设计文档](hierarchical_boundary_design.md)

### 3.1 核心思路

利用 Allen CCF 本体树 (`region-tree.js` 的 `getLCA(a, b)`) 对边界像素分级：

```js
const COARSE_LCA_MAX = 2;
const MEDIUM_LCA_MAX = 5;

// 对每个边界像素:
const lcaDepth = regionTree.getLCA(ri, rj);
if (lcaDepth <= COARSE_LCA_MAX) -> coarse mask
else if (lcaDepth <= MEDIUM_LCA_MAX || hasUnknown) -> medium mask
else -> fine mask

// 绘制由弱到强:
drawBoundaryPixels(imgData, fine,   [0,0,0], 1);    // 最细
drawBoundaryPixels(imgData, medium, [0,0,0], 1);    // 中等
drawDilatedBoundary(imgData, coarse, W, H, 1, ...);  // 膨胀
drawDilatedBoundary(imgData, surface, W, H, 2, ...); // 最粗、最大膨胀
```

### 3.2 标签系统可借鉴的模式

| 轮廓系统 | 标签系统可类比 |
|----------|---------------|
| 每个脑区交界有 LCA 深度 | 每个脑区有 `depth`（在本体树中的深度） |
| 按 LCA 分层绘制边界粗细 | 按 depth 分层决定标签优先级/字号/透明度 |
| surface > coarse > medium > fine | root层 > 大类层 > 中区层 > 小区层 |
| 回退机制：无 regionTree -> 均匀描边 | 回退机制：无 regionTree -> 当前行为 |

### 3.3 关键常量

来自 `region-tree.js` 和 Allen CCF 本体树结构：

```
depth=0   root (brain)              <- 根
depth=1     Basic cell groups       <- 大类 (如 Cerebrum, Cerebellum)
depth=2-3     Subdivision           <- 中区
depth=4-5       Region              <- 小区
depth=6+          Leaf              <- 叶节点 (核团、亚区)
```

---

## 四、改进方向（开放讨论）

以下是可能的改进思路，不强制全部实施：

### 4.1 按脑区层级控制标签显示

- 小视口/缩小时：优先显示高层级脑区标签（depth 小），隐藏叶节点标签
- 放大时：逐步显示更细粒度的标签
- 类似地图的多级缩放标注行为

### 4.2 标签视觉层级

- 层级越高的脑区：字号越大 / 颜色更深 / 透明度更低
- 层级越低的脑区：字号越小 / 颜色更浅 / 或仅缩写
- 可参考轮廓系统的 surface/coarse/medium/fine 四层划分

### 4.3 标签与轮廓联动

- 大区标签放在大区内部（coarse 边界内）
- 小区标签放在小区内部（fine 边界内）
- 避免标签跨越轮廓线

### 4.4 备选方案：标签引线

- 当标签文本放不进组件内部时，在组件外放置标签 + 引线连接
- 常用于地图标注的 leader-line 模式

### 4.5 视觉可配置

- 标签颜色从 brainDict 的 `rgb` 字段派生（与脑区着色一致）
- 标签可带半透明背景色块

---

## 五、约束条件

1. **零破坏**：如果 `regionTree` 未加载，回退到当前均匀标签行为
2. **纯计算**：标签逻辑不涉及 DOM，纯 TypedArray + Canvas 2D 运算
3. **性能**：标签计算已有缓存机制（WeakMap），改动不能使其显著变慢
4. **现有接口不变**：`computeSliceLabels()` 的输入输出签名保持兼容
5. **不与轮廓系统耦合**：标签和轮廓是两个独立 Pass，通过共享 `regionTree` 引用获取层级信息

---

## 六、关键代码引用

| 内容 | 位置 |
|------|------|
| 标签计算入口 | [slice-labels.js:250](../Frontend/js/slice-labels.js#L250) `computeSliceLabels()` |
| 标签绘制 | [slice-labels.js:308](../Frontend/js/slice-labels.js#L308) `drawSliceLabels()` |
| 标签调用点 | [slice-2d.js:334](../Frontend/js/slice-2d.js#L334) |
| 层级化边界检测 | [slice-boundary.js:83](../Frontend/js/slice-boundary.js#L83) `buildHierarchicalBoundaryMasks()` |
| LCA 树查询 | [region-tree.js](../Frontend/js/region-tree.js) `buildRegionTree()` / `getLCA()` |
| 脑区字典结构 | 前端 `app.js` 通过 PapaParse 解析 `/models/structure_tree_safe_2017.csv`，构建 `brainDict: { index: { acronym, name, rgb, depth } }` |
