# 2D 切片脑区标签系统 - 当前状态

> 最后更新：2026-06-28
> 用途：记录标签系统的实际实现细节，供维护参考

---

## 一、调用链路

```
slice-2d.js: draw2DCanvas()
  -> computeSliceLabels(annotationData, W, H, brainDict, ctx)   [slice-labels.js]
  -> drawSliceLabels(ctx, labels, options)                      [slice-labels.js]
```

## 二、算法流程

```
computeSliceLabels()
  ├- Step 1: 八邻域 BFS 洪水填充
  │    提取每个脑区 ID 的连通分量
  │    记录: regionId, area, sumX/sumY, minX/maxX/minY/maxY, anchorX/anchorY
  │
  ├- Step 2: 分量过滤 + 字号适配
  │    面积 < LABEL_MIN_AREA_PX (900px) -> 丢弃
  │    三档字号: 14px(area>=3200) / 12px(area>=1800) / 10px(area>=900)
  │    每档检查文本是否超出 bbox -> 不满足则降档 -> 全不满足则丢弃
  │
  ├- Step 3: 锚点选择
  │    选取离质心最近且标签不超出画布边界的像素
  │
  ├- Step 4: 碰撞避免
  │    按字号降序 -> 贪心放置，与已放标签重叠则跳过
  │    上限: LABEL_MAX_COUNT = 56
  │
  └- 缓存: WeakMap<annotationData, Map<cacheKey, labels[]>>
      cacheKey = "WxH|sparse-acronym-v2|brainDictSize"
```

## 三、绘制

- 文本颜色: 红色 (`#ff0000`)
- 文本对齐: center / middle
- 支持旋转变换: flipX / rotateCW / none

## 四、已知局限

1. 所有标签同等对待，无层级区分（未利用 `brainDict[id].depth` 和 `region-tree.js`）
2. 标签与轮廓独立渲染，无协调
3. 贪心放置，无引线机制，标签只能放在质心附近
4. 样式单一（统一红色）

## 五、关键代码

| 内容 | 位置 |
|------|------|
| 标签计算入口 | [slice-labels.js](../Frontend/js/slice-labels.js) `computeSliceLabels()` |
| 标签绘制 | [slice-labels.js](../Frontend/js/slice-labels.js) `drawSliceLabels()` |
| 标签调用点 | [slice-2d.js](../Frontend/js/slice-2d.js) |
| 脑区字典 | 前端 `app.js` 通过 PapaParse 解析 `/models/structure_tree_safe_2017.csv` |
| 层级化轮廓参照 | [hierarchical_boundary_design.md](hierarchical_boundary_design.md) |
