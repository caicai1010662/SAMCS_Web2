// =============================================================================
// slice-labels.js - scientific 2D atlas label placement
//
// Labels are UI annotations only. They must be derived from the current Allen
// annotation slice and must not imply geometry outside their connected component.
// =============================================================================

const LABEL_FONT_FAMILY = 'Arial, Helvetica, sans-serif';

export const LABEL_MIN_AREA_PX = 900;
export const LABEL_FONT_SIZE = 10;
export const LABEL_FONT = `${LABEL_FONT_SIZE}px ${LABEL_FONT_FAMILY}`;
export const LABEL_MAX_COUNT = 56;
export const LABEL_PADDING_PX = 3;

const FOCUS_LABEL_MIN_AREA_PX = 80;
const LABEL_MIN_WIDTH_EXTRA_PX = 4;
const LABEL_MIN_HEIGHT_EXTRA_PX = 3;
const LABEL_COLLISION_GAP_PX = 6;
const MAX_ANCHOR_CANDIDATES = 320;
const LABEL_LAYOUT_CACHE_VERSION = 'safe-component-labels-v2';

// Label layout cache.
//
// The WeakMap key is the annotation typed array object, so layouts are scoped
// to one exact annotation slice. The string key below adds view-dependent
// inputs that can change placement density without changing annotation pixels.
const labelCache = new WeakMap();

function getBrainDictVersion(brainDict) {
    return brainDict ? Object.keys(brainDict).length : 0;
}

function getCachedLabels(annotationData, cacheKey) {
    const cacheForSlice = labelCache.get(annotationData);
    if (!cacheForSlice) return null;
    return cacheForSlice.get(cacheKey) || null;
}

function setCachedLabels(annotationData, cacheKey, labels) {
    let cacheForSlice = labelCache.get(annotationData);
    if (!cacheForSlice) {
        cacheForSlice = new Map();
        labelCache.set(annotationData, cacheForSlice);
    }
    cacheForSlice.set(cacheKey, labels);
}

function boxesOverlap(a, b) {
    return !(
        a.x + a.width + LABEL_COLLISION_GAP_PX < b.x ||
        b.x + b.width + LABEL_COLLISION_GAP_PX < a.x ||
        a.y + a.height + LABEL_COLLISION_GAP_PX < b.y ||
        b.y + b.height + LABEL_COLLISION_GAP_PX < a.y
    );
}

function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
}

function quantizeDisplayScale(scale) {
    if (!Number.isFinite(scale) || scale <= 0) return 1;
    if (scale < 0.75) return 0.5;
    if (scale < 1.125) return 1;
    if (scale < 1.375) return 1.25;
    if (scale < 1.75) return 1.5;
    if (scale < 2.5) return 2;
    if (scale < 3.5) return 3;
    return 4;
}

function getRegionDepth(info) {
    const depth = Number(info && info.depth);
    return Number.isFinite(depth) ? depth : 99;
}

function localIndex(component, x, y) {
    return (y - component.minY) * component.bboxW + (x - component.minX);
}

function hasLocalPixel(component, x, y) {
    if (x < component.minX || x > component.maxX || y < component.minY || y > component.maxY) {
        return false;
    }
    return component.mask[localIndex(component, x, y)] === 1;
}

