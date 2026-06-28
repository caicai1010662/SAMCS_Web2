# 层级化脑区轮廓渲染  -  完整实现方案

> 目标读者：Codex / AI 编程助手
> 用途：硕士论文"脑图谱 Web 可视化"章节的核心算法
> 最后更新：2026-06-25

---

## 一、论文背景与设计动机

### 1.1 当前问题

当前渲染管线（[slice-boundary.js](../Frontend/js/slice-boundary.js) 的 `buildBoundaryMask8`）对所有脑区交界一视同仁 -  - 大脑皮层分区间和小核团间的边界线粗细完全相同。这不符合神经解剖学的层级组织原则。

### 1.2 Allen CCF 本体树

Allen CCF v3 的脑区结构是严格的树形层级：

```
depth=0   root (brain)
depth=1     Basic cell groups
depth=2       Cerebrum
depth=3         Cerebral cortex
depth=4           Isocortex
depth=5             Somatomotor areas
depth=6               SS (primary somatosensory)    <- 同父兄弟 -> 最细线
depth=6               VIS (primary visual)          <- 同父兄弟 -> 最细线
depth=4           Olfactory areas                   <- 不同父 -> 粗线
depth=2       Cerebellum                            <- 完全不同 -> 最粗线
```

本体树数据已在 `Data/structure_tree_safe_2017.csv` 中：

| CSV 字段 | 含义 | 示例 |
|----------|------|------|
| `id` | Allen CCF 结构 ID | 997 |
| `parent_structure_id` | 父节点结构 ID | 500 |
| `depth` | 树深度（0=根） | 6 |
| `st_level` | 结构层级 | 11 |

### 1.3 设计原则

1. **零破坏**：如果 `regionTree` 未加载，回退到当前均匀描边行为
2. **纯计算**：边界检测逻辑不涉及 DOM，纯 TypedArray 运算
3. **论文可写**：每个参数有神经解剖学依据，不是纯视觉调参

---

## 二、架构总览

```
                    app.js (CSV 加载)
                         │
                         ▼
              ┌----------------------┐
              │  region-tree.js  NEW │  buildRegionTree(brainDict)
              │  构建树查询结构       │  -> { parentMap, depthMap, getLCA() }
              └------┬---------------┘
                     │
                     ▼ setRegionTree(tree)
              ┌----------------------┐
              │  slice-boundary.js   │  buildHierarchicalBoundaryMasks()
              │  + buildSurfaceMask  │  -> { surface, coarse, medium, fine }
              │  (保留旧函数不动)     │
              └------┬---------------┘
                     │
                     ▼
              ┌----------------------┐
              │  slice-2d.js         │  Pass 2 替换为三线渲染
              │  import { ...,       │
              │    buildHierarchi... }│
              └----------------------┘
```

**不改动的文件**：`slice-labels.js`、`cache.js`、`probe-area-strip.js`、所有后端文件。

---

## 三、新增模块：`region-tree.js`

### 3.1 文件路径

```
Frontend/js/region-tree.js
```

### 3.2 接口定义

```javascript
/**
 * 从 brainDict 构建脑区本体树查询结构。
 *
 * @param {Object} brainDict  -  { rowIndex: { parent_structure_id, depth, id, ... } }
 *   其中 rowIndex 是 CSV 行号 + 1 的 1-based 标签值，与 annotation 体数据中的值一致。
 *   parent_structure_id 是 Allen CCF 结构 ID (字符串或数字)。
 *   depth 是树深度 (字符串或数字)。
 *   id 是 Allen CCF 结构 ID。
 * @returns {{ parentMap: Map<number, number|null>,
 *             depthMap: Map<number, number>,
 *             getLCA: (idA: number, idB: number) => number }}
 *
 * getLCA 返回值:
 *   -1  无共同祖先（不应出现，防御性返回）
 *   0~N LCA 的 depth 值
 */
export function buildRegionTree(brainDict) { ... }
```

### 3.3 内部实现

