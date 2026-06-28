// =============================================================================
// slice-viewport.js — 2D slice canvas zoom/pan viewport
//
// Provides view-level zooming and panning for #sliceCanvas without changing the
// underlying canvas pixels or slice coordinate logic.
// =============================================================================

const MIN_ZOOM = 1;
const MAX_ZOOM = 6;
const WHEEL_ZOOM_SPEED = 0.0016;
const PAN_MARGIN_PX = 80;

let wrapperEl = null;
let canvasEl = null;
let transformTargets = [];
let onViewportChange = null;
let zoom = 1;
let fitScale = 1;
let baseX = 0;
let baseY = 0;
let offsetX = 0;
let offsetY = 0;
let isDragging = false;
let dragStartX = 0;
let dragStartY = 0;
let dragOriginX = 0;
let dragOriginY = 0;
let viewportChangeFrame = 0;
let pendingViewportState = null;
let interactionTimer = 0;
let isInteracting = false;

function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
}

function computeFit() {
    if (!wrapperEl || !canvasEl) return;
    const wrapperRect = wrapperEl.getBoundingClientRect();
    const canvasW = canvasEl.width || canvasEl.clientWidth || 1;
    const canvasH = canvasEl.height || canvasEl.clientHeight || 1;
    const availableW = Math.max(1, wrapperRect.width - 16);
    const availableH = Math.max(1, wrapperRect.height - 16);

    fitScale = Math.min(1, availableW / canvasW, availableH / canvasH);
    baseX = (wrapperRect.width - canvasW * fitScale) / 2;
    baseY = (wrapperRect.height - canvasH * fitScale) / 2;

    canvasEl.style.width = `${canvasW}px`;
    canvasEl.style.height = `${canvasH}px`;
    for (const target of transformTargets) {
        if (!target) continue;
        target.style.width = `${canvasW}px`;
        target.style.height = `${canvasH}px`;
    }
}

function applyViewportTransform() {
    if (!canvasEl) return;
    const scale = fitScale * zoom;
    const transform = `translate(${baseX + offsetX}px, ${baseY + offsetY}px) scale(${scale})`;
    canvasEl.style.transform = transform;
    for (const target of transformTargets) {
        if (target) target.style.transform = transform;
    }
    canvasEl.style.cursor = zoom > 1 ? (isDragging ? 'grabbing' : 'grab') : 'zoom-in';
    scheduleViewportChange();
}

function scheduleViewportChange() {
    if (!onViewportChange) return;
    pendingViewportState = getSliceViewportState();
    if (viewportChangeFrame) return;
    viewportChangeFrame = requestAnimationFrame(() => {
        viewportChangeFrame = 0;
        if (pendingViewportState) onViewportChange(pendingViewportState);
        pendingViewportState = null;
    });
}

function markViewportInteraction() {
    isInteracting = true;
    if (interactionTimer) clearTimeout(interactionTimer);
    interactionTimer = window.setTimeout(() => {
        interactionTimer = 0;
        isInteracting = false;
        scheduleViewportChange();
    }, 120);
}

function constrainPan() {
    if (!wrapperEl || !canvasEl) return;
    if (zoom <= MIN_ZOOM) {
        offsetX = 0;
        offsetY = 0;
        return;
    }

    const scaledW = canvasEl.width * fitScale * zoom;
    const scaledH = canvasEl.height * fitScale * zoom;
    const wrapperRect = wrapperEl.getBoundingClientRect();
    const extraW = Math.max(0, scaledW - wrapperRect.width);
    const extraH = Math.max(0, scaledH - wrapperRect.height);
    const limitX = extraW + PAN_MARGIN_PX;
    const limitY = extraH + PAN_MARGIN_PX;
    offsetX = clamp(offsetX, -limitX, limitX);
    offsetY = clamp(offsetY, -limitY, limitY);
}

