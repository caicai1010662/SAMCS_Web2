// =============================================================================
// slice-2d.js  -  2D 切片渲染管线
//
// 绘制内容 (按图层顺序):
//   1. 灰度底图 (Nissl 模板)
//   2. 彩色脑区填充 + 均匀轮廓描边（覆盖层黑色细线，详见 docs/boundary_current_state.md）
//   3. 蓝色十字线定位 + 探针覆盖层（蓝色杆+ContactPoint，红色引导虚线）
//
// [可调]可调: Nissl亮度系数(0.5) / 覆盖层透明度(0.9) / 轮廓颜色/半径
// =============================================================================

import { getSliceGeometry } from './coords.js';
import { getLruCache, setLruCache, SLICE_CACHE_LIMIT } from './cache.js';
import { buildAlphaMask } from './slice-boundary.js';
import { buildContourPathLayers } from './slice-contour-path.js';
import { computeSliceLabels } from './slice-labels.js';
import { getSliceViewportState, sliceToScreenPoint } from './slice-viewport.js';

// ----------------------------------------------------------
// 状态
// ----------------------------------------------------------

export let currentSliceData = null;
export let currentAnnotationData = null;
let currentSliceEntryKey = '';
let currentRenderedRgba = null;
let currentRenderedRgbaMode = '';
let currentContourPathLayers = null;
let currentLabelComponents = null;
export let layerMode = 'template';

export let currentBaseImageData = null;
export let currentBaseImageKey = '';

let regionTree = null;
let currentOverlayState = null;
let currentBoundarySegmentKey = '';
let currentBoundarySegments = null;
let boundaryCanvas = null;
let boundaryCtx = null;
let currentBoundaryCanvasKey = '';
let currentSlice3DImageData = null;
let currentSlice3DImageKey = '';

export function setLayerMode(mode) {
    layerMode = mode === 'annotation' ? 'annotation' : 'template';
    invalidateBaseLayer();
}

export function setRegionTree(tree) {
    regionTree = tree || null;
    invalidateBaseLayer();
}

// ----------------------------------------------------------
// 切片缓存管理
// ----------------------------------------------------------

export function invalidateBaseLayer() {
    currentBaseImageKey = '';
    currentBaseImageData = null;
    currentBoundarySegmentKey = '';
    currentBoundarySegments = null;
    invalidateBoundaryLayer();
    currentSlice3DImageKey = '';
    currentSlice3DImageData = null;
}

export function invalidateBoundaryLayer() {
    currentBoundaryCanvasKey = '';
}

export function setBoundaryCanvas(canvas) {
    boundaryCanvas = canvas || null;
    if (boundaryCanvas) boundaryCanvas.style.transform = 'none';
    boundaryCtx = boundaryCanvas
        ? boundaryCanvas.getContext('2d', { alpha: true })
        : null;
    invalidateBoundaryLayer();
}

export function useSliceData(cacheKey, sliceEntry, setState) {
    currentSliceEntryKey = cacheKey;
    setState('currentSliceKey', cacheKey);
    setState('lastSliceCoord', sliceEntry.planeCoord);
    currentSliceData = sliceEntry.gray;
    currentAnnotationData = sliceEntry.annotation;
    currentRenderedRgba = sliceEntry.rgba || null;
    currentRenderedRgbaMode = sliceEntry.rgbaMode || '';
    currentContourPathLayers = sliceEntry.contours || null;
    currentLabelComponents = sliceEntry.labelComponents || null;
    invalidateBaseLayer();
}