```javascript
export function buildRegionTree(brainDict) {
    // -- Step 1: 构建 structure_id -> rowIndex 反向映射 --
    const structureIdToRowIndex = new Map();
    for (const [rowIdxStr, row] of Object.entries(brainDict)) {
        const rowIndex = Number(rowIdxStr);
        const sid = Number(row.id);
        if (!isNaN(sid)) {
            structureIdToRowIndex.set(sid, rowIndex);
        }
    }

    // -- Step 2: 构建 parentMap 和 depthMap --
    const parentMap = new Map();   // rowIndex -> parentRowIndex | null
    const depthMap = new Map();    // rowIndex -> depth (number)

    for (const [rowIdxStr, row] of Object.entries(brainDict)) {
        const rowIndex = Number(rowIdxStr);
        const depth = Number(row.depth);
        depthMap.set(rowIndex, isNaN(depth) ? -1 : depth);

        const parentSid = Number(row.parent_structure_id);
        if (!isNaN(parentSid) && structureIdToRowIndex.has(parentSid)) {
            parentMap.set(rowIndex, structureIdToRowIndex.get(parentSid));
        } else {
            parentMap.set(rowIndex, null);  // 根节点
        }
    }

    // -- Step 3: LCA 查询 (带缓存) --
    const lcaCache = new Map();  // "minId,maxId" -> lcaDepth

    function getLCA(rowIdxA, rowIdxB) {
        if (rowIdxA === rowIdxB) return depthMap.get(rowIdxA) ?? -1;

        // 标准化 key（小 ID 在前）
        const cacheKey = rowIdxA < rowIdxB
            ? `${rowIdxA},${rowIdxB}`
            : `${rowIdxB},${rowIdxA}`;
        if (lcaCache.has(cacheKey)) return lcaCache.get(cacheKey);

        // Walk ancestors of A
        const ancestorsA = new Set();
        let current = rowIdxA;
        let safety = 0;
        while (current !== null && current !== undefined && safety < 50) {
            ancestorsA.add(current);
            current = parentMap.get(current);
            safety++;
        }

        // Walk ancestors of B, find first in A's set
        current = rowIdxB;
        safety = 0;
        while (current !== null && current !== undefined && safety < 50) {
            if (ancestorsA.has(current)) {
                const depth = depthMap.get(current) ?? -1;
                lcaCache.set(cacheKey, depth);
                return depth;
            }
            current = parentMap.get(current);
            safety++;
        }

        lcaCache.set(cacheKey, -1);
        return -1;
    }

    return { parentMap, depthMap, getLCA };
}
```

### 3.4 论文要点

- 时间复杂度：构建 O(R)，R ≈ 2000（脑区记录数）
- LCA 查询：O(D)，D ≤ 15（树最大深度），带缓存后均摊 O(1)
- 空间复杂度：O(R) + O(Q)，Q = 唯一脑区对数量（单切片通常 < 500）

---

## 四、修改模块：`slice-boundary.js`

### 4.1 现状

- `buildBoundaryMask8`（line 38-69）：有向单侧边界检测，返回 `Uint8Array`
- `drawDilatedBoundary`（line 86-108）：圆形膨胀描边
- `buildAlphaMask`（line 126-175）：透明度蒙版

**保留以上全部函数不动**，新增一个函数。

### 4.2 新增函数：`buildHierarchicalBoundaryMasks`

