# 脑区轮廓系统  -  当前实际状态

> 最后更新：2026-06-27
> 用途：记录当前渲染管线中轮廓描边的实际生效逻辑，供后续重构参考

---

## 一、架构：两套系统，一套死、一套活

### 1.1 基底图层  -  无轮廓

`slice-2d.js` 的 `draw2DCanvas()` 从 `slice-boundary.js` 只导入了 `buildAlphaMask`：

```js
import { buildAlphaMask } from './slice-boundary.js';
```

`buildAlphaMask` **仅用于透明度蒙版**：脑组织外像素设为 `alpha=0`，内部设为 `alpha=255`。基底图像不含任何轮廓描边。

`slice-boundary.js` 中以下三个函数虽然存在，但**从未被调用**，属于死代码：

| 函数 | 用途 | 状态 |
|------|------|------|
| `buildHierarchicalBoundaryMasks()` | 按 LCA 深度生成 surface/coarse/medium/fine 四层边界掩码 | **未调用** |
| `drawDilatedBoundary()` | 在边界周围绘制膨胀轮廓（粗线） | **未调用** |
| `drawBoundaryPixels()` | 直接绘制边界掩码像素（细线） | **未调用** |

### 1.2 覆盖层  -  实际生效的轮廓

轮廓描边实际发生在**独立的覆盖层 Canvas** 上，与基底图像是两层，在 `slice-2d.js#L128-L213` 实现：

```
getBoundarySegmentsForOverlay()  ->  生成线段数组
drawBoundarySegments()           ->  绘制到覆盖层 Canvas
drawBoundaryOverlay()            ->  覆盖层入口
```

---

## 二、实际生效的规则

### 2.1 边界判定

```js
function shouldDrawBoundary(a, b) {
    return a !== b && (a > 1 || b > 1);
}
```

| 相邻像素关系 | 画线？ |
|-------------|--------|
| 脑组织 A vs 脑组织 B（不同 ID） | 是 画线 |
| 脑组织 (ID > 1) vs 脑外 (ID <= 1) | 是 画线 |
| 脑外 vs 脑外 | 否 不画 |
| 相同脑区 ID | 否 不画 |

### 2.2 轮廓样式

- **全部轮廓统一为黑色** (`#000000`)
- **2D 大图**：线宽 `BOUNDARY_SCREEN_WIDTH_PX`，线帽 `square`，线接 `miter`
- **3D 切片**：线宽固定 `1px`
- **不区分层级**：大脑皮层分界、跨大区边界、同父亚区边界、大脑表面  -  全部同样粗细

### 2.3 线段生成方式

扫描每个像素，检查其右侧和下侧邻居。如果 `shouldDrawBoundary` 返回 true，记录一条线段（起点->终点）：

- 与右侧邻居不同 -> 记录竖线段 `(x+1, y) -> (x+1, y+1)`
- 与下侧邻居不同 -> 记录横线段 `(x, y+1) -> (x+1, y+1)`
- 图像边界处 -> 自动记录边界线段

---

## 三、死代码：层级化轮廓系统

`slice-boundary.js` 中的 `buildHierarchicalBoundaryMasks()` 曾实现按 Allen CCF 本体树 LCA 深度分层的边界检测：

```
LCA 深度                      ->  边界层级     ->  绘制方式
LCA = 0 (大脑表面/脑外)       ->  surface     ->  drawDilatedBoundary(radius=2)
LCA ≤ 2 (跨大区，如 Cerebrum) ->  coarse      ->  drawDilatedBoundary(radius=1)
LCA ≤ 5 (中层级)             ->  medium      ->  drawBoundaryPixels
LCA > 5 (细粒度，同父亚区)     ->  fine        ->  drawBoundaryPixels
```

绘制由弱到强：`fine -> medium -> coarse -> surface`，保证大脑表面轮廓获得最高视觉优先级。

这套系统不再被 `slice-2d.js` 调用，但代码完整保留在 `slice-boundary.js` 中。详细设计见 [hierarchical_boundary_design.md](hierarchical_boundary_design.md)。

---

## 四、关键文件

| 文件 | 内容 |
|------|------|
| [slice-2d.js#L128-L213](../Frontend/js/slice-2d.js#L128) | 覆盖层轮廓：`getBoundarySegmentsForOverlay` + `drawBoundarySegments` |
| [slice-2d.js#L207](../Frontend/js/slice-2d.js#L207) | 覆盖层入口：`drawBoundaryOverlay()` |
| [slice-boundary.js#L83](../Frontend/js/slice-boundary.js#L83) | 死代码：`buildHierarchicalBoundaryMasks()` |
| [slice-boundary.js#L182](../Frontend/js/slice-boundary.js#L182) | 死代码：`drawDilatedBoundary()` |
| [slice-boundary.js#L161](../Frontend/js/slice-boundary.js#L161) | 死代码：`drawBoundaryPixels()` |
| [slice-boundary.js#L38](../Frontend/js/slice-boundary.js#L38) | 死代码：`buildBoundaryMask8()`（旧版均匀边界） |
| [hierarchical_boundary_design.md](hierarchical_boundary_design.md) | 层级化轮廓完整设计文档 |

---

## 五、现状结论

当前是一个**平面的、不分层级的轮廓系统**。所有脑区交界处画统一黑色细线。`hierarchical_boundary_design.md` 描述的层级化方案代码完整，但渲染管线已不调用，处于休眠状态。
