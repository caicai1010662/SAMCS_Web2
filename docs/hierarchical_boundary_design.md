# 层级化脑区轮廓渲染 - 设计方案与当前状态

> 最后更新：2026-06-28
> 用途：记录层级化轮廓的设计概念及当前实际渲染管线状态

---

## 一、设计概念

利用 Allen CCF v3 本体树的 LCA（最近公共祖先）深度，将脑区边界按解剖层级分类：

```
LCA 深度                       -> 边界层级  -> 视觉权重
LCA = 0 (大脑表面/脑外)        -> surface   -> 最粗 (radius=2)
LCA <= 2 (跨大区，如 Cerebrum) -> coarse    -> 粗线 (radius=1)
LCA <= 5 (中层级)             -> medium    -> 单像素
LCA > 5 (细粒度，同父亚区)      -> fine      -> 单像素
```

核心参数：

| 参数 | 值 | 依据 |
|------|-----|------|
| `COARSE_LCA_MAX` | 2 | Allen CCF v3 中 depth<=2 对应 basic cell groups / cerebrum 等大区 |
| `MEDIUM_LCA_MAX` | 5 | depth 3~5 对应 cortex / thalamus 等亚区 |
| surface radius | 2 | 大脑外轮廓需要最强视觉权重 |

依赖：`region-tree.js`（已实现）、`slice-boundary.js` 中的 `buildHierarchicalBoundaryMasks()`（已实现但未激活）。

## 二、当前实际状态

### 架构

当前渲染管线使用**两套独立的系统**：

**基底图层** — 无轮廓描边。`slice-2d.js` 仅导入 `buildAlphaMask` 用于透明度蒙版。

**覆盖层** — 轮廓描边发生在独立的覆盖层 Canvas 上，通过 `getBoundarySegmentsForOverlay()` 生成线段，再由 `drawBoundarySegments()` 绘制。这是当前唯一生效的轮廓系统。

### 实际规则

```js
function shouldDrawBoundary(a, b) {
    return a !== b && (a > 1 || b > 1);
}
```

| 相邻像素关系 | 画线 |
|-------------|------|
| 脑组织 A vs 脑组织 B（不同 ID） | 是 |
| 脑组织 vs 脑外 | 是 |
| 脑外 vs 脑外 | 否 |
| 相同脑区 ID | 否 |

### 轮廓样式

全部轮廓统一为黑色，不区分层级。2D 大图线宽可调，3D 切片线宽固定 1px。

### 休眠代码

`slice-boundary.js` 中以下函数已实现但从未被调用：

| 函数 | 状态 |
|------|------|
| `buildHierarchicalBoundaryMasks()` | 未调用 |
| `drawDilatedBoundary()` | 未调用 |
| `drawBoundaryPixels()` | 未调用 |

### 与设计方案的差异

设计方案（第一节）采用像素掩码合成方式，在基底图层上直接绘制层级化轮廓。当前实际系统采用线段覆盖层方式，两个系统的架构完全不同。方案的代码虽已实现（`region-tree.js` + `slice-boundary.js` 中的相关函数），但渲染管线从未接入。

## 三、关键文件

| 文件 | 内容 |
|------|------|
| [region-tree.js](../Frontend/js/region-tree.js) | 本体树查询（已实现，活跃） |
| [slice-boundary.js](../Frontend/js/slice-boundary.js) | 边界检测 + 层级掩码（部分休眠） |
| [slice-2d.js](../Frontend/js/slice-2d.js) | 覆盖层轮廓渲染（当前生效） |
| [slice-contour-path.js](../Frontend/js/slice-contour-path.js) | 轮廓路径简化 |