export function applySliceEnhancements(cacheKey, enhancements = {}) {
    if (cacheKey !== currentSliceEntryKey) return false;

    const detail = {
        cacheKey,
        baseChanged: false,
        contoursChanged: false,
        labelsChanged: false,
    };

    if (enhancements.rgba) {
        currentRenderedRgba = enhancements.rgba;
        detail.baseChanged = true;
    }
    if (enhancements.rgbaMode) currentRenderedRgbaMode = enhancements.rgbaMode;
    if (enhancements.contours) {
        currentContourPathLayers = enhancements.contours;
        invalidateBoundaryLayer();
        currentSlice3DImageKey = '';
        currentSlice3DImageData = null;
        detail.contoursChanged = true;
    }
    if (enhancements.labelComponents) {
        currentLabelComponents = enhancements.labelComponents;
        detail.labelsChanged = true;
    }

    if (detail.baseChanged) invalidateBaseLayer();
    window.dispatchEvent(new CustomEvent('sliceEnhancementsReady', { detail }));
    return true;
}

// ----------------------------------------------------------
// 绘制调度
// ----------------------------------------------------------

let pendingDrawFrame = 0;
let pendingDrawArgs = null;
const displayCanvas = document.createElement('canvas');
const displayCtx = displayCanvas.getContext('2d', { willReadFrequently: true });
const textureCanvas = document.createElement('canvas');
const textureCtx = textureCanvas.getContext('2d', { willReadFrequently: true });
const BOUNDARY_COARSE_LCA_MAX = 2;
const BOUNDARY_MEDIUM_LCA_MAX = 5;
const BOUNDARY_MEDIUM_MIN_ZOOM = 1.35;
const BOUNDARY_FINE_MIN_ZOOM = 4;
const BOUNDARY_LAYERS = ['fine', 'medium', 'coarse', 'surface'];
const BOUNDARY_SCREEN_STYLES = {
    fine: { width: 0.6 },
    medium: { width: 0.85 },
    coarse: { width: 1.25, haloWidth: 2.4 },
    surface: { width: 1.8, haloWidth: 3.2 },
};
const BOUNDARY_RAW_STYLES = {
    fine: { width: 1 },
    medium: { width: 0.85 },
    coarse: { width: 1 },
    surface: { width: 1.5 },
};
const ATLAS_VOXEL_SIZE_UM = 10;
const BOUNDARY_QUANTIZATION_ERROR_VOXELS = 0.5;
const BOUNDARY_PATH_TOLERANCE_ATLAS = BOUNDARY_QUANTIZATION_ERROR_VOXELS;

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

function transformDisplayCoord(x, y, W, H, displayTransform) {
    if (displayTransform === 'flipX') {
        return { x: W - x, y };
    }
    if (displayTransform === 'rotateCW') {
        return { x: H - y, y: x };
    }
    return { x, y };
}

function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
}

function pointToScreen(point) {
    if (!hasPoint(point)) return null;
    return sliceToScreenPoint(point.x, point.y);
}

function ensureOverlayCanvas(overlayCanvas) {
    if (!overlayCanvas || !overlayCanvas.parentElement) return null;
    const rect = overlayCanvas.parentElement.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const cssW = Math.max(1, Math.round(rect.width));
    const cssH = Math.max(1, Math.round(rect.height));
    const pixelW = Math.max(1, Math.round(cssW * dpr));
    const pixelH = Math.max(1, Math.round(cssH * dpr));
    if (overlayCanvas.width !== pixelW || overlayCanvas.height !== pixelH) {
        overlayCanvas.width = pixelW;
        overlayCanvas.height = pixelH;
    }
    overlayCanvas.style.width = `${cssW}px`;
    overlayCanvas.style.height = `${cssH}px`;
    return { cssW, cssH, dpr };
}

function createBoundaryBuckets() {
    return {
        surface: [],
        coarse: [],
        medium: [],
        fine: [],
    };
}

function boundaryLayerForPair(a, b) {
    if (a === b || (a <= 1 && b <= 1)) return null;
    if (a <= 1 || b <= 1) return 'surface';
    if (!regionTree || typeof regionTree.getLCA !== 'function') return 'medium';

    const lcaDepth = regionTree.getLCA(a, b);
    if (lcaDepth < 0) return 'medium';
    if (lcaDepth <= BOUNDARY_COARSE_LCA_MAX) return 'coarse';
    if (lcaDepth <= BOUNDARY_MEDIUM_LCA_MAX) return 'medium';
    return 'fine';
}