function setScaleAtPointer(nextScale, clientX, clientY) {
    if (!wrapperEl || !canvasEl) return;
    computeFit();
    const prevZoom = zoom;
    const prevScale = fitScale * prevZoom;
    nextScale = clamp(nextScale, MIN_ZOOM, MAX_ZOOM);
    if (Math.abs(nextScale - prevZoom) < 0.0001) return;

    const wrapperRect = wrapperEl.getBoundingClientRect();
    const localX = clientX - wrapperRect.left;
    const localY = clientY - wrapperRect.top;
    const contentX = (localX - baseX - offsetX) / prevScale;
    const contentY = (localY - baseY - offsetY) / prevScale;

    zoom = nextScale;
    const newScale = fitScale * zoom;
    offsetX = localX - baseX - contentX * newScale;
    offsetY = localY - baseY - contentY * newScale;
    constrainPan();
    applyViewportTransform();
}

function handleWheel(event) {
    if (!wrapperEl || !canvasEl) return;
    event.preventDefault();
    markViewportInteraction();
    const zoomFactor = Math.exp(-event.deltaY * WHEEL_ZOOM_SPEED);
    setScaleAtPointer(zoom * zoomFactor, event.clientX, event.clientY);
}

function handlePointerDown(event) {
    if (event.button !== 0 || zoom <= MIN_ZOOM) return;
    event.preventDefault();
    isDragging = true;
    dragStartX = event.clientX;
    dragStartY = event.clientY;
    dragOriginX = offsetX;
    dragOriginY = offsetY;
    canvasEl.setPointerCapture(event.pointerId);
    markViewportInteraction();
    applyViewportTransform();
}

function handlePointerMove(event) {
    if (!isDragging) return;
    event.preventDefault();
    offsetX = dragOriginX + event.clientX - dragStartX;
    offsetY = dragOriginY + event.clientY - dragStartY;
    constrainPan();
    markViewportInteraction();
    applyViewportTransform();
}

function finishDrag(event) {
    if (!isDragging) return;
    isDragging = false;
    if (canvasEl && event.pointerId !== undefined) {
        try {
            canvasEl.releasePointerCapture(event.pointerId);
        } catch (_) {
            // Pointer capture may already be released by the browser.
        }
    }
    markViewportInteraction();
    applyViewportTransform();
}

export function resetSliceViewport() {
    zoom = 1;
    offsetX = 0;
    offsetY = 0;
    isDragging = false;
    computeFit();
    applyViewportTransform();
}

export function syncSliceViewport() {
    computeFit();
    constrainPan();
    applyViewportTransform();
}

export function getSliceViewportState() {
    return {
        zoom,
        fitScale,
        scale: fitScale * zoom,
        baseX,
        baseY,
        offsetX,
        offsetY,
        viewportX: baseX + offsetX,
        viewportY: baseY + offsetY,
        isInteracting,
    };
}

export function sliceToScreenPoint(x, y) {
    const state = getSliceViewportState();
    return {
        x: state.viewportX + x * state.scale,
        y: state.viewportY + y * state.scale,
    };
}

export function initSliceViewport(wrapper, canvas, options = {}) {
    wrapperEl = wrapper;
    canvasEl = canvas;
    transformTargets = Array.isArray(options.transformTargets)
        ? options.transformTargets.filter(Boolean)
        : [];
    onViewportChange = typeof options.onViewportChange === 'function'
        ? options.onViewportChange
        : null;
    if (!wrapperEl || !canvasEl) return;

    wrapperEl.addEventListener('wheel', handleWheel, { passive: false });
    canvasEl.addEventListener('pointerdown', handlePointerDown);
    canvasEl.addEventListener('pointermove', handlePointerMove);
    canvasEl.addEventListener('pointerup', finishDrag);
    canvasEl.addEventListener('pointercancel', finishDrag);
    canvasEl.addEventListener('dblclick', (event) => {
        event.preventDefault();
        resetSliceViewport();
    });
    resetSliceViewport();
}