```javascript
/**
 * 层级化边界检测：按 Allen CCF 本体树的 LCA 深度将边界分为三级。
 *
 * 算法：
 *   对每个脑组织像素，检查八邻域。如果邻居属于不同脑区：
 *     - 邻居为背景 (ID ≤ 1) -> surface（大脑表面轮廓）
 *     - 邻居为其他脑区 -> 查询 LCA 深度，按阈值分 coarse / medium / fine
 *
 * 分级阈值（基于 Allen CCF v3 树深度 0~12）：
 *   LCA depth ≤ COARSE_LCA_MAX  -> coarse（不同脑部大区）
 *   LCA depth ≤ MEDIUM_LCA_MAX -> medium（同大区不同亚区）
 *   LCA depth >  MEDIUM_LCA_MAX -> fine（同亚区不同小核团，单像素边线）
 *
 * @param {Uint8Array|Uint16Array|Uint32Array} annotationData - 标注数据
 * @param {number} W - 图像宽度 (px)
 * @param {number} H - 图像高度 (px)
 * @param {Object} regionTree - buildRegionTree 的返回值
 * @returns {{ surface: Uint8Array, coarse: Uint8Array, medium: Uint8Array }}
 */
export function buildHierarchicalBoundaryMasks(annotationData, W, H, regionTree) {
    // 分级阈值  -  论文核心参数
    const COARSE_LCA_MAX = 2;    // LCA depth ≤ 2 -> 粗边界
    const MEDIUM_LCA_MAX = 5;    // LCA depth 3~5 -> 中边界
                                  // LCA depth ≥ 6 -> 细边界（单像素绘制）

    const total = annotationData.length;
    const surface = new Uint8Array(total);
    const coarse  = new Uint8Array(total);
    const medium  = new Uint8Array(total);
    const fine    = new Uint8Array(total);

    for (let i = 0; i < total; i++) {
        const ri = annotationData[i];
        if (ri <= 1) continue;  // 跳过背景

        const x = i % W;
        const y = (i / W) | 0;

        let isSurface = false;
        let minLcaDepth = Infinity;

        // 八邻域扫描
        for (let dy = -1; dy <= 1; dy++) {
            const ny = y + dy;
            if (ny < 0 || ny >= H) { isSurface = true; continue; }
            for (let dx = -1; dx <= 1; dx++) {
                if (dx === 0 && dy === 0) continue;
                const nx = x + dx;
                if (nx < 0 || nx >= W) { isSurface = true; continue; }

                const rj = annotationData[ny * W + nx];

                if (rj === ri) continue;        // 同一脑区，跳过
                if (rj <= 1) {
                    isSurface = true;            // 邻背景
                    continue;
                }

                // rj 是不同脑区，查 LCA
                // 有向单侧：只在 ri > rj 时检测，避免双边标记
                if (ri > rj) {
                    const lcaDepth = regionTree.getLCA(ri, rj);
                    if (lcaDepth >= 0 && lcaDepth < minLcaDepth) {
                        minLcaDepth = lcaDepth;
                    }
                }
            }
        }

        // -- 按优先级分级：surface > coarse > medium > fine --
        if (isSurface) {
            surface[i] = 1;
        } else if (minLcaDepth <= COARSE_LCA_MAX) {
            coarse[i] = 1;
        } else if (minLcaDepth <= MEDIUM_LCA_MAX) {
            medium[i] = 1;
        } else if (minLcaDepth < Infinity) {
            fine[i] = 1;
        }
    }

    return { surface, coarse, medium, fine };
}
```

### 4.3 新增函数：`buildSurfaceMask`

```javascript
/**
 * 提取大脑表面轮廓（脑组织与背景的交界）。
 * 比 buildHierarchicalBoundaryMasks 更轻量，仅用于不需要层级分类时。
 *
 * @param {Uint8Array|Uint16Array|Uint32Array} annotationData
 * @param {number} W
 * @param {number} H
 * @returns {Uint8Array} 表面边界掩码
 */
export function buildSurfaceMask(annotationData, W, H) {
    const total = annotationData.length;
    const mask = new Uint8Array(total);

    for (let i = 0; i < total; i++) {
        const ri = annotationData[i];
        if (ri <= 1) continue;

        const x = i % W;
        const y = (i / W) | 0;
        let hit = false;

        for (let dy = -1; dy <= 1 && !hit; dy++) {
            const ny = y + dy;
            if (ny < 0 || ny >= H) { hit = true; break; }
            for (let dx = -1; dx <= 1; dx++) {
                if (dx === 0 && dy === 0) continue;
                const nx = x + dx;
                if (nx < 0 || nx >= W) { hit = true; break; }
                if (annotationData[ny * W + nx] <= 1) { hit = true; break; }
            }
        }

        mask[i] = hit ? 1 : 0;
    }

    return mask;
}
```