function pushBoundarySegment(buckets, layer, x1, y1, x2, y2) {
    if (!layer) return;
    buckets[layer].push(x1, y1, x2, y2);
}

function getBoundarySegmentsForOverlay(annotationData, W, H, sliceKey) {
    if (!annotationData) return null;
    const key = [
        sliceKey || 'slice',
        W, H,
        regionTree ? 'hierarchical-screen-segments-v1' : 'fallback-screen-segments-v1',
    ].join('|');
    if (currentBoundarySegments && currentBoundarySegmentKey === key) return currentBoundarySegments;

    const buckets = createBoundaryBuckets();
    for (let y = 0; y < H; y++) {
        const rowOffset = y * W;
        for (let x = 0; x < W; x++) {
            const index = rowOffset + x;
            const regionId = annotationData[index];
            if (regionId <= 1) continue;

            if (x === 0) pushBoundarySegment(buckets, 'surface', x, y, x, y + 1);
            else if (annotationData[index - 1] <= 1) pushBoundarySegment(buckets, 'surface', x, y, x, y + 1);
            if (y === 0) pushBoundarySegment(buckets, 'surface', x, y, x + 1, y);
            else if (annotationData[index - W] <= 1) pushBoundarySegment(buckets, 'surface', x, y, x + 1, y);
            if (x === W - 1) {
                pushBoundarySegment(buckets, 'surface', x + 1, y, x + 1, y + 1);
            } else {
                const rightLayer = boundaryLayerForPair(regionId, annotationData[index + 1]);
                pushBoundarySegment(buckets, rightLayer, x + 1, y, x + 1, y + 1);
            }
            if (y === H - 1) {
                pushBoundarySegment(buckets, 'surface', x, y + 1, x + 1, y + 1);
            } else {
                const bottomLayer = boundaryLayerForPair(regionId, annotationData[index + W]);
                pushBoundarySegment(buckets, bottomLayer, x, y + 1, x + 1, y + 1);
            }
        }
    }

    currentBoundarySegmentKey = key;
    currentBoundarySegments = Object.fromEntries(
        Object.entries(buckets).map(([layer, segments]) => [layer, new Float32Array(segments)]),
    );
    return currentBoundarySegments;
}

function shouldDrawBoundaryLayer(layer, isRaw = false) {
    if (layer === 'surface' || layer === 'coarse') return true;
    const viewport = getSliceViewportState();
    if (viewport.isInteracting) return false;
    const zoom = Math.max(1, viewport.zoom || 1);
    if (layer === 'medium') return zoom >= BOUNDARY_MEDIUM_MIN_ZOOM;
    if (layer === 'fine') return zoom >= BOUNDARY_FINE_MIN_ZOOM;
    return true;
}

function getBoundaryRawStyle(layer, scaleOverride = null) {
    const viewport = getSliceViewportState();
    const scale = Math.max(0.05, scaleOverride ?? viewport.scale ?? 1);
    const screenStyle = BOUNDARY_SCREEN_STYLES[layer] || BOUNDARY_RAW_STYLES[layer];
    const width = Math.max(1, screenStyle.width / scale);
    const haloWidth = screenStyle.haloWidth
        ? Math.max(width, screenStyle.haloWidth / scale)
        : 0;
    return { width, haloWidth };
}

function drawBoundarySegmentLayer(ctx, segments, W, H, displayTransform, style) {
    if (!segments || segments.length === 0) return;
    ctx.save();
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = style.width;
    ctx.lineCap = 'square';
    ctx.lineJoin = 'miter';
    ctx.beginPath();
    for (let i = 0; i < segments.length; i += 4) {
        const p1 = transformDisplayCoord(segments[i], segments[i + 1], W, H, displayTransform);
        const p2 = transformDisplayCoord(segments[i + 2], segments[i + 3], W, H, displayTransform);
        const s1 = sliceToScreenPoint(p1.x, p1.y);
        const s2 = sliceToScreenPoint(p2.x, p2.y);
        ctx.moveTo(s1.x, s1.y);
        ctx.lineTo(s2.x, s2.y);
    }
    ctx.stroke();
    ctx.restore();
}

