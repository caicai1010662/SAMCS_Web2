// =============================================================================
// slice-boundary.js  -  脑区标注边界检测与轮廓绘制
//
// 本模块提供两个纯图像数据处理函数，供 slice-2d.js 的渲染管线调用：
//   - buildBoundaryMask8()  -  八邻域扫描检测标注区域边界
//   - drawDilatedBoundary()  -  在边界周围绘制膨胀轮廓（抗锯齿叠加）
//
// 设计原则：零 DOM 依赖，纯 TypedArray 计算，可独立单元测试。
// =============================================================================

/**
 * 在图像数据的单个像素上叠加半透明颜色（alpha 混合）。
 *
 * @param {ImageData} imgData - Canvas ImageData
 * @param {number} pixelIndex - 像素线性索引
 * @param {[number,number,number]} rgb - RGB 颜色分量 (0~255)
 * @param {number} alpha - 透明度 (0~1)
 */
function blendPixel(imgData, pixelIndex, rgb, alpha) {
    const idx = pixelIndex * 4;
    const inv = 1 - alpha;
    imgData.data[idx]     = imgData.data[idx]     * inv + rgb[0] * alpha;
    imgData.data[idx + 1] = imgData.data[idx + 1] * inv + rgb[1] * alpha;
    imgData.data[idx + 2] = imgData.data[idx + 2] * inv + rgb[2] * alpha;
}

/**
 * 八邻域边界检测：扫描标注数据，标记与相邻像素脑区 ID 不同的像素为边界。
 *
 * 算法：对每个像素检查其 8 个邻居，如果任一邻居的脑区 ID 与本像素不同，
 * 则该像素为边界像素。脑外区域 (ID ≤ 1) 不参与边界检测。
 *
 * @param {Uint8Array|Uint16Array|Uint32Array} annotationData - 标注数据（脑区 ID）
 * @param {number} W - 图像宽度 (px)
 * @param {number} H - 图像高度 (px)
 * @returns {Uint8Array} 边界掩码，1=边界，0=非边界，长度 = W × H
 */
export function buildBoundaryMask8(annotationData, W, H) {
    const total = annotationData.length;
    const boundaryMask = new Uint8Array(total);

    for (let i = 0; i < total; i++) {
        const ri = annotationData[i];
        if (ri <= 1) continue;  // 跳过背景和非脑组织

        const x = i % W;
        const y = (i / W) | 0;
        let isBoundary = false;

        // 八邻域扫描
        for (let dy = -1; dy <= 1 && !isBoundary; dy++) {
            const ny = y + dy;
            if (ny < 0 || ny >= H) continue;
            for (let dx = -1; dx <= 1; dx++) {
                if (dx === 0 && dy === 0) continue;
                const nx = x + dx;
                if (nx < 0 || nx >= W) continue;
                if (ri > annotationData[ny * W + nx]) {
                    isBoundary = true;
                    break;
                }
            }
        }

        if (isBoundary) boundaryMask[i] = 1;
    }

    return boundaryMask;
}

/**
 * 层级化边界检测：按 Allen CCF 本体树 LCA 深度将脑区边界分层。
 *
 * 返回的 mask 可重叠；绘制端应先画 medium/coarse，再画 surface，
 * 让大脑表面轮廓获得最高视觉优先级，同时避免吞掉内部边界。
 *
 * @param {Uint8Array|Uint16Array|Uint32Array} annotationData - 标注数据（脑区行索引）
 * @param {number} W - 图像宽度 (px)
 * @param {number} H - 图像高度 (px)
 * @param {{getLCA: (a:number, b:number) => number}} regionTree - buildRegionTree 返回值
 * @returns {{surface: Uint8Array, coarse: Uint8Array, medium: Uint8Array, fine: Uint8Array}}
 */
export function buildHierarchicalBoundaryMasks(annotationData, W, H, regionTree) {
    const COARSE_LCA_MAX = 2;
    const MEDIUM_LCA_MAX = 5;

    const total = annotationData.length;
    const surface = new Uint8Array(total);
    const coarse = new Uint8Array(total);
    const medium = new Uint8Array(total);
    const fine = new Uint8Array(total);

    for (let i = 0; i < total; i++) {
        const ri = annotationData[i];
        if (ri <= 1) continue;

        const x = i % W;
        const y = (i / W) | 0;

        let hasUnknownBoundary = false;
        let minLcaDepth = Infinity;

        for (let dy = -1; dy <= 1; dy++) {
            const ny = y + dy;
            if (ny < 0 || ny >= H) {
                surface[i] = 1;
                continue;
            }

            for (let dx = -1; dx <= 1; dx++) {
                if (dx === 0 && dy === 0) continue;
                const nx = x + dx;
                if (nx < 0 || nx >= W) {
                    surface[i] = 1;
                    continue;
                }

                const rj = annotationData[ny * W + nx];
                if (rj === ri) continue;

                if (rj <= 1) {
                    surface[i] = 1;
                    continue;
                }

                // 与旧算法一致：只标记一个方向，避免相邻两侧同时变粗。
                if (ri <= rj) continue;

                const lcaDepth = regionTree.getLCA(ri, rj);
                if (lcaDepth >= 0) {
                    if (lcaDepth < minLcaDepth) minLcaDepth = lcaDepth;
                } else {
                    hasUnknownBoundary = true;
                }
            }
        }

        if (minLcaDepth <= COARSE_LCA_MAX) {
            coarse[i] = 1;
        } else if (minLcaDepth <= MEDIUM_LCA_MAX || hasUnknownBoundary) {
            // 未知脑区关系保守画成中等边界，避免层级数据缺口导致漏线。
            medium[i] = 1;
        } else if (minLcaDepth < Infinity) {
            fine[i] = 1;
        }
    }

    return { surface, coarse, medium, fine };
}