### 4.4 导出清单更新

```javascript
// slice-boundary.js 末尾的导出保持不变，新增两个

export { buildBoundaryMask8, drawDilatedBoundary, buildAlphaMask,
         buildHierarchicalBoundaryMasks, buildSurfaceMask };
```

但实际上 ES Module 的 export 已经是逐个 `export function` 的方式，所以新增函数只需加 `export` 前缀即可，无需集中导出块。

---

## 五、修改模块：`slice-2d.js`

### 5.1 import 更新 (line 14)

```javascript
// 旧
import { buildBoundaryMask8, drawDilatedBoundary, buildAlphaMask } from './slice-boundary.js';

// 新
import {
    buildBoundaryMask8, drawDilatedBoundary, buildAlphaMask,
    buildHierarchicalBoundaryMasks
} from './slice-boundary.js';
```

### 5.2 模块级 regionTree 存取

在 `slice-2d.js` 顶部（约 line 27 附近，状态区之后）添加：

```javascript
// -- 层级化边界渲染 --
let _regionTree = null;

/**
 * 设置脑区本体树引用（由 app.js 在 CSV 加载后调用一次）。
 * 设为 null 可回退到均匀边界模式。
 */
export function setRegionTree(tree) {
    _regionTree = tree;
    invalidateBaseLayer();  // 触发重绘，使用新模式
}
```

### 5.3 Pass 2 替换 (line 169-176)

```javascript
// ------ 旧代码  -  删除 ------
// if (currentAnnotationData) {
//     const boundaryMask = buildBoundaryMask8(currentAnnotationData, W, H);
//     drawDilatedBoundary(imgData, boundaryMask, W, H, 1, [0, 0, 0], 1);
// }

// ------ 新代码 ------
if (currentAnnotationData) {
    if (_regionTree) {
        // -- 层级化三层轮廓描边 --
        const { surface, coarse, medium, fine } = buildHierarchicalBoundaryMasks(
            currentAnnotationData, W, H, _regionTree
        );

        // [可调]可调: 小脑区细边界 (fine)  -  原始单像素黑线
        drawBoundaryPixels(imgData, fine, [0, 0, 0], 1);
        // [可调]可调: 跨亚区边界 (medium)  -  原始单像素黑线
        drawBoundaryPixels(imgData, medium, [0, 0, 0], 1);
        // [可调]可调: 跨大区边界 (coarse)  -  radius=1 黑线
        drawDilatedBoundary(imgData, coarse,  W, H, 1, [0, 0, 0], 1);
        // [可调]可调: 大脑表面  -  radius=2 黑线
        drawDilatedBoundary(imgData, surface, W, H, 2, [0, 0, 0], 1);

    } else {
        // -- 回退：均匀边界模式 --
        const boundaryMask = buildBoundaryMask8(currentAnnotationData, W, H);
        drawDilatedBoundary(imgData, boundaryMask, W, H, 1, [0, 0, 0], 1);
    }
}
```

### 5.4 baseImageKey 扩展 (line 107-112)

将 `_regionTree` 的存在性纳入缓存 key，确保层级树更新后缓存失效：

```javascript
const baseImageKey = [
    currentSliceKey, W, H,
    layerMode,
    0.9.toFixed(3),
    _regionTree ? 'hier' : 'flat'  // NEW: 层级模式标记
].join('|');
```

### 5.5 文件头注释更新 (line 1-10)

```
//   2. 彩色脑区填充 + 层级化轮廓描边 (Allen CCF 本体树 LCA 分级)
```

---

## 六、修改模块：`app.js`

### 6.1 import 新增 (约 line 33)

```javascript
import { buildRegionTree } from './region-tree.js';
import { setRegionTree } from './slice-2d.js';
```

### 6.2 CSV 加载完成后构建 tree (约 line 125)

