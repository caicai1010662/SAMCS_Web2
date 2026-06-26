// =============================================================================
// slice-2d.js — 2D 切片渲染管线
//
// 绘制内容 (按图层顺序):
//   1. 灰度底图 (Nissl 模板)
//   2. 彩色脑区填充 + 层级化轮廓描边 (Allen CCF 本体树 LCA 分级)
//   3. 白色十字线定位 + 红色圆点探针标记
//
// 🔧可调: Nissl亮度系数(0.5) / 覆盖层透明度(0.9) / 轮廓颜色/半径
// =============================================================================

import { getSliceGeometry } from './coords.js';
import { getLruCache, setLruCache, SLICE_CACHE_LIMIT } from './cache.js';
import {
    buildBoundaryMask8, drawDilatedBoundary, buildAlphaMask,
    buildHierarchicalBoundaryMasks, drawBoundaryPixels,
} from './slice-boundary.js';
import { computeSliceLabels, drawSliceLabels } from './slice-labels.js';

// ══════════════════════════════════════════════════════════
// 状态
// ══════════════════════════════════════════════════════════

export let currentSliceData = null;
export let currentAnnotationData = null;
export let layerMode = 'template';

export let currentBaseImageData = null;
export let currentBaseImageKey = '';

let regionTree = null;

export function setLayerMode(mode) {
    layerMode = mode === 'annotation' ? 'annotation' : 'template';
    invalidateBaseLayer();
}