function makeComponentFromPixels(regionId, pixels, W) {
    let area = pixels.length;
    let sumX = 0;
    let sumY = 0;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;

    for (const index of pixels) {
        const x = index % W;
        const y = (index / W) | 0;
        sumX += x;
        sumY += y;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
    }

    const bboxW = maxX - minX + 1;
    const bboxH = maxY - minY + 1;
    const mask = new Uint8Array(bboxW * bboxH);
    const localPixels = new Int32Array(area);
    for (let i = 0; i < area; i++) {
        const index = pixels[i];
        const x = index % W;
        const y = (index / W) | 0;
        const local = (y - minY) * bboxW + (x - minX);
        mask[local] = 1;
        localPixels[i] = local;
    }

    const centroidX = sumX / area;
    const centroidY = sumY / area;
    let anchorX = centroidX;
    let anchorY = centroidY;
    let bestDistanceSq = Infinity;
    for (const index of pixels) {
        const x = index % W;
        const y = (index / W) | 0;
        const distanceSq = (x - centroidX) ** 2 + (y - centroidY) ** 2;
        if (distanceSq < bestDistanceSq) {
            bestDistanceSq = distanceSq;
            anchorX = x;
            anchorY = y;
        }
    }

    return {
        regionId,
        area,
        sumX,
        sumY,
        minX,
        maxX,
        minY,
        maxY,
        bboxW,
        bboxH,
        mask,
        localPixels,
        anchorX,
        anchorY,
    };
}

function extractComponentAt(annotationData, W, H, startIndex, visited = null) {
    const regionId = annotationData[startIndex];
    if (regionId <= 1) return null;

    const seen = visited || new Uint8Array(annotationData.length);
    const stack = [startIndex];
    const pixels = [];
    if (seen[startIndex]) return null;
    seen[startIndex] = 1;

    while (stack.length > 0) {
        const index = stack.pop();
        pixels.push(index);
        const x = index % W;
        const y = (index / W) | 0;

        for (let dy = -1; dy <= 1; dy++) {
            const ny = y + dy;
            if (ny < 0 || ny >= H) continue;
            const rowOffset = ny * W;
            for (let dx = -1; dx <= 1; dx++) {
                if (dx === 0 && dy === 0) continue;
                const nx = x + dx;
                if (nx < 0 || nx >= W) continue;
                const nextIndex = rowOffset + nx;
                if (seen[nextIndex]) continue;
                if (annotationData[nextIndex] !== regionId) continue;
                seen[nextIndex] = 1;
                stack.push(nextIndex);
            }
        }
    }

    return makeComponentFromPixels(regionId, pixels, W);
}

function findSeedInBackendComponent(annotationData, W, H, component) {
    const regionId = component.regionId;
    const minX = clamp(Math.floor(component.minX), 0, W - 1);
    const maxX = clamp(Math.floor(component.maxX), 0, W - 1);
    const minY = clamp(Math.floor(component.minY), 0, H - 1);
    const maxY = clamp(Math.floor(component.maxY), 0, H - 1);
    const anchorX = clamp(Math.round(component.anchorX), minX, maxX);
    const anchorY = clamp(Math.round(component.anchorY), minY, maxY);
    const anchorIndex = anchorY * W + anchorX;
    if (annotationData[anchorIndex] === regionId) return anchorIndex;

    let bestIndex = -1;
    let bestDistanceSq = Infinity;
    for (let y = minY; y <= maxY; y++) {
        const rowOffset = y * W;
        for (let x = minX; x <= maxX; x++) {
            const index = rowOffset + x;
            if (annotationData[index] !== regionId) continue;
            const distanceSq = (x - anchorX) ** 2 + (y - anchorY) ** 2;
            if (distanceSq < bestDistanceSq) {
                bestDistanceSq = distanceSq;
                bestIndex = index;
            }
        }
    }
    return bestIndex;
}