function drawBoundarySegments(ctx, segmentLayers, W, H, displayTransform) {
    if (!segmentLayers) return;
    for (const layer of BOUNDARY_LAYERS) {
        if (!shouldDrawBoundaryLayer(layer)) continue;
        drawBoundarySegmentLayer(
            ctx, segmentLayers[layer], W, H, displayTransform,
            BOUNDARY_SCREEN_STYLES[layer],
        );
    }
}

function getBoundaryPathToleranceAtlas() {
    return BOUNDARY_PATH_TOLERANCE_ATLAS;
}

function drawContinuousBoundaryPath(ctx, path, W, H, displayTransform) {
    const points = path.points;
    if (!points || points.length < 4) return;
    const count = points.length / 2;
    const toScreen = (index) => {
        const rawIndex = index * 2;
        const displayPoint = transformDisplayCoord(
            points[rawIndex], points[rawIndex + 1], W, H, displayTransform,
        );
        return sliceToScreenPoint(displayPoint.x, displayPoint.y);
    };

    const first = toScreen(0);
    ctx.moveTo(first.x, first.y);
    for (let i = 1; i < count; i++) {
        const point = toScreen(i);
        ctx.lineTo(point.x, point.y);
    }
    if (path.closed) ctx.closePath();
}

function drawBoundaryPathLayer(ctx, paths, W, H, displayTransform, style) {
    if (!paths || paths.length === 0) return;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    for (const path of paths) {
        drawContinuousBoundaryPath(ctx, path, W, H, displayTransform);
    }
    if (style.haloWidth && style.haloWidth > style.width) {
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
        ctx.lineWidth = style.haloWidth;
        ctx.stroke();
    }
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = style.width;
    ctx.stroke();
    ctx.restore();
}

function drawBoundaryPaths(ctx, pathLayers, W, H, displayTransform) {
    if (!pathLayers) return false;
    let drewAny = false;
    for (const layer of BOUNDARY_LAYERS) {
        if (!shouldDrawBoundaryLayer(layer)) continue;
        const paths = pathLayers[layer];
        if (!paths || paths.length === 0) continue;
        drawBoundaryPathLayer(ctx, paths, W, H, displayTransform, BOUNDARY_SCREEN_STYLES[layer]);
        drewAny = true;
    }
    return drewAny;
}

function drawBoundarySegmentLayerRaw(ctx, segments, W, H, displayTransform, style) {
    if (!segments || segments.length === 0) return;
    ctx.save();
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = style.width;
    ctx.lineCap = 'square';
    ctx.lineJoin = 'miter';
    ctx.beginPath();
    for (let i = 0; i < segments.length; i += 4) {
        const p1 = transformDisplayCoord(segments[i], segments[i + 1], W, H, displayTransform);
        const p2 = transformDisplayCoord(segments[i + 2], segments[i + 3], W, H, displayTransform);
        ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(p2.x, p2.y);
    }
    ctx.stroke();
    ctx.restore();
}

function drawBoundarySegmentsRaw(ctx, segmentLayers, W, H, displayTransform) {
    if (!segmentLayers) return;
    for (const layer of BOUNDARY_LAYERS) {
        if (!shouldDrawBoundaryLayer(layer, true)) continue;
        drawBoundarySegmentLayerRaw(
            ctx, segmentLayers[layer], W, H, displayTransform, getBoundaryRawStyle(layer),
        );
    }
}

