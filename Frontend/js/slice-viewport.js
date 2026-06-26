// =============================================================================
// slice-viewport.js — 2D slice canvas zoom/pan viewport
//
// Provides view-level zooming and panning for #sliceCanvas without changing the
// underlying canvas pixels or slice coordinate logic.
// =============================================================================

const MIN_SCALE = 1;
const MAX_SCALE = 6;
const WHEEL_ZOOM_SPEED = 0.0016;
const PAN_MARGIN_PX = 80;

let wrapperEl = null;
let canvasEl = null;
let scale = 1;
let offsetX = 0;
let offsetY = 0;
let isDragging = false;
let dragStartX = 0;
let dragStartY = 0;
let dragOriginX = 0;
let dragOriginY = 0;

function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
}

function applyViewportTransform() {
    if (!canvasEl) return;
    canvasEl.style.transform = `translate(${offsetX}px, ${offsetY}px) scale(${scale})`;
    canvasEl.style.cursor = scale > 1 ? (isDragging ? 'grabbing' : 'grab') : 'zoom-in';
}

function constrainPan() {
    if (!wrapperEl || !canvasEl) return;
    if (scale <= MIN_SCALE) {
        offsetX = 0;
        offsetY = 0;
        return;
    }

    const extraW = Math.max(0, canvasEl.clientWidth * scale - canvasEl.clientWidth);
    const extraH = Math.max(0, canvasEl.clientHeight * scale - canvasEl.clientHeight);
    const limitX = extraW + PAN_MARGIN_PX;
    const limitY = extraH + PAN_MARGIN_PX;
    offsetX = clamp(offsetX, -limitX, limitX);
    offsetY = clamp(offsetY, -limitY, limitY);
}

function setScaleAtPointer(nextScale, clientX, clientY) {
    if (!wrapperEl || !canvasEl) return;
    const prevScale = scale;
    nextScale = clamp(nextScale, MIN_SCALE, MAX_SCALE);
    if (Math.abs(nextScale - prevScale) < 0.0001) return;

    const wrapperRect = wrapperEl.getBoundingClientRect();
    const localX = clientX - wrapperRect.left - canvasEl.offsetLeft;
    const localY = clientY - wrapperRect.top - canvasEl.offsetTop;
    const contentX = (localX - offsetX) / prevScale;
    const contentY = (localY - offsetY) / prevScale;

    scale = nextScale;
    offsetX = localX - contentX * scale;
    offsetY = localY - contentY * scale;
    constrainPan();
    applyViewportTransform();
}

function handleWheel(event) {
    if (!wrapperEl || !canvasEl) return;
    event.preventDefault();
    const zoomFactor = Math.exp(-event.deltaY * WHEEL_ZOOM_SPEED);
    setScaleAtPointer(scale * zoomFactor, event.clientX, event.clientY);
}

function handlePointerDown(event) {
    if (event.button !== 0 || scale <= MIN_SCALE) return;
    event.preventDefault();
    isDragging = true;
    dragStartX = event.clientX;
    dragStartY = event.clientY;
    dragOriginX = offsetX;
    dragOriginY = offsetY;
    canvasEl.setPointerCapture(event.pointerId);
    applyViewportTransform();
}

function handlePointerMove(event) {
    if (!isDragging) return;
    event.preventDefault();
    offsetX = dragOriginX + event.clientX - dragStartX;
    offsetY = dragOriginY + event.clientY - dragStartY;
    constrainPan();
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
    applyViewportTransform();
}

export function resetSliceViewport() {
    scale = 1;
    offsetX = 0;
    offsetY = 0;
    isDragging = false;
    applyViewportTransform();
}

export function syncSliceViewport() {
    constrainPan();
    applyViewportTransform();
}

export function initSliceViewport(wrapper, canvas) {
    wrapperEl = wrapper;
    canvasEl = canvas;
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