```javascript
// 旧
brainDict[index] = row;
// ...
console.log('Brain dictionary loaded:', Object.keys(brainDict).length, 'records');

// 新增三行
const regionTree = buildRegionTree(brainDict);
setRegionTree(regionTree);
console.log('Region tree built:', regionTree.parentMap.size, 'nodes');
```

完整上下文（line 114-128）：

```javascript
complete: function (results) {
    results.data.forEach((row, index) => {
        if (row.color_hex_triplet) {
            row.rgb = [
                parseInt(row.color_hex_triplet.substring(0, 2), 16) || 0,
                parseInt(row.color_hex_triplet.substring(2, 4), 16) || 0,
                parseInt(row.color_hex_triplet.substring(4, 6), 16) || 0,
            ];
        }
        brainDict[index] = row;
    });
    console.log('Brain dictionary loaded:', Object.keys(brainDict).length, 'records');

    // -- NEW: 构建本体树并注入渲染管线 --
    const regionTree = buildRegionTree(brainDict);
    setRegionTree(regionTree);
    console.log('Region tree built:', regionTree.parentMap.size, 'nodes');

    invalidateBaseLayer();
    updateKinematics();
},
```

### 6.3 不需要改动的位置

- `getCurrentSliceRenderOptions`：不需要改，`regionTree` 通过模块级 `setRegionTree` 注入
- 所有 `drawSliceForPlane` / `draw2DFromCurrentCoords` 调用点：不需要改

---

## 七、参数总表

### 7.1 边界分级阈值

| 常量 | 位置 | 建议值 | 含义 |
|------|------|--------|------|
| `COARSE_LCA_MAX` | `slice-boundary.js`:`buildHierarchicalBoundaryMasks` | **2** | LCA depth ≤ 2 -> 粗边界 |
| `MEDIUM_LCA_MAX` | 同上 | **5** | LCA depth 3~5 -> 中边界 |

论文参数选取依据：
- Allen CCF v3 的深度 0~2 对应"basic cell groups / cerebrum / cerebellum"等脑部大区
- 深度 3~5 对应"cortex / thalamus / hippocampus"等亚区
- 深度 6+ 对应"SS / VIS / CA1 / CA2"等具体分区

### 7.2 三层描边参数

| 层级 | 绘制方式 | color | alpha | 视觉 |
|------|--------|-------|-------|------|
| `surface` | radius=2 | `[0,0,0]` | 1 | 大脑外轮廓  -  最粗黑线 |
| `coarse` | radius=1 | `[0,0,0]` | 1 | 跨大区  -  中等黑线 |
| `medium` | 原始边界像素 | `[0,0,0]` | 1 | 跨亚区  -  单像素黑线 |
| `fine` | 原始边界像素 | `[0,0,0]` | 1 | 小脑区  -  单像素黑线 |

### 7.3 论文可自行调节的 knob

所有参数集中在一处，方便调参实验和论文截图对比：

- `COARSE_LCA_MAX`：增大 -> 更多粗线，减小 -> 更少粗线
- `MEDIUM_LCA_MAX`：增大 -> 更多中线，减小 -> 更多 fine（单像素细线）
- 每层的绘制方式 / `radius`：独立控制视觉权重；颜色统一为不透明黑色

---

## 八、数据流