function drawRawBoundaryPath(ctx, path, W, H, displayTransform) {
    const points = path.points;
    if (!points || points.length < 4) return;
    const count = points.length / 2;
    const first = transformDisplayCoord(points[0], points[1], W, H, displayTransform);
    ctx.moveTo(first.x, first.y);
    for (let i = 1; i < count; i++) {
        const index = i * 2;
        const point = transformDisplayCoord(points[index], points[index + 1], W, H, displayTransform);
        ctx.lineTo(point.x, point.y);
    }
    if (path.closed) ctx.closePath();
}

function drawBoundaryPathsRaw(ctx, pathLayers, W, H, displayTransform) {
    if (!pathLayers) return false;
    let drewAny = false;
    for (const layer of BOUNDARY_LAYERS) {
        if (!shouldDrawBoundaryLayer(layer, true)) continue;
        const paths = pathLayers[layer];
        if (!paths || paths.length === 0) continue;
        const style = getBoundaryRawStyle(layer);
        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        for (const path of paths) drawRawBoundaryPath(ctx, path, W, H, displayTransform);
        if (style.haloWidth && style.haloWidth > style.width) {
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
            ctx.lineWidth = style.haloWidth;
            ctx.stroke();
        }
        ctx.strokeStyle = '#000000';
        ctx.lineWidth = style.width;
        ctx.stroke();
        ctx.restore();
        drewAny = true;
    }
    return drewAny;
}

function drawBoundarySegmentsForTexture(ctx, segmentLayers, W, H) {
    if (!segmentLayers) return;
    for (const layer of BOUNDARY_LAYERS) {
        if (layer === 'fine') continue;
        drawBoundarySegmentLayerRaw(
            ctx, segmentLayers[layer], W, H, 'none', getBoundaryRawStyle(layer, 1),
        );
    }
}

function drawBoundaryPathsForTexture(ctx, pathLayers, W, H) {
    if (!pathLayers) return false;
    let drewAny = false;
    for (const layer of BOUNDARY_LAYERS) {
        if (layer === 'fine') continue;
        const paths = pathLayers[layer];
        if (!paths || paths.length === 0) continue;
        const style = getBoundaryRawStyle(layer, 1);
        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        for (const path of paths) drawRawBoundaryPath(ctx, path, W, H, 'none');
        if (style.haloWidth && style.haloWidth > style.width) {
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
            ctx.lineWidth = style.haloWidth;
            ctx.stroke();
        }
        ctx.strokeStyle = '#000000';
        ctx.lineWidth = style.width;
        ctx.stroke();
        ctx.restore();
        drewAny = true;
    }
    return drewAny;
}

function drawBoundaryOverlay(ctx, overlayState) {
    if (!overlayState.annotationData) return;
    const { W, H, displayTransform } = overlayState;
    let segments = null;
    let paths = currentContourPathLayers;
    if (!paths) {
        segments = getBoundarySegmentsForOverlay(
            overlayState.annotationData, W, H, overlayState.currentSliceKey,
        );
        paths = buildContourPathLayers(segments, {
            layers: BOUNDARY_LAYERS,
            toleranceAtlas: getBoundaryPathToleranceAtlas(),
        });
    }
    if (!drawBoundaryPaths(ctx, paths, W, H, displayTransform)) {
        if (!segments) {
            segments = getBoundarySegmentsForOverlay(
                overlayState.annotationData, W, H, overlayState.currentSliceKey,
            );
        }
        drawBoundarySegments(ctx, segments, W, H, displayTransform);
    }
}

function boundaryVisibilityKey() {
    return BOUNDARY_LAYERS
        .filter(layer => shouldDrawBoundaryLayer(layer))
        .join(',');
}

function boundaryViewportKey() {
    const viewport = getSliceViewportState();
    return [
        viewport.isInteracting ? 'active' : 'idle',
        (viewport.viewportX || 0).toFixed(1),
        (viewport.viewportY || 0).toFixed(1),
        Math.max(0.05, viewport.scale || 1).toFixed(3),
    ].join(':');
}

