# 2D 切片标签设计

> 最后更新：2026-06-30  
> 目标：标签位置只从当前 Allen annotation 切片计算。

## 原则

脑区标签只是 UI 注释层。它不改变 annotation 像素、atlas 颜色、轮廓、采样逻辑或脑区身份。

每一个可见标签都必须能追溯到当前 annotation 切片中的一个连通分量。标签矩形只有通过同一连通分量校验后才能绘制。

## 模式

标签根据缩放自动切换：

| 模式 | 触发条件 | 目的 |
| --- | --- | --- |
| `clean` | `zoom < 2` | 只显示少量高置信标签，宁可少标也不误标 |
| `dense` | `zoom >= 2` | 高倍查看时显示更多标签，但仍禁止跨脑区放置 |

v1 不新增 UI 开关。后续可以扩展为 `Labels: Clean / Dense / Off`。

## 数据流

```text
loadSliceData()
  -> 获取灰度切片 + annotation 切片
  -> 延迟获取标签连通域
       /get_slice_label_components
       /get_probe_slice_label_components
  -> applySliceEnhancements()
  -> drawScreenLabels()
  -> computeSliceLabels(annotationData, components, labelMode)
  -> overlay canvas text
```

后端 `backend/core/slice_rendering.py:label_components()` 只返回连通域元数据：

- `regionId`
- `area`
- `sumX`、`sumY`
- `minX`、`maxX`、`minY`、`maxY`
- `anchorX`、`anchorY`

前端在放置标签前，会从 `annotationData` 重建精确的连通分量 mask。

## 安全锚点

对每个标签候选：

1. 从后端 anchor 出发，用 BFS 重建当前连通分量 mask。
2. 计算近似的到边界距离。
3. 优先尝试离边界更远的候选 anchor。
4. 使用统一 atlas 标签字体构建文本矩形。
5. 只有当矩形内部 5x5 采样点仍全部位于同一连通分量内时，才接受该标签。

这样可以避免弯曲、环形、狭长或互相缠绕的脑区出现“标签 A 放到脑区 B 里”的误标。

## 统一字体

切片内所有脑区标签使用同一套 atlas 风格字体：

- 字体：`10px Arial, Helvetica, sans-serif`
- 字重：normal
- 颜色：黑色
- padding：用于矩形适配检查的固定小 padding

Clean 和 Dense 模式不改变字号或字重。它们只通过面积阈值和最大数量改变标签密度。

focus region 仍有优先级，但也必须通过连通分量矩形校验。如果统一字号的标签矩形放不下，就丢弃该标签，而不是强行误标。

## 布局

通过安全锚点校验后，候选标签按以下规则排序：

1. focus region 优先。
2. Allen ontology 层级更浅者优先。
3. 连通分量面积更大者优先。

最终使用固定间距的贪心碰撞避让。碰撞避让只在已经安全的标签之间选择，不会把标签移出所属连通分量。

## 验收标准

- Template 模式不显示脑区标签。
- Annotation 模式低倍使用 `clean`。
- Annotation 模式高倍使用 `dense`。
- 交互过程中隐藏标签，停止后再显示。
- 标签矩形采样点必须全部位于同一个 annotation 连通分量内。
- 同一 regionId 的多个不连通分量独立处理。
- 小或狭窄的脑区可以不显示标签；这优先于错误标注。