```
┌-----------------------------------------------------------------┐
│ 启动时（一次）                                                    │
│                                                                   │
│   PapaParse 加载 CSV                                              │
│        │                                                          │
│        ▼                                                          │
│   brainDict = { 0: {id, parent_structure_id, depth, rgb, ...},    │
│                 1: {...}, ... }                                   │
│        │                                                          │
│        ▼                                                          │
│   buildRegionTree(brainDict)                                      │
│        │                                                          │
│        ├- structureIdToRowIndex: Map<AllenID, rowIndex>           │
│        ├- parentMap: Map<rowIndex, parentRowIndex|null>           │
│        ├- depthMap:  Map<rowIndex, depth>                         │
│        └- getLCA(rowIdxA, rowIdxB) -> lcaDepth                    │
│        │                                                          │
│        ▼                                                          │
│   setRegionTree(regionTree)  -> 存入 slice-2d.js 模块变量          │
│                                                                   │
├-----------------------------------------------------------------┤
│ 每次切片渲染（高频）                                               │
│                                                                   │
│   draw2DCanvas()                                                  │
│        │                                                          │
│        ├- Pass 1: 灰度底图 + 脑区着色（不变）                      │
│        │                                                          │
│        ├- Pass 2:                                                 │
│        │    if _regionTree:                                       │
│        │      {surface, coarse, medium, fine} =                   │
│        │        buildHierarchicalBoundaryMasks(annData, W, H, tree)│
│        │         │                                                │
│        │         │ 对每个像素:                                     │
│        │         │   遍历八邻域                                    │
│        │         │     if 邻背景 -> surface                        │
│        │         │     if 邻不同脑区 + ri>rj -> getLCA(ri, rj)     │
│        │         │        -> 按阈值分 coarse/medium/fine           │
│        │         │                                                │
│        │      drawBoundaryPixels(fine)                            │
│        │      drawBoundaryPixels(medium)                          │
│        │      drawDilatedBoundary(coarse,  radius=1, ...)         │
│        │      drawDilatedBoundary(surface, radius=2, ...)         │
│        │                                                          │
│        │    else:                                                 │
│        │      旧均匀边界（回退）                                   │
│        │                                                          │
│        └- Pass 3: 标注 + 十字线 + 探针叠加（不变）                │
└-----------------------------------------------------------------┘
```

---

## 九、实现检查清单

按顺序逐项完成，每项完成后打 [完成]：

### Phase 1：新建 region-tree.js

- [ ] 创建 `Frontend/js/region-tree.js`
- [ ] 实现 `buildRegionTree(brainDict)`
- [ ] 内部构建 `structureIdToRowIndex` Map
- [ ] 内部构建 `parentMap` 和 `depthMap`
- [ ] 实现 `getLCA(rowIdxA, rowIdxB)` 含缓存
- [ ] 处理边界：`parent_structure_id` 为空、`depth` 为 NaN、`id` 不存在
- [ ] 安全循环上限 `safety < 50` 防止死循环
- [ ] `node --check Frontend/js/region-tree.js` 通过

### Phase 2：扩展 slice-boundary.js

- [ ] 新增 `buildHierarchicalBoundaryMasks(annotationData, W, H, regionTree)`
- [ ] 采用有向单侧检测（`ri > rj`），与 `buildBoundaryMask8` 一致
- [ ] surface（邻背景）优先级最高
- [ ] coarse / medium 按 LCA 阈值分级
- [ ] fine（LCA depth ≥ 6）写入 fine mask，并绘制为单像素黑线
- [ ] 未知 LCA 关系回退为 medium，避免漏画边界
- [ ] 保留原 `buildBoundaryMask8`、`drawDilatedBoundary`、`buildAlphaMask` 不动
- [ ] 可选：新增 `buildSurfaceMask()` 轻量级函数（论文对比用）
- [ ] `node --check Frontend/js/slice-boundary.js` 通过

### Phase 3：修改 slice-2d.js

- [ ] import 新增 `buildHierarchicalBoundaryMasks`
- [ ] 添加 `_regionTree` 模块变量 + `setRegionTree()` 导出函数
- [ ] Pass 2 替换为 `if (_regionTree)` 双分支
- [ ] `baseImageKey` 加入 `_regionTree ? 'hier' : 'flat'`
- [ ] 文件头注释更新
- [ ] `node --check Frontend/js/slice-2d.js` 通过

### Phase 4：修改 app.js

- [ ] import `buildRegionTree` from `region-tree.js`
- [ ] import `setRegionTree` from `slice-2d.js`
- [ ] 在 CSV `complete` 回调中：`brainDict` 构建完成 -> 调用 `buildRegionTree` -> 调用 `setRegionTree`
- [ ] `node --check Frontend/js/app.js` 通过

### Phase 5：验证

