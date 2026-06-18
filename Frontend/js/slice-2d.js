// =============================================================================
// slice-2d.js — 2D 切片渲染管线
//
// 绘制内容 (按图层顺序):
//   1. 灰度底图 (Nissl 模板)
//   2. 彩色脑区填充 + 轮廓描边 (八邻域边界检测 + 双层抗锯齿叠加)
//   3. 白色十字线定位 + 红色圆点探针标记
//
// 🔧可调: Nissl亮度系数(0.5) / 覆盖层透明度(0.9) / 轮廓颜色/半径
// =============================================================================

import { getSliceGeometry } from './coords.js';
import { getLruCache, setLruCache, SLICE_CACHE_LIMIT } from './cache.js';

// ══════════════════════════════════════════════════════════
// 状态
// ══════════════════════════════════════════════════════════

export let currentSliceData = null;
export let currentAnnotationData = null;
export let showTemplate = true;
export let showOverlay = false;

export let currentBaseImageData = null;
export let currentBaseImageKey = '';

export function setShowTemplate(value) {
    showTemplate = value;
}

export function setShowOverlay(value) {
    showOverlay = value;
}

// ══════════════════════════════════════════════════════════
// 切片缓存管理
// ══════════════════════════════════════════════════════════

export function invalidateBaseLayer() {
    currentBaseImageKey = '';
    currentBaseImageData = null;
}

export function useSliceData(cacheKey, sliceEntry, setState) {
    setState('currentSliceKey', cacheKey);
    setState('lastSliceCoord', sliceEntry.planeCoord);
    currentSliceData = sliceEntry.gray;
    currentAnnotationData = sliceEntry.annotation;
    invalidateBaseLayer();
}

// ══════════════════════════════════════════════════════════
// 绘制调度
// ══════════════════════════════════════════════════════════

let pendingDrawFrame = 0;
let pendingDrawArgs = null;

/**
 * 请求在下一帧重绘 2D 切片 (requestAnimationFrame 去抖)。
 */
export function requestDrawSlice(ap, ml, dv, bl, drawFn, sliceKey) {
    pendingDrawArgs = { ap, ml, dv, bl };
    if (pendingDrawFrame) return;
    pendingDrawFrame = requestAnimationFrame(() => {
        pendingDrawFrame = 0;
        const args = pendingDrawArgs;
        pendingDrawArgs = null;
        if (args) drawFn(args.ap, args.ml, args.dv, args.bl, sliceKey);
    });
}

/**
 * 根据当前体素坐标重绘 2D 切片。
 */
export function draw2DFromCurrentCoords(lastVoxelAP, lastVoxelML, lastVoxelDV,
                                         lastBregmaAP, lastBregmaML, lastBregmaDV, lastBL,
                                         drawFn, sliceKey) {
    if (lastVoxelML < 0 || lastVoxelDV < 0 || lastVoxelAP < 0) return;
    invalidateBaseLayer();
    requestDrawSlice(lastBregmaAP, lastBregmaML, lastBregmaDV, lastBL, drawFn, sliceKey);
}

// ══════════════════════════════════════════════════════════
// 2D Canvas 渲染
// ══════════════════════════════════════════════════════════

/**
 * 混合单个像素: dst = dst*(1-α) + src*α
 */
function blendPixel(imgData, pixelIndex, rgb, alpha) {
    const idx = pixelIndex * 4;
    const inv = 1 - alpha;
    imgData.data[idx]     = imgData.data[idx]     * inv + rgb[0] * alpha;
    imgData.data[idx + 1] = imgData.data[idx + 1] * inv + rgb[1] * alpha;
    imgData.data[idx + 2] = imgData.data[idx + 2] * inv + rgb[2] * alpha;
}

/**
 * 八邻域边界检测: 标记与相邻像素脑区不同的像素。
 */