export function renderSliceBoundaryLayer(force = false) {
    if (!boundaryCanvas || !boundaryCtx) return;

    if (!currentOverlayState || !currentOverlayState.annotationData) {
        boundaryCtx.clearRect(0, 0, boundaryCanvas.width, boundaryCanvas.height);
        currentBoundaryCanvasKey = '';
        return;
    }

    const { W, H, displayTransform, currentSliceKey } = currentOverlayState;
    const size = ensureOverlayCanvas(boundaryCanvas);
    const dpr = size ? size.dpr : (window.devicePixelRatio || 1);

    const key = [
        currentSliceKey,
        W,
        H,
        displayTransform,
        currentContourPathLayers ? 'backend-contours' : 'frontend-contours',
        boundaryVisibilityKey(),
        boundaryViewportKey(),
    ].join('|');
    if (!force && currentBoundaryCanvasKey === key) return;

    boundaryCtx.setTransform(1, 0, 0, 1, 0, 0);
    boundaryCtx.clearRect(0, 0, boundaryCanvas.width, boundaryCanvas.height);
    boundaryCtx.imageSmoothingEnabled = false;
    boundaryCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawBoundaryOverlay(boundaryCtx, currentOverlayState);

    currentBoundaryCanvasKey = key;
}

function getSlice3DImageData(baseImageData, W, H, currentSliceKey) {
    if (!baseImageData || !currentAnnotationData) return baseImageData;

    const key = [
        currentSliceKey,
        currentBaseImageKey,
        currentContourPathLayers ? 'backend-contours' : 'frontend-contours',
        '3d-boundary-v1',
    ].join('|');
    if (currentSlice3DImageData && currentSlice3DImageKey === key) {
        return currentSlice3DImageData;
    }

    if (textureCanvas.width !== W || textureCanvas.height !== H) {
        textureCanvas.width = W;
        textureCanvas.height = H;
    }
    textureCtx.setTransform(1, 0, 0, 1, 0, 0);
    textureCtx.clearRect(0, 0, W, H);
    textureCtx.putImageData(baseImageData, 0, 0);

    let segments = null;
    let paths = currentContourPathLayers;
    if (!paths) {
        segments = getBoundarySegmentsForOverlay(currentAnnotationData, W, H, currentSliceKey);
        paths = buildContourPathLayers(segments, {
            layers: BOUNDARY_LAYERS,
            toleranceAtlas: getBoundaryPathToleranceAtlas(),
        });
    }
    if (!drawBoundaryPathsForTexture(textureCtx, paths, W, H)) {
        if (!segments) {
            segments = getBoundarySegmentsForOverlay(currentAnnotationData, W, H, currentSliceKey);
        }
        drawBoundarySegmentsForTexture(textureCtx, segments, W, H);
    }

    currentSlice3DImageData = textureCtx.getImageData(0, 0, W, H);
    currentSlice3DImageKey = key;
    return currentSlice3DImageData;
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

// ----------------------------------------------------------
// 2D Canvas 渲染
// ----------------------------------------------------------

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

    const hasRenderedRgba = currentRenderedRgba &&
        currentRenderedRgbaMode === layerMode &&
        currentRenderedRgba.length === W * H * 4;
    const baseImageKey = [
        currentSliceKey, W, H,
        layerMode,
        0.9.toFixed(3),
        hasRenderedRgba ? `backend-rgba-${currentRenderedRgbaMode}` : 'raster-only',
    ].join('|');

    if (!currentBaseImageData || currentBaseImageKey !== baseImageKey) {
        let imgData;
        if (hasRenderedRgba) {
            imgData = new ImageData(new Uint8ClampedArray(currentRenderedRgba), W, H);
        } else {
            const alphaMask = currentAnnotationData
                ? buildAlphaMask(currentAnnotationData, W, H, 1)
                : null;

            imgData = ctx2d.createImageData(W, H);
            for (let i = 0; i < currentSliceData.length; i++) {
                const idx = i * 4;
                const isBrain = alphaMask ? alphaMask[i] === 1 : true;
                if (!isBrain) {
                    imgData.data[idx] = 0;
                    imgData.data[idx + 1] = 0;
                    imgData.data[idx + 2] = 0;
                    imgData.data[idx + 3] = 0;
                    continue;
                }

                let r = 0, g = 0, b = 0;
                if (layerMode === 'template') {
                    let gray = currentSliceData[i] * 0.7;
                    if (gray > 255) gray = 255;
                    r = gray; g = gray; b = gray;
                } else if (layerMode === 'annotation' && currentAnnotationData) {
                    const regionIndex = currentAnnotationData[i];
                    if (regionIndex > 1) {
                        const info = brainDict[regionIndex];
                        if (info && info.rgb) {
                            r = info.rgb[0] * 0.9;
                            g = info.rgb[1] * 0.9;
                            b = info.rgb[2] * 0.9;
                        }
                    }
                }

                imgData.data[idx] = r;
                imgData.data[idx + 1] = g;
                imgData.data[idx + 2] = b;
                imgData.data[idx + 3] = 255;
            }
        }

        currentBaseImageData = imgData;
        currentBaseImageKey = baseImageKey;
        putImageDataForDisplay(ctx2d, imgData, displayTransform);
        if (onBaseImageReady) {
            onBaseImageReady(getSlice3DImageData(imgData, W, H, currentSliceKey), baseImageKey);
        }
    } else {
        putImageDataForDisplay(ctx2d, currentBaseImageData, displayTransform);
        if (onBaseImageReady) {
            onBaseImageReady(getSlice3DImageData(currentBaseImageData, W, H, currentSliceKey), baseImageKey);
        }
    }

    currentOverlayState = {
        W,
        H,
        crossX,
        crossY,
        displayCross,
        displayTransform,
        currentSliceKey,
        annotationData: currentAnnotationData,
        brainDict,
        renderOptions,
    };
}

