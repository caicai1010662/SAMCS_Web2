// =============================================================================
// slice-2d.js — 2D 切片渲染管线
//
// 绘制内容 (按图层顺序):
//   1. 灰度底图 (Nissl 模板)
//   2. 彩色脑区填充 + 层级化轮廓描边 (Allen CCF 本体树 LCA 分级)
//   3. 蓝色十字线定位 + 探针覆盖层（蓝色杆+ContactPoint，红色引导虚线）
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

function getDisplayGeometry(W, H, displayTransform) {
    if (displayTransform === 'rotateCW') return { W: H, H: W };
    return { W, H };
}

function transformDisplayPoint(x, y, W, H, displayTransform) {
    if (displayTransform === 'flipX') {
        return { x: W - 1 - x, y };
    }
    if (displayTransform === 'rotateCW') {
        return { x: H - 1 - y, y: x };
    }
    return { x, y };
}

function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
}

function putImageDataForDisplay(ctx, imgData, displayTransform) {
    if (displayTransform === 'none') {
        ctx.putImageData(imgData, 0, 0);
        return;
    }

    if (displayCanvas.width !== imgData.width || displayCanvas.height !== imgData.height) {
        displayCanvas.width = imgData.width;
        displayCanvas.height = imgData.height;
    }
    displayCtx.putImageData(imgData, 0, 0);
    ctx.save();
    const display = getDisplayGeometry(imgData.width, imgData.height, displayTransform);
    ctx.clearRect(0, 0, display.W, display.H);
    ctx.globalCompositeOperation = 'copy';
    if (displayTransform === 'flipX') {
        ctx.translate(imgData.width, 0);
        ctx.scale(-1, 1);
    } else if (displayTransform === 'rotateCW') {
        ctx.translate(imgData.height, 0);
        ctx.rotate(Math.PI / 2);
    }
    ctx.drawImage(displayCanvas, 0, 0);
    ctx.restore();
}

function hasPoint(point) {
    return point && Number.isFinite(point.x) && Number.isFinite(point.y);
}

function strokeOverlayLine(ctx, from, to, style) {
    if (!hasPoint(from) || !hasPoint(to)) return;
    ctx.save();
    ctx.strokeStyle = style.color;
    ctx.lineWidth = style.width;
    ctx.lineCap = style.lineCap || 'round';
    ctx.lineJoin = 'round';
    ctx.setLineDash(style.dash || []);
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(to.x, to.y);
    ctx.stroke();
    ctx.restore();
}

function fillOverlayPoint(ctx, point, radius, fill, stroke = null) {
    if (!hasPoint(point)) return;
    ctx.save();
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.arc(point.x, point.y, radius, 0, Math.PI * 2);
    ctx.fill();
    if (stroke) {
        ctx.strokeStyle = stroke.color;
        ctx.lineWidth = stroke.width;
        ctx.stroke();
    }
    ctx.restore();
}

function drawPositionMarker(ctx, point, radius = 5) {
    fillOverlayPoint(ctx, point, radius, 'rgb(0, 89, 254)', {
        color: 'rgba(255, 255, 255, 0.98)',
        width: 2.5,
    });
}

function drawCrosshair(ctx, point, displayGeom) {
    if (!hasPoint(point)) return;
    ctx.save();
    ctx.strokeStyle = 'rgba(0, 89, 254, 0.92)';
    ctx.lineWidth = 2.0;
    ctx.lineCap = 'round';
    ctx.setLineDash([8, 5]);
    ctx.beginPath();
    ctx.moveTo(point.x, 0);
    ctx.lineTo(point.x, displayGeom.H);
    ctx.moveTo(0, point.y);
    ctx.lineTo(displayGeom.W, point.y);
    ctx.stroke();
    ctx.restore();
}