export function setRegionTree(tree) {
    regionTree = tree || null;
    invalidateBaseLayer();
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
const displayCanvas = document.createElement('canvas');
const displayCtx = displayCanvas.getContext('2d');

function putImageDataForDisplay(ctx, imgData, flipX) {
    if (!flipX) {
        ctx.putImageData(imgData, 0, 0);
        return;
    }

    if (displayCanvas.width !== imgData.width || displayCanvas.height !== imgData.height) {
        displayCanvas.width = imgData.width;
        displayCanvas.height = imgData.height;
    }
    displayCtx.putImageData(imgData, 0, 0);
    ctx.save();
    ctx.clearRect(0, 0, imgData.width, imgData.height);
    ctx.globalCompositeOperation = 'copy';
    ctx.translate(imgData.width, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(displayCanvas, 0, 0);
    ctx.restore();
}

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
                               currentSliceKey, brainDict, onBaseImageReady, renderOptions = {}) {
    if (!currentSliceData) return;

    sliceStatusEl.innerText = '';
    const flipX = !!renderOptions.flipX;
    const displayCrossX = flipX ? W - 1 - crossX : crossX;

    const baseImageKey = [
        currentSliceKey, W, H,
        layerMode,
        0.9.toFixed(3),
        regionTree ? 'hier' : 'flat'
    ].join('|');

    if (!currentBaseImageData || currentBaseImageKey !== baseImageKey) {
        // ══ 构建透明度蒙版：基于 annotation 提取脑区边界并向外膨胀 ══
        //   🔧可调: dilateRadius = 膨胀半径 (px)，二次轮廓超出脑边界的距离
        const alphaMask = currentAnnotationData
            ? buildAlphaMask(currentAnnotationData, W, H, 1)
            : null;

        const imgData = ctx2d.createImageData(W, H);

        // ---- Pass 1: 灰度底图 + 彩色脑区填充 ----
        for (let i = 0; i < currentSliceData.length; i++) {
            // ── 透明度判断（独立于灰度/脑区着色模式）──
            const isBrain = alphaMask ? alphaMask[i] === 1 : true;
            if (!isBrain) {
                const idx = i * 4;
                imgData.data[idx]     = 0;
                imgData.data[idx + 1] = 0;
                imgData.data[idx + 2] = 0;
                imgData.data[idx + 3] = 0;
                continue;
            }

            let r = 0, g = 0, b = 0;

            if (layerMode === 'template') {
                let gray = currentSliceData[i] * 0.7;  // 🔧可调: Nissl 亮度系数
                if (gray > 255) gray = 255;
                r = gray; g = gray; b = gray;
            } else if (layerMode === 'annotation' && currentAnnotationData) {
                const regionIndex = currentAnnotationData[i];
                if (regionIndex > 1) {
                    const info = brainDict[regionIndex];
                    if (info && info.rgb) {
                        r = info.rgb[0] * 0.9;  // 🔧可调: 脑区着色亮度系数
                        g = info.rgb[1] * 0.9;
                        b = info.rgb[2] * 0.9;
                    }
                }
            }

            const idx = i * 4;
            imgData.data[idx]     = r;
            imgData.data[idx + 1] = g;
            imgData.data[idx + 2] = b;
            imgData.data[idx + 3] = 255;
        }

        // ---- Pass 2: 轮廓描边 (层级化优先，旧算法回退) ----
        if (currentAnnotationData) {
            if (regionTree) {
                const { surface, coarse, medium, fine } = buildHierarchicalBoundaryMasks(
                    currentAnnotationData, W, H, regionTree,
                );

                // 由弱到强绘制：内部细边界 → 中边界 → 跨大区边界 → 大脑表面。
                drawBoundaryPixels(imgData, fine, [0, 0, 0], 1);
                drawBoundaryPixels(imgData, medium, [0, 0, 0], 1);
                drawDilatedBoundary(imgData, coarse, W, H, 1, [0, 0, 0], 1);
                drawDilatedBoundary(imgData, surface, W, H, 2, [0, 0, 0], 1);
            } else {
                const boundaryMask = buildBoundaryMask8(currentAnnotationData, W, H);
                // 🔧可调: 回退模式黑色双层轮廓
                drawDilatedBoundary(imgData, boundaryMask, W, H, 1, [0, 0, 0], 1);
            }
        }

        putImageDataForDisplay(ctx2d, imgData, flipX);

        // 通知 3D 切片模块
        if (onBaseImageReady) onBaseImageReady(imgData, baseImageKey);

        currentBaseImageData = imgData;
        currentBaseImageKey = baseImageKey;
    } else {
        putImageDataForDisplay(ctx2d, currentBaseImageData, flipX);
        if (onBaseImageReady) onBaseImageReady(currentBaseImageData, baseImageKey);
    }

    // ---- 探针十字线 + 红点标记 ----
    if (currentAnnotationData && brainDict && Object.keys(brainDict).length > 0) {
        const labels = computeSliceLabels(currentAnnotationData, W, H, brainDict, ctx2d);
        drawSliceLabels(ctx2d, labels, { flipX, width: W });
    }

    if (renderOptions.probeOverlay) {
        const { entry, target } = renderOptions.probeOverlay;
        ctx2d.save();
        ctx2d.strokeStyle = 'rgba(0, 68, 255, 0.95)';
        ctx2d.fillStyle = 'rgba(0, 68, 255, 0.95)';
        ctx2d.lineWidth = 4;
        ctx2d.lineCap = 'round';
        ctx2d.setLineDash([8, 5]);
        // 电极入点 → TargetPoint 蓝虚线
        ctx2d.beginPath();
        ctx2d.moveTo(entry.x, entry.y);
        ctx2d.lineTo(target.x, target.y);
        ctx2d.stroke();
        // 电极入点蓝色实心圆
        ctx2d.setLineDash([]);
        ctx2d.beginPath();
        ctx2d.arc(entry.x, entry.y, 4, 0, Math.PI * 2);
        ctx2d.fill();
        ctx2d.restore();
    }

    if (renderOptions.contactTargetOverlay) {
        const { entry: contact, target } = renderOptions.contactTargetOverlay;
        ctx2d.save();
        ctx2d.strokeStyle = 'rgba(45, 97, 255, 0.95)';
        ctx2d.lineWidth = 3;
        ctx2d.lineCap = 'round';
        ctx2d.setLineDash([8, 5]);
        ctx2d.beginPath();
        ctx2d.moveTo(contact.x, contact.y);
        ctx2d.lineTo(target.x, target.y);
        ctx2d.stroke();
        ctx2d.restore();
    }

    // 探针尖端十字线 — 蓝色虚线
    ctx2d.strokeStyle = 'rgb(0, 89, 254)';
    ctx2d.lineWidth = 2.0;
    ctx2d.setLineDash([8, 5]);
    ctx2d.beginPath();
    ctx2d.moveTo(displayCrossX, 0);
    ctx2d.lineTo(displayCrossX, H);
    ctx2d.moveTo(0, crossY);
    ctx2d.lineTo(W, crossY);
    ctx2d.stroke();
    ctx2d.setLineDash([]);

    // 探针尖端圆点 — 蓝色实心
    ctx2d.fillStyle = 'rgb(0, 89, 254)';
    ctx2d.beginPath();
    ctx2d.arc(displayCrossX, crossY, 5, 0, Math.PI * 2);
    ctx2d.fill();
}

/**
 * 按切面类型将切片渲染到 Canvas。
 */
export function drawSliceForPlane(ap, ml, dv, bl, currentPlane, ctx2d, canvas2d,
                                    sliceStatusEl, currentSliceKey, brainDict,
                                    onBaseImageReady, renderOptions = {}) {
    if (!currentSliceData) return;

    const { pitch = 90, rot = 0 } = renderOptions;
    const viewOptions = {
        ...renderOptions,
        flipX: currentPlane === 'sagittal',
    };
    const { W, H, crossX, crossY } = getSliceGeometry(ap, ml, dv, bl, currentPlane, pitch, rot);
    if (canvas2d.width !== W) canvas2d.width = W;
    if (canvas2d.height !== H) canvas2d.height = H;

    draw2DCanvas(W, H, crossX, crossY, ctx2d, sliceStatusEl,
                 currentSliceKey, brainDict, onBaseImageReady, viewOptions);
}
