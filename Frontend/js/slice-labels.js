// =============================================================================
// slice-labels.js - 2D brain-region label placement
//
// Builds compact atlas-style acronym labels from the annotation slice. Labels are
// computed from connected components, filtered by size and text fit, then drawn
// with collision avoidance.
// =============================================================================

export const LABEL_MIN_AREA_PX = 140;
export const LABEL_FONT = '16px Georgia, "Times New Roman", serif';
export const LABEL_MAX_COUNT = 260;
export const LABEL_PADDING_PX = 4;

const LABEL_FONT_FAMILY = 'Georgia, "Times New Roman", serif';
const LABEL_FONT_TIERS = [
    { size: 16, minArea: 700, padding: 6 },
    { size: 13, minArea: 360, padding: 4 },
    { size: 11, minArea: 220, padding: 3 },
    { size: 10, minArea: LABEL_MIN_AREA_PX, padding: 2 },
];
const LABEL_MIN_WIDTH_EXTRA_PX = 4;
const LABEL_MIN_HEIGHT_EXTRA_PX = 3;
const LABEL_COLLISION_GAP_PX = 1;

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

function getTierFont(tier) {
    return `${tier.size}px ${LABEL_FONT_FAMILY}`;
}

function makeLabelCandidate(component, brainDict, ctx) {
    const info = brainDict[component.regionId];
    const text = info && info.acronym ? info.acronym.trim() : '';
    if (!text) return null;

    const bboxWidth = component.maxX - component.minX + 1;
    const bboxHeight = component.maxY - component.minY + 1;

    let chosen = null;
    for (const tier of LABEL_FONT_TIERS) {
        if (component.area < tier.minArea) continue;

        ctx.font = getTierFont(tier);
        const textWidth = Math.ceil(ctx.measureText(text).width);
        const lineHeight = tier.size + LABEL_MIN_HEIGHT_EXTRA_PX;

        if (textWidth + LABEL_MIN_WIDTH_EXTRA_PX > bboxWidth) continue;
        if (lineHeight > bboxHeight) continue;

        chosen = {
            tier,
            font: getTierFont(tier),
            width: textWidth + tier.padding * 2,
            height: lineHeight,
        };
        break;
    }

    if (!chosen) return null;

    const width = chosen.width;
    const height = chosen.height;
    const centerX = component.sumX / component.area;
    const centerY = component.sumY / component.area;
    const minX = component.minX;
    const maxX = component.maxX - width + 1;
    const minY = component.minY;
    const maxY = component.maxY - height + 1;

    return {
        text,
        x: clamp(centerX - width / 2, minX, maxX),
        y: clamp(centerY - height / 2, minY, maxY),
        width,
        height,
        font: chosen.font,
        fontSize: chosen.tier.size,
        regionId: component.regionId,
        area: component.area,
    };
}

function findComponent(annotationData, W, H, startIndex, visited, stack) {
    const regionId = annotationData[startIndex];
    let stackSize = 0;
    let area = 0;
    let sumX = 0;
    let sumY = 0;
    let minX = W;
    let maxX = -1;
    let minY = H;
    let maxY = -1;

    visited[startIndex] = 1;
    stack[stackSize++] = startIndex;

    while (stackSize > 0) {
        const index = stack[--stackSize];
        const x = index % W;
        const y = (index / W) | 0;

        area++;
        sumX += x;
        sumY += y;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;

        for (let dy = -1; dy <= 1; dy++) {
            const ny = y + dy;
            if (ny < 0 || ny >= H) continue;

            const rowOffset = ny * W;
            for (let dx = -1; dx <= 1; dx++) {
                if (dx === 0 && dy === 0) continue;
                const nx = x + dx;
                if (nx < 0 || nx >= W) continue;

                const nextIndex = rowOffset + nx;
                if (visited[nextIndex]) continue;
                if (annotationData[nextIndex] !== regionId) continue;

                visited[nextIndex] = 1;
                stack[stackSize++] = nextIndex;
            }
        }
    }

    return { regionId, area, sumX, sumY, minX, maxX, minY, maxY };
}

/**
 * Compute atlas-style region labels for the current annotation slice.
 *
 * @param {Uint8Array|Uint16Array|Uint32Array} annotationData
 * @param {number} W
 * @param {number} H
 * @param {Object} brainDict
 * @param {CanvasRenderingContext2D} ctx
 * @returns {Array<{text:string,x:number,y:number,width:number,height:number,regionId:number,area:number}>}
 */
export function computeSliceLabels(annotationData, W, H, brainDict, ctx) {
    if (!annotationData || !brainDict || !ctx) return [];

    const cacheKey = `${W}x${H}|adaptive-v2|${getBrainDictVersion(brainDict)}`;
    const cached = getCachedLabels(annotationData, cacheKey);
    if (cached) return cached;

    ctx.save();
    const total = annotationData.length;
    const visited = new Uint8Array(total);
    const stack = new Int32Array(total);
    const candidates = [];

    for (let index = 0; index < total; index++) {
        if (visited[index]) continue;

        const regionId = annotationData[index];
        if (regionId <= 1 || !brainDict[regionId]) {
            visited[index] = 1;
            continue;
        }

        const component = findComponent(annotationData, W, H, index, visited, stack);
        if (component.area < LABEL_MIN_AREA_PX) continue;

        const candidate = makeLabelCandidate(component, brainDict, ctx);
        if (candidate) candidates.push(candidate);
    }

    ctx.restore();

    candidates.sort((a, b) => {
        if (b.fontSize !== a.fontSize) return b.fontSize - a.fontSize;
        return b.area - a.area;
    });

    const labels = [];
    for (const candidate of candidates) {
        candidate.x = clamp(candidate.x, 0, W - candidate.width);
        candidate.y = clamp(candidate.y, 0, H - candidate.height);
        if (labels.some(label => boxesOverlap(candidate, label))) continue;

        labels.push(candidate);
        if (labels.length >= LABEL_MAX_COUNT) break;
    }

    setCachedLabels(annotationData, cacheKey, labels);
    return labels;
}

export function drawSliceLabels(ctx, labels) {
    if (!ctx || !labels || labels.length === 0) return;

    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.78)';
    ctx.fillStyle = 'rgba(0, 0, 0, 0.92)';

    for (const label of labels) {
        ctx.font = label.font || LABEL_FONT;
        ctx.lineWidth = label.fontSize >= 13 ? 4 : 3;
        const x = label.x + label.width / 2;
        const y = label.y + label.height / 2;
        ctx.strokeText(label.text, x, y);
        ctx.fillText(label.text, x, y);
    }

    ctx.restore();
}