function extractComponentInBounds(annotationData, W, H, component, seedIndex) {
    const regionId = component.regionId;
    const minX = Math.max(0, Math.floor(component.minX));
    const maxX = Math.min(W - 1, Math.floor(component.maxX));
    const minY = Math.max(0, Math.floor(component.minY));
    const maxY = Math.min(H - 1, Math.floor(component.maxY));
    const bboxW = maxX - minX + 1;
    const bboxH = maxY - minY + 1;
    if (bboxW <= 0 || bboxH <= 0) return null;

    const seen = new Uint8Array(bboxW * bboxH);
    const seedX = seedIndex % W;
    const seedY = (seedIndex / W) | 0;
    const seedLocal = (seedY - minY) * bboxW + (seedX - minX);
    const stack = [seedIndex];
    const pixels = [];
    seen[seedLocal] = 1;

    while (stack.length > 0) {
        const index = stack.pop();
        pixels.push(index);
        const x = index % W;
        const y = (index / W) | 0;

        for (let dy = -1; dy <= 1; dy++) {
            const ny = y + dy;
            if (ny < minY || ny > maxY) continue;
            const rowOffset = ny * W;
            for (let dx = -1; dx <= 1; dx++) {
                if (dx === 0 && dy === 0) continue;
                const nx = x + dx;
                if (nx < minX || nx > maxX) continue;
                const local = (ny - minY) * bboxW + (nx - minX);
                if (seen[local]) continue;
                const nextIndex = rowOffset + nx;
                if (annotationData[nextIndex] !== regionId) continue;
                seen[local] = 1;
                stack.push(nextIndex);
            }
        }
    }

    return makeComponentFromPixels(regionId, pixels, W);
}

function rebuildBackendComponent(annotationData, W, H, component) {
    if (!component || !Number.isInteger(component.regionId)) return null;
    const seedIndex = findSeedInBackendComponent(annotationData, W, H, component);
    if (seedIndex < 0) return null;
    return extractComponentInBounds(annotationData, W, H, component, seedIndex);
}

function computeBoundaryDistances(component) {
    const total = component.bboxW * component.bboxH;
    const distances = new Int16Array(total);
    distances.fill(-1);
    const queue = new Int32Array(component.area);
    let head = 0;
    let tail = 0;

    for (let i = 0; i < component.localPixels.length; i++) {
        const local = component.localPixels[i];
        const lx = local % component.bboxW;
        const ly = (local / component.bboxW) | 0;
        let boundary = false;
        for (let dy = -1; dy <= 1 && !boundary; dy++) {
            const ny = ly + dy;
            if (ny < 0 || ny >= component.bboxH) {
                boundary = true;
                break;
            }
            for (let dx = -1; dx <= 1; dx++) {
                if (dx === 0 && dy === 0) continue;
                const nx = lx + dx;
                if (nx < 0 || nx >= component.bboxW) {
                    boundary = true;
                    break;
                }
                if (component.mask[ny * component.bboxW + nx] !== 1) {
                    boundary = true;
                    break;
                }
            }
        }
        if (boundary) {
            distances[local] = 0;
            queue[tail++] = local;
        }
    }

    const dxs = [1, -1, 0, 0];
    const dys = [0, 0, 1, -1];
    while (head < tail) {
        const local = queue[head++];
        const lx = local % component.bboxW;
        const ly = (local / component.bboxW) | 0;
        const nextDistance = distances[local] + 1;
        for (let i = 0; i < 4; i++) {
            const nx = lx + dxs[i];
            const ny = ly + dys[i];
            if (nx < 0 || nx >= component.bboxW || ny < 0 || ny >= component.bboxH) continue;
            const next = ny * component.bboxW + nx;
            if (component.mask[next] !== 1 || distances[next] >= 0) continue;
            distances[next] = nextDistance;
            queue[tail++] = next;
        }
    }

    return distances;
}

function rectFitsComponentMask(component, centerX, centerY, width, height) {
    if (
        centerX - width / 2 < 0 ||
        centerY - height / 2 < 0
    ) return false;

    const left = centerX - width / 2;
    const right = centerX + width / 2;
    const top = centerY - height / 2;
    const bottom = centerY + height / 2;
    if (
        left < component.minX ||
        right > component.maxX + 1 ||
        top < component.minY ||
        bottom > component.maxY + 1
    ) return false;

    const fractions = [0.12, 0.3, 0.5, 0.7, 0.88];
    for (const fy of fractions) {
        const y = Math.round(top + height * fy);
        for (const fx of fractions) {
            const x = Math.round(left + width * fx);
            if (!hasLocalPixel(component, x, y)) return false;
        }
    }
    return true;
}