function drawProbeModelOverlay(ctx, overlay) {
    if (!overlay) return;
    const blue = 'rgba(0, 82, 255, 1.0)';      // 探针杆 + ContactPoint，匹配 3D 0x0052FF
    const red = 'rgba(255, 51, 51, 0.95)';      // 引导虚线红，匹配 3D guideLine

    // 探针杆 — 蓝色实线，平头矩形端点
    strokeOverlayLine(ctx, overlay.shaftTail, overlay.target, {
        color: blue,
        width: 6,
        lineCap: 'butt',
    });

    // 引导虚线 — 红色，针尖沿进针方向向前
    strokeOverlayLine(ctx, overlay.target, overlay.guideEnd, {
        color: red,
        width: 2.0,
        dash: [4, 6],
    });

    if (overlay.contact) {
        // ContactPoint → TargetPoint 蓝色虚线，匹配 3D contactLine
        strokeOverlayLine(ctx, overlay.contact, overlay.target, {
            color: blue,
            width: 2.0,
            dash: [5, 5],
        });
        // ContactPoint 蓝点，匹配 3D contactMarker
        fillOverlayPoint(ctx, overlay.contact, 8, blue);
    }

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
    const displayTransform = renderOptions.displayTransform || 'none';
    const displayCross = transformDisplayPoint(crossX, crossY, W, H, displayTransform);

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

        putImageDataForDisplay(ctx2d, imgData, displayTransform);

        // 通知 3D 切片模块
        if (onBaseImageReady) onBaseImageReady(imgData, baseImageKey);

        currentBaseImageData = imgData;
        currentBaseImageKey = baseImageKey;
    } else {
        putImageDataForDisplay(ctx2d, currentBaseImageData, displayTransform);
        if (onBaseImageReady) onBaseImageReady(currentBaseImageData, baseImageKey);
    }

    // ---- 脑区缩写标签（仅脑区着色模式）----
    if (layerMode === 'annotation' && currentAnnotationData && brainDict && Object.keys(brainDict).length > 0) {
        const focusX = Math.round(clamp(crossX, 0, W - 1));
        const focusY = Math.round(clamp(crossY, 0, H - 1));
        const focusRegionId = currentAnnotationData[focusY * W + focusX] || -1;
        const labels = computeSliceLabels(currentAnnotationData, W, H, brainDict, ctx2d, {
            focusRegionId,
            minArea: 900,
            maxCount: 56,
        });
        drawSliceLabels(ctx2d, labels, { displayTransform, width: W, height: H });
    }

    const displayGeom = getDisplayGeometry(W, H, displayTransform);
    const isProbePlane = renderOptions.currentPlane === 'probe';
    if (!isProbePlane) {
        drawCrosshair(ctx2d, displayCross, displayGeom);
        drawPositionMarker(ctx2d, displayCross, 5);
    }

    drawProbeModelOverlay(ctx2d, renderOptions.probeModelOverlay);
}

/**
 * 按切面类型将切片渲染到 Canvas。
 */
export function drawSliceForPlane(ap, ml, dv, bl, currentPlane, ctx2d, canvas2d,
                                    sliceStatusEl, currentSliceKey, brainDict,
                                    onBaseImageReady, renderOptions = {}) {
    if (!currentSliceData) return;

    const { pitch = 90, rot = 0 } = renderOptions;
    const displayTransform = currentPlane === 'sagittal'
        ? 'flipX'
        : (currentPlane === 'horizontal' ? 'rotateCW' : 'none');
    const viewOptions = {
        ...renderOptions,
        displayTransform,
        currentPlane,
    };
    const { W, H, crossX, crossY } = getSliceGeometry(ap, ml, dv, bl, currentPlane, pitch, rot);
    const displayGeom = getDisplayGeometry(W, H, displayTransform);
    if (canvas2d.width !== displayGeom.W) canvas2d.width = displayGeom.W;
    if (canvas2d.height !== displayGeom.H) canvas2d.height = displayGeom.H;

    draw2DCanvas(W, H, crossX, crossY, ctx2d, sliceStatusEl,
                 currentSliceKey, brainDict, onBaseImageReady, viewOptions);
}
