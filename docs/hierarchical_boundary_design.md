# 脑区轮廓绘制 - 当前原则与实现

> 最后更新：2026-06-29
> 当前策略：完全遵从 annotation 切片数据，不做平滑、路径简化、本体树分层或视觉补造。

## 一、第一性原则

脑区轮廓只来自 annotation 切片中相邻像素的标签差异：

```js
function shouldDrawBoundary(a, b) {
    return a !== b && (a > 1 || b > 1);
}
```

规则：

| 相邻像素关系 | 是否画线 |
| --- | --- |
| 脑区 A vs 脑区 B，不同 ID | 是 |
| 脑组织 vs 脑外/背景 | 是 |
| 脑外/背景 vs 脑外/背景 | 否 |
| 相同 annotation ID | 否 |

这里不判断 `surface / coarse / medium / fine`，不使用 Allen ontology 的 LCA 深度，也不根据缩放级别隐藏某些层级。annotation 中是什么边界，界面就显示什么边界。

## 二、当前绘制流程

```text
currentAnnotationData
  -> getBoundarySegmentsForOverlay()
  -> 扫描右邻居和下邻居
  -> annotation ID 不同则生成一条像素边界线段
  -> drawBoundarySegments()
  -> Canvas overlay 绘制黑色 1px 方头直角线
```

关键文件：

| 文件 | 当前职责 |
| --- | --- |
| `Frontend/js/slice-2d.js` | 当前唯一生效的 2D/3D 切片轮廓绘制管线 |
| `Backend/core/slice_rendering.py` | 只负责 RGBA 渲染和标签锚点，不再提供 contour API |
| `Frontend/js/slice-labels.js` | 只负责文字标签放置，不影响 annotation 或轮廓 |

## 三、样式

所有脑区轮廓使用统一样式：

```js
const BOUNDARY_STYLE = { width: 1 };
```

绘制属性：

```js
ctx.strokeStyle = '#000000';
ctx.lineWidth = 1;
ctx.lineCap = 'square';
ctx.lineJoin = 'miter';
```

设计目的：

- 不用不同线宽表达层级。
- 不加白色 halo。
- 不做圆角。
- 不做路径平滑。
- 保留 annotation 像素边界的台阶、直角和离散形态。

## 四、明确不做的操作

| 操作 | 状态 | 原因 |
| --- | --- | --- |
| LCA 分层 | 不做 | 轮廓应忠实 annotation，不引入本体树解释 |
| surface/coarse/medium/fine 视觉差异 | 不做 | 所有 annotation 边界同等表达 |
| 按 zoom 隐藏 medium/fine | 不做 | 不因视图状态改变 annotation 边界完整性 |
| 线段拼接成连续路径 | 不做 | 会改变原始像素边界表达 |
| RDP 简化 | 不做 | 会丢失 annotation 的离散几何细节 |
| 圆角/平滑/halo | 不做 | 避免美化造成非 atlas 原貌 |
| 前端请求 `/get_slice_contours` | 已下线 | 轮廓直接由已加载 annotationData 得到 |

## 五、已清理的历史遗留

以下旧能力已经从项目中移除，避免被误用为科研轮廓依据：

- `Frontend/js/region-tree.js`
- `Frontend/js/slice-contour-path.js`
- `Frontend/js/slice-boundary.js`
- 后端 `/get_slice_contours`
- 后端 `/get_probe_slice_contours`
- 后端 `build_contour_paths()` 及 LCA/RDP 相关逻辑

当前产品判断是：**轮廓显示以 annotation 邻接关系为准，宁可保留像素级台阶和斑点，也不做视觉修饰。**