function chooseSafeAnchorForLabel(component, width, height) {
    const distances = computeBoundaryDistances(component);
    const centroidX = component.sumX / component.area;
    const centroidY = component.sumY / component.area;
    const stride = Math.max(1, Math.floor(component.area / MAX_ANCHOR_CANDIDATES));
    const scored = [];

    for (let i = 0; i < component.localPixels.length; i += stride) {
        const local = component.localPixels[i];
        const lx = local % component.bboxW;
        const ly = (local / component.bboxW) | 0;
        const x = component.minX + lx;
        const y = component.minY + ly;
        const distance = distances[local];
        const centroidDistance = Math.hypot(x - centroidX, y - centroidY);
        scored.push({
            x,
            y,
            score: distance * 1000 - centroidDistance,
        });
    }

    const anchorLocal = localIndex(
        component,
        clamp(Math.round(component.anchorX), component.minX, component.maxX),
        clamp(Math.round(component.anchorY), component.minY, component.maxY),
    );
    if (component.mask[anchorLocal] === 1) {
        scored.push({
            x: clamp(Math.round(component.anchorX), component.minX, component.maxX),
            y: clamp(Math.round(component.anchorY), component.minY, component.maxY),
            score: distances[anchorLocal] * 1000,
        });
    }

    scored.sort((a, b) => b.score - a.score);
    const limit = Math.min(scored.length, MAX_ANCHOR_CANDIDATES);
    for (let i = 0; i < limit; i++) {
        const candidate = scored[i];
        if (rectFitsComponentMask(component, candidate.x, candidate.y, width, height)) {
            return candidate;
        }
    }
    return null;
}

function makeLabelCandidate(component, brainDict, ctx, options) {
    const info = brainDict[component.regionId];
    const text = info && info.acronym ? info.acronym.trim() : '';
    if (!text) return null;

    const isFocus = component.regionId === options.focusRegionId;
    const minArea = isFocus ? FOCUS_LABEL_MIN_AREA_PX : options.minArea;
    if (component.area < minArea) return null;
    const displayScale = Number.isFinite(options.displayScale) && options.displayScale > 0
        ? options.displayScale
        : 1;

    ctx.font = LABEL_FONT;
    const textWidth = Math.ceil(ctx.measureText(text).width);
    const lineHeight = LABEL_FONT_SIZE + LABEL_MIN_HEIGHT_EXTRA_PX;
    const textWidthAtlas = textWidth / displayScale;
    const lineHeightAtlas = lineHeight / displayScale;
    const paddingAtlas = LABEL_PADDING_PX / displayScale;
    const width = textWidthAtlas + paddingAtlas * 2 + LABEL_MIN_WIDTH_EXTRA_PX / displayScale;
    const height = lineHeightAtlas;

    if (width > component.bboxW || height > component.bboxH) return null;

    const anchor = chooseSafeAnchorForLabel(component, width, height);
    if (!anchor) return null;

    return {
        text,
        x: anchor.x - width / 2,
        y: anchor.y - height / 2,
        width,
        height,
        textX: anchor.x,
        textY: anchor.y,
        font: LABEL_FONT,
        fontSize: LABEL_FONT_SIZE,
        regionId: component.regionId,
        area: component.area,
        depth: getRegionDepth(info),
        isFocus,
        labelMode: options.labelMode,
    };
}

/**
 * Compute labels for the current annotation slice.
 *
 * Every accepted label is tied to a reconstructed connected component mask and
 * its text rectangle is sampled inside that same mask before collision layout.
 */