function buildBoundaryMask8(annotationData, W, H) {
    const total = annotationData.length;
    const boundaryMask = new Uint8Array(total);

    for (let i = 0; i < total; i++) {
        const ri = annotationData[i];
        if (ri <= 1) continue;

        const x = i % W;
        const y = (i / W) | 0;
        let isBoundary = false;

        for (let dy = -1; dy <= 1 && !isBoundary; dy++) {
            const ny = y + dy;
            if (ny < 0 || ny >= H) continue;
            for (let dx = -1; dx <= 1; dx++) {
                if (dx === 0 && dy === 0) continue;
                const nx = x + dx;
                if (nx < 0 || nx >= W) continue;
                if (annotationData[ny * W + nx] !== ri) {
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
 * 膨胀边界: 将边界像素按圆形核扩展 radius 像素。
 */
function drawDilatedBoundary(imgData, boundaryMask, W, H, radius, rgb, alpha) {
    const radiusSq = radius * radius;
    const total = boundaryMask.length;

    for (let i = 0; i < total; i++) {
        if (!boundaryMask[i]) continue;

        const x = i % W;
        const y = (i / W) | 0;
        for (let dy = -radius; dy <= radius; dy++) {
            const ny = y + dy;
            if (ny < 0 || ny >= H) continue;
            for (let dx = -radius; dx <= radius; dx++) {
                if (dx * dx + dy * dy > radiusSq) continue;
                const nx = x + dx;
                if (nx < 0 || nx >= W) continue;
                blendPixel(imgData, ny * W + nx, rgb, alpha);
            }
        }
    }
}

/**
 * 主渲染函数: 将当前切片数据绘制到 2D Canvas。
 *
 * @param {number} W, H - 画布尺寸
 * @param {number} crossX, crossY - 十字线位置
 * @param {CanvasRenderingContext2D} ctx2d - 2D 上下文
 * @param {HTMLElement} sliceStatusEl - 状态文字元素
 * @param {string} currentSliceKey - 当前切片缓存 key
 * @param {Object} brainDict - 脑区字典
 * @param {Function} onBaseImageReady - (imgData, key) => void, 供 3D 切片复用
 */
export function draw2DCanvas(W, H, crossX, crossY, ctx2d, sliceStatusEl,
                               currentSliceKey, brainDict, onBaseImageReady) {
    if (!currentSliceData) return;

    sliceStatusEl.innerText = '';

    const baseImageKey = [
        currentSliceKey, W, H,
        showTemplate ? 1 : 0,
        showOverlay ? 1 : 0,
        0.9.toFixed(3)
    ].join('|');

    if (!currentBaseImageData || currentBaseImageKey !== baseImageKey) {
        const imgData = ctx2d.createImageData(W, H);

        // ---- Pass 1: 灰度底图 + 彩色脑区填充 ----
        for (let i = 0; i < currentSliceData.length; i++) {
            let r = 0, g = 0, b = 0;

            if (showTemplate) {
                let gray = currentSliceData[i] * 0.5;  // 🔧可调: Nissl 亮度系数
                if (gray > 255) gray = 255;
                r = gray; g = gray; b = gray;
            }

            if (showOverlay && currentAnnotationData) {
                const regionIndex = currentAnnotationData[i];
                if (regionIndex > 1) {
                    const info = brainDict[regionIndex];
                    if (info && info.rgb) {
                        if (showTemplate) {
                            r = r * (1 - 0.9) + info.rgb[0] * 0.9;  // 🔧可调: 覆盖层透明度
                            g = g * (1 - 0.9) + info.rgb[1] * 0.9;
                            b = b * (1 - 0.9) + info.rgb[2] * 0.9;
                        } else {
                            r = info.rgb[0] * 0.9;
                            g = info.rgb[1] * 0.9;
                            b = info.rgb[2] * 0.9;
                        }
                    }
                }
            }

            const idx = i * 4;
            imgData.data[idx]     = r;
            imgData.data[idx + 1] = g;
            imgData.data[idx + 2] = b;
            imgData.data[idx + 3] = 255;
        }

        // ---- Pass 2: 轮廓描边 (八邻域边界 + 双层叠加) ----
        if (currentAnnotationData) {
            const boundaryMask = buildBoundaryMask8(currentAnnotationData, W, H);
            // 🔧可调: 轮廓外层 (白, alpha 0.5)
            drawDilatedBoundary(imgData, boundaryMask, W, H, 1, [255, 255, 255], 0.5);
            // 🔧可调: 轮廓内层 (深灰, alpha 0.6)
            drawDilatedBoundary(imgData, boundaryMask, W, H, 1, [32, 32, 32], 0.6);
        }

        ctx2d.putImageData(imgData, 0, 0);

        // 通知 3D 切片模块
        if (onBaseImageReady) onBaseImageReady(imgData, baseImageKey);

        currentBaseImageData = imgData;
        currentBaseImageKey = baseImageKey;
    } else {
        ctx2d.putImageData(currentBaseImageData, 0, 0);
    }

    // ---- 探针十字线 + 红点标记 ----
    ctx2d.strokeStyle = 'rgb(255, 255, 255)';
    ctx2d.lineWidth = 3.5;
    ctx2d.beginPath();
    ctx2d.moveTo(crossX, 0);
    ctx2d.lineTo(crossX, H);
    ctx2d.moveTo(0, crossY);
    ctx2d.lineTo(W, crossY);
    ctx2d.stroke();

    ctx2d.fillStyle = 'red';
    ctx2d.beginPath();
    ctx2d.arc(crossX, crossY, 5, 0, Math.PI * 2);
    ctx2d.fill();
}

/**
 * 按切面类型将切片渲染到 Canvas。
 */
export function drawSliceForPlane(ap, ml, dv, bl, currentPlane, ctx2d, canvas2d,
                                    sliceStatusEl, currentSliceKey, brainDict, onBaseImageReady) {
    if (!currentSliceData) return;

    const { W, H, crossX, crossY } = getSliceGeometry(ap, ml, dv, bl, currentPlane);
    if (canvas2d.width !== W) canvas2d.width = W;
    if (canvas2d.height !== H) canvas2d.height = H;

    draw2DCanvas(W, H, crossX, crossY, ctx2d, sliceStatusEl,
                 currentSliceKey, brainDict, onBaseImageReady);
}