function screenPointFromRaw(rawPoint, overlayState) {
    if (!hasPoint(rawPoint)) return null;
    const displayPoint = transformDisplayPoint(
        rawPoint.x,
        rawPoint.y,
        overlayState.W,
        overlayState.H,
        overlayState.displayTransform,
    );
    return pointToScreen(displayPoint);
}

function drawScreenLine(ctx, from, to, style) {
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

function drawScreenPoint(ctx, point, radius, fill, stroke = null) {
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

function drawScreenPositionMarker(ctx, point, radius = 5) {
    drawScreenPoint(ctx, point, radius, 'rgb(0, 89, 254)', {
        color: 'rgba(255, 255, 255, 0.98)',
        width: 2.5,
    });
}

function drawScreenCrosshair(ctx, point, overlayState) {
    if (!hasPoint(point)) return;
    const displayGeom = getDisplayGeometry(overlayState.W, overlayState.H, overlayState.displayTransform);
    const startV = sliceToScreenPoint(point.x, 0);
    const endV = sliceToScreenPoint(point.x, displayGeom.H);
    const startH = sliceToScreenPoint(0, point.y);
    const endH = sliceToScreenPoint(displayGeom.W, point.y);
    ctx.save();
    ctx.strokeStyle = 'rgba(0, 89, 254, 0.92)';
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    ctx.setLineDash([8, 5]);
    ctx.beginPath();
    ctx.moveTo(startV.x, startV.y);
    ctx.lineTo(endV.x, endV.y);
    ctx.moveTo(startH.x, startH.y);
    ctx.lineTo(endH.x, endH.y);
    ctx.stroke();
    ctx.restore();
}

function drawScreenProbeModelOverlay(ctx, overlayState) {
    const overlay = overlayState.renderOptions.probeModelOverlay;
    if (!overlay) return;
    const blue = 'rgb(0, 82, 255)';      // 匹配 3D 0x0052FF
    const red = 'rgb(255, 51, 51)';      // 匹配 3D 0xff3333
    const shaftTail = screenPointFromRaw(overlay.shaftTail, overlayState);
    const target = screenPointFromRaw(overlay.target, overlayState);
    const guideEnd = screenPointFromRaw(overlay.guideEnd, overlayState);
    const contact = overlay.contact ? screenPointFromRaw(overlay.contact, overlayState) : null;

    drawScreenLine(ctx, shaftTail, target, {
        color: blue,
        width: 6,
        lineCap: 'butt',
    });
    drawScreenLine(ctx, target, guideEnd, {
        color: red,
        width: 2,
        dash: [4, 6],
    });
    if (contact) {
        drawScreenLine(ctx, contact, target, {
            color: blue,
            width: 2,
            dash: [5, 5],
        });
        drawScreenPoint(ctx, contact, 8, blue);
    }
}

function drawScreenLabels(ctx, overlayState, measureCtx) {
    const { W, H, crossX, crossY, annotationData, brainDict, displayTransform } = overlayState;
    if (
        layerMode !== 'annotation' ||
        !annotationData ||
        !brainDict ||
        Object.keys(brainDict).length === 0
    ) return;

    const focusX = Math.round(clamp(crossX, 0, W - 1));
    const focusY = Math.round(clamp(crossY, 0, H - 1));
    const focusRegionId = annotationData[focusY * W + focusX] || -1;
    const viewport = getSliceViewportState();
    if (viewport.isInteracting) return;
    const displayScale = Math.max(0.1, viewport.scale);
    const zoomScale = Math.max(1, viewport.zoom || 1);
    const minArea = Math.round(clamp(900 / (zoomScale * zoomScale), 80, 900));
    const maxCount = Math.round(clamp(56 + (zoomScale - 1) * 32, 56, 180));
    const labels = computeSliceLabels(annotationData, W, H, brainDict, measureCtx, {
        focusRegionId,
        minArea,
        maxCount,
        displayScale,
        components: currentLabelComponents,
    });

    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#000000';
    for (const label of labels) {
        const rawX = label.textX ?? label.x + label.width / 2;
        const rawY = label.textY ?? label.y + label.height / 2;
        const displayPoint = transformDisplayPoint(rawX, rawY, W, H, displayTransform);
        const screenPoint = pointToScreen(displayPoint);
        ctx.font = label.font || '14px Arial, Helvetica, sans-serif';
        ctx.fillText(label.text, screenPoint.x, screenPoint.y);
    }
    ctx.restore();
}

export function redrawSliceOverlay(overlayCtx, overlayCanvas, measureCtx = null) {
    if (!overlayCtx || !overlayCanvas) return;
    const size = ensureOverlayCanvas(overlayCanvas);
    const dpr = size ? size.dpr : (window.devicePixelRatio || 1);
    overlayCtx.setTransform(1, 0, 0, 1, 0, 0);
    overlayCtx.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height);
    if (!currentOverlayState) return;

    overlayCtx.imageSmoothingEnabled = false;
    overlayCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (!boundaryCanvas || !boundaryCtx) {
        drawBoundaryOverlay(overlayCtx, currentOverlayState);
    }
    const isProbePlane = currentOverlayState.renderOptions.currentPlane === 'probe';
    if (!isProbePlane) {
        drawScreenCrosshair(overlayCtx, currentOverlayState.displayCross, currentOverlayState);
        drawScreenPositionMarker(overlayCtx, pointToScreen(currentOverlayState.displayCross), 5);
    }
    drawScreenProbeModelOverlay(overlayCtx, currentOverlayState);
    drawScreenLabels(overlayCtx, currentOverlayState, measureCtx || overlayCtx);
}

export function drawSliceForPlane(ap, ml, dv, bl, currentPlane, ctx2d, canvas2d,
                                    overlayCtx, overlayCanvas, sliceStatusEl,
                                    currentSliceKey, brainDict, onBaseImageReady,
                                    renderOptions = {}) {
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
    renderSliceBoundaryLayer();
    redrawSliceOverlay(overlayCtx, overlayCanvas, ctx2d);
}