/**
 * 直接绘制边界 mask 的原始像素，不做膨胀。
 *
 * 用于最细层级边界，保证与 radius=1/2 的膨胀轮廓有清晰粗细差异。
 *
 * @param {ImageData} imgData - 目标图像数据（原地修改）
 * @param {Uint8Array} boundaryMask - 边界掩码
 * @param {[number,number,number]} rgb - 轮廓颜色 (0~255)
 * @param {number} alpha - 轮廓透明度 (0~1)
 */
export function drawBoundaryPixels(imgData, boundaryMask, rgb, alpha) {
    for (let i = 0; i < boundaryMask.length; i++) {
        if (boundaryMask[i]) blendPixel(imgData, i, rgb, alpha);
    }
}

/**
 * 在边界像素周围绘制膨胀轮廓（圆形结构元素）。
 *
 * 对于每个边界像素，以其为中心、radius 为半径绘制圆形区域，
 * 使用 alpha 混合叠加指定颜色。通过叠加两层不同颜色和透明度的轮廓
 * （外层白 + 内层深灰）实现抗锯齿效果。
 *
 * @param {ImageData} imgData - 目标图像数据（原地修改）
 * @param {Uint8Array} boundaryMask - 边界掩码（buildBoundaryMask8 的输出）
 * @param {number} W - 图像宽度 (px)
 * @param {number} H - 图像高度 (px)
 * @param {number} radius - 膨胀半径 (px)
 * @param {[number,number,number]} rgb - 轮廓颜色 (0~255)
 * @param {number} alpha - 轮廓透明度 (0~1)
 */
export function drawDilatedBoundary(imgData, boundaryMask, W, H, radius, rgb, alpha) {
    const radiusSq = radius * radius;
    const total = boundaryMask.length;

    for (let i = 0; i < total; i++) {
        if (!boundaryMask[i]) continue;

        const x = i % W;
        const y = (i / W) | 0;

        // 在圆形邻域内叠加轮廓颜色
        for (let dy = -radius; dy <= radius; dy++) {
            const ny = y + dy;
            if (ny < 0 || ny >= H) continue;
            for (let dx = -radius; dx <= radius; dx++) {
                if (dx * dx + dy * dy > radiusSq) continue;  // 圆形裁剪
                const nx = x + dx;
                if (nx < 0 || nx >= W) continue;
                blendPixel(imgData, ny * W + nx, rgb, alpha);
            }
        }
    }
}

/**
 * 构建切片的透明度蒙版。
 *
 * 算法三步：
 *   1. 从 annotation 数据提取脑区蒙版（ID > 1 = 脑组织）
 *   2. 八邻域扫描提取脑组织外围边界
 *   3. 将边界向外膨胀 dilateRadius 像素，形成"二次轮廓"
 *
 * 膨胀区以内 = 不透明（alpha=255），以外 = 全透明（alpha=0）。
 *
 * @param {Uint8Array|Uint16Array|Uint32Array} annotationData - 标注数据
 * @param {number} W - 图像宽度 (px)
 * @param {number} H - 图像高度 (px)
 * @param {number} dilateRadius - 向外膨胀半径 (px)，默认 15
 * @returns {Uint8Array} 透明度蒙版，1=不透明，0=透明，长度 = W × H
 */
export function buildAlphaMask(annotationData, W, H, dilateRadius = 15) {
    const total = annotationData.length;

    // -- Step 1: 脑区蒙版 (annotation ID > 1 = 脑组织) --
    const brainMask = new Uint8Array(total);
    for (let i = 0; i < total; i++) {
        brainMask[i] = annotationData[i] > 1 ? 1 : 0;
    }

    // -- Step 2: 提取外围边界（脑组织与非脑组织交界）--
    const boundary = new Uint8Array(total);
    for (let i = 0; i < total; i++) {
        if (!brainMask[i]) continue;
        const x = i % W;
        const y = (i / W) | 0;
        let isBoundary = false;
        for (let dy = -1; dy <= 1 && !isBoundary; dy++) {
            const ny = y + dy;
            if (ny < 0 || ny >= H) { isBoundary = true; break; }
            for (let dx = -1; dx <= 1; dx++) {
                if (dx === 0 && dy === 0) continue;
                const nx = x + dx;
                if (nx < 0 || nx >= W) { isBoundary = true; break; }
                if (!brainMask[ny * W + nx]) { isBoundary = true; break; }
            }
        }
        boundary[i] = isBoundary ? 1 : 0;
    }

    // -- Step 3: 边界向外膨胀 -> 透明度蒙版 --
    const alphaMask = new Uint8Array(brainMask);  // 以脑区蒙版为底
    const r2 = dilateRadius * dilateRadius;
    for (let i = 0; i < total; i++) {
        if (!boundary[i]) continue;
        const x = i % W;
        const y = (i / W) | 0;
        for (let dy = -dilateRadius; dy <= dilateRadius; dy++) {
            const ny = y + dy;
            if (ny < 0 || ny >= H) continue;
            for (let dx = -dilateRadius; dx <= dilateRadius; dx++) {
                if (dx * dx + dy * dy > r2) continue;  // 圆形膨胀
                const nx = x + dx;
                if (nx < 0 || nx >= W) continue;
                alphaMask[ny * W + nx] = 1;
            }
        }
    }

    return alphaMask;
}