export function computeSliceLabels(annotationData, W, H, brainDict, ctx, options = {}) {
    if (!annotationData || !brainDict || !ctx) return [];

    const labelMode = options.labelMode === 'dense' ? 'dense' : 'clean';
    const labelOptions = {
        labelMode,
        focusRegionId: Number.isInteger(options.focusRegionId) ? options.focusRegionId : -1,
        minArea: Number.isFinite(options.minArea) ? options.minArea : LABEL_MIN_AREA_PX,
        maxCount: Number.isFinite(options.maxCount) ? options.maxCount : LABEL_MAX_COUNT,
        displayScale: quantizeDisplayScale(options.displayScale),
        components: Array.isArray(options.components) ? options.components : null,
    };
    const cacheKey = [
        `${W}x${H}`,
        LABEL_LAYOUT_CACHE_VERSION,
        getBrainDictVersion(brainDict),
        `mode=${labelOptions.labelMode}`,
        `focus=${labelOptions.focusRegionId}`,
        `min=${labelOptions.minArea}`,
        `max=${labelOptions.maxCount}`,
        `scaleTier=${labelOptions.displayScale.toFixed(2)}`,
        `components=${labelOptions.components ? labelOptions.components.length : 0}`,
    ].join('|');
    const cached = getCachedLabels(annotationData, cacheKey);
    if (cached) return cached;

    ctx.save();
    const candidates = [];

    if (labelOptions.components) {
        for (const backendComponent of labelOptions.components) {
            if (!brainDict[backendComponent.regionId]) continue;
            if (
                backendComponent.area < labelOptions.minArea &&
                backendComponent.regionId !== labelOptions.focusRegionId
            ) continue;
            const component = rebuildBackendComponent(annotationData, W, H, backendComponent);
            if (!component) continue;
            const candidate = makeLabelCandidate(component, brainDict, ctx, labelOptions);
            if (candidate) candidates.push(candidate);
        }
    } else {
        const total = annotationData.length;
        const visited = new Uint8Array(total);
        for (let index = 0; index < total; index++) {
            if (visited[index]) continue;

            const regionId = annotationData[index];
            if (regionId <= 1 || !brainDict[regionId]) {
                visited[index] = 1;
                continue;
            }

            const component = extractComponentAt(annotationData, W, H, index, visited);
            if (!component) continue;
            if (
                component.area < labelOptions.minArea &&
                component.regionId !== labelOptions.focusRegionId
            ) continue;

            const candidate = makeLabelCandidate(component, brainDict, ctx, labelOptions);
            if (candidate) candidates.push(candidate);
        }
    }

    ctx.restore();

    candidates.sort((a, b) => {
        if (a.isFocus !== b.isFocus) return a.isFocus ? -1 : 1;
        if (a.depth !== b.depth) return a.depth - b.depth;
        return b.area - a.area;
    });

    const labels = [];
    for (const candidate of candidates) {
        if (candidate.x < 0 || candidate.y < 0) continue;
        if (candidate.x + candidate.width > W || candidate.y + candidate.height > H) continue;
        if (labels.some(label => boxesOverlap(candidate, label))) continue;

        labels.push(candidate);
        if (labels.length >= labelOptions.maxCount) break;
    }

    setCachedLabels(annotationData, cacheKey, labels);
    return labels;
}

export function drawSliceLabels(ctx, labels, options = {}) {
    if (!ctx || !labels || labels.length === 0) return;

    const { displayTransform = 'none', width = 0, height = 0 } = options;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    for (const label of labels) {
        ctx.font = label.font || LABEL_FONT;
        ctx.fillStyle = '#000000';
        const rawX = label.textX ?? label.x + label.width / 2;
        const rawY = label.textY ?? label.y + label.height / 2;
        let x = rawX;
        let y = rawY;
        if (displayTransform === 'flipX') {
            x = width - 1 - rawX;
        } else if (displayTransform === 'rotateCW') {
            x = height - 1 - rawY;
            y = rawX;
        }
        ctx.fillText(label.text, x, y);
    }

    ctx.restore();
}