- [ ] `python Backend/main.py` 启动后端
- [ ] 浏览器打开 `http://127.0.0.1:8000`
- [ ] 切换 冠状/矢状/水平 三个切面，确认均有渲染
- [ ] 打开脑区着色，确认：所有脑区轮廓为不透明黑色，并仅通过线宽区分层级
- [ ] 关闭 `_regionTree`（设为 null），确认回退到均匀边界
- [ ] 乱码扫描 `rg "鈥|灏|鑴|锛|涓" --glob "*.js"` 零命中
- [ ] `git diff --check` 无 whitespace 问题

---

## 十、论文章节写作要点

实现完成后，论文"脑区轮廓渲染"章节可包含以下内容：

### 10.1 可写的算法描述

1. **问题定义**：在彩色脑区填充图中，需要边界线来区分相邻脑区
2. **朴素方案**：八邻域双向边界检测 + 均匀描边
3. **改进动机**：Allen CCF 脑区呈树形层级，扁平化边界丧失解剖学结构信息
4. **层级化方案**：
   - 利用 Allen CCF 本体树的 LCA（最低公共祖先）深度量化脑区间"解剖距离"
   - 将边界按 LCA 深度分为三级
   - 大脑表面独立为最高优先级
5. **伪代码**：`buildHierarchicalBoundaryMasks` 算法流程
6. **复杂度分析**：O(N) 单次扫描 + LCA 查询均摊 O(1)

### 10.2 可放的对比图

| 对比维度 | 图 A（旧） | 图 B（新） |
|----------|-----------|-----------|
| 全图 | 均匀边界 | 层级化边界 |
| 皮层区放大 | 所有线一样粗 | 同父分区无线，跨区细线 |
| 脑表面 | 灰线 | 粗黑线 |
| 皮层 vs 丘脑 | 细灰线 | 中等黑线 |
| 皮层 vs 小脑 | 细灰线 | 更明显黑线 |

### 10.3 论文中的参数解释

每一个魔数都需要给出"为什么是这个值"：

- `COARSE_LCA_MAX = 2`：Allen CCF v3 中 depth ≤ 2 的节点对应 basic cell groups / cerebrum / cerebellum / brain stem 等脑部大区
- `MEDIUM_LCA_MAX = 5`：depth 3~5 对应 cerebral cortex / thalamus / hypothalamus 等亚区
- `surface radius = 2`：大脑外轮廓是最宏观的结构边界，需要最强的视觉权重

### 10.4 论文中的局限性与未来工作

- LCA 深度阈值基于 Allen CCF v3 的经验设定，对其他图谱可能需要重新校准
- 边界线宽参数通过视觉评估确定，未做定量心理学实验
- 未来可扩展为基于 ontology 层级编号（`st_level`）的自适应阈值

---

## 附录 A：坐标系与数据结构速查

### annotation 体数据

- 文件：`annotation_volume_10um_by_index.npy`
- 值域：行索引（1-based），对应 `brainDict` 的 key
- 特殊值：0 = 脑外，1 = 纤维束/脑室（视为非脑组织）
- 切片形状：冠状 (ML×DV)、矢状 (AP×DV)、水平 (AP×ML)

### brainDict 结构

```javascript
brainDict = {
    0: {                          // <- CSV 行号 = annotation 体数据中的值
        id: "997",                // Allen CCF 结构 ID
        parent_structure_id: "500",
        depth: "6",
        name: "Primary somatosensory area",
        acronym: "SS",
        rgb: [0, 128, 0],         // 由前端从 color_hex_triplet 解析
        color_hex_triplet: "008000",
    },
    // ...
}
```

### regionTree 结构

```javascript
regionTree = {
    parentMap: Map { 0->null, 1->0, 2->0, 3->1, ... },
    depthMap:  Map { 0->0, 1->1, 2->1, 3->2, ... },
    getLCA: (rowA, rowB) => lcaDepth,
}
```

---

## 附录 B：完整调用链（不改部分供参考）

```
app.js: loadBrainDictionary()
  -> PapaParse complete: brainDict[index] = row
  -> buildRegionTree(brainDict)               <- NEW
  -> setRegionTree(regionTree)                <- NEW
  -> invalidateBaseLayer()
  -> updateKinematics()
       -> computeProbeState()
       -> fetchSlice2D()
            -> useSliceData()
       -> drawSliceForPlane()
            -> draw2DCanvas()
                 -> buildAlphaMask()
                 -> Pass 1: 灰度模板或脑区着色
                 -> Pass 2: buildHierarchicalBoundaryMasks() <- NEW
                       -> drawBoundaryPixels(fine)
                       -> drawBoundaryPixels(medium)
                       -> drawDilatedBoundary(coarse)
                       -> drawDilatedBoundary(surface)
                 -> Pass 3: labels + crosshair + probe
```

---

## 附录 B：当前实际状态

> 最后更新：2026-06-27
> 本附录记录当前渲染管线中轮廓描边的实际生效逻辑，与上述设计方案对照。

### B.1 架构：两套系统，一套休眠、一套运行

**基底图层 — 无轮廓**

`slice-2d.js` 的 `draw2DCanvas()` 从 `slice-boundary.js` 仅导入 `buildAlphaMask`：

```js
import { buildAlphaMask } from './slice-boundary.js';
```

`buildAlphaMask` 仅用于透明度蒙版：脑组织外像素设为 `alpha=0`，内部设为 `alpha=255`。基底图像不含任何轮廓描边。

`slice-boundary.js` 中以下三个函数虽然存在，但从未被调用：

| 函数 | 用途 | 状态 |
|------|------|------|
| `buildHierarchicalBoundaryMasks()` | 按 LCA 深度生成四层边界掩码 | 未调用 |
| `drawDilatedBoundary()` | 在边界周围绘制膨胀轮廓 | 未调用 |
| `drawBoundaryPixels()` | 直接绘制边界掩码像素 | 未调用 |

**覆盖层 — 实际生效的轮廓**

轮廓描边实际发生在独立的覆盖层 Canvas 上，通过 `slice-2d.js` 中的 `getBoundarySegmentsForOverlay()` 生成线段数组，再由 `drawBoundarySegments()` 和 `drawBoundaryOverlay()` 绘制。

### B.2 实际生效的规则

边界判定逻辑：

```js
function shouldDrawBoundary(a, b) {
    return a !== b && (a > 1 || b > 1);
}
```

| 相邻像素关系 | 画线？ |
|-------------|--------|
| 脑组织 A vs 脑组织 B（不同 ID） | 是 |
| 脑组织 (ID > 1) vs 脑外 (ID <= 1) | 是 |
| 脑外 vs 脑外 | 否 |
| 相同脑区 ID | 否 |

轮廓样式：全部轮廓统一为黑色，不区分层级——大脑皮层分界、跨大区边界、同父亚区边界、大脑表面均同样粗细。2D 大图线宽可调，3D 切片线宽固定 1px。

### B.3 死代码：层级化轮廓系统

`slice-boundary.js` 中的 `buildHierarchicalBoundaryMasks()` 曾实现按 Allen CCF 本体树 LCA 深度分层的边界检测：

```
LCA 深度                       -> 边界层级  -> 绘制方式
LCA = 0 (大脑表面/脑外)        -> surface   -> drawDilatedBoundary(radius=2)
LCA <= 2 (跨大区)             -> coarse    -> drawDilatedBoundary(radius=1)
LCA <= 5 (中层级)             -> medium    -> drawBoundaryPixels
LCA > 5 (细粒度，同父亚区)      -> fine      -> drawBoundaryPixels
```

绘制由弱到强：fine -> medium -> coarse -> surface，保证大脑表面轮廓获得最高视觉优先级。这套系统代码完整保留在 `slice-boundary.js` 中，但渲染管线已不调用，处于休眠状态。

### B.4 现状结论

当前是一个平面的、不分层级的轮廓系统。所有脑区交界处画统一黑色细线。上述设计方案代码完整，但尚未激活。
