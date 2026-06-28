// =============================================================================
// slice-labels.js  -  2D 切片脑区标签放置
//
// 从标注切片数据中生成紧凑的脑图谱风格缩写标签。
// 标签基于连通组件算法提取，按面积和文本适配性过滤，
// 最终使用碰撞避免算法绘制到 Canvas，避免标签互相遮挡。
//
// 输入: annotationData (标注数据), W/H (画布尺寸), brainDict (脑区字典), ctx
// 输出: labels 数组 [{text, x, y, width, height, regionId, area}, ...]
//
// 依赖: 无外部模块依赖（纯 Canvas 2D 计算）
// =============================================================================

export const LABEL_MIN_AREA_PX = 900;
export const LABEL_FONT = '14px Arial, Helvetica, sans-serif';
export const LABEL_MAX_COUNT = 56;
export const LABEL_PADDING_PX = 4;

const LABEL_FONT_FAMILY = 'Arial, Helvetica, sans-serif';
const LABEL_FONT_TIERS = [
    { size: 14, minArea: 3200, padding: 5 },
    { size: 12, minArea: 1800, padding: 4 },
    { size: 10, minArea: LABEL_MIN_AREA_PX, padding: 3 },
];
const FOCUS_LABEL_MIN_AREA_PX = 80;
const LABEL_MIN_WIDTH_EXTRA_PX = 4;
const LABEL_MIN_HEIGHT_EXTRA_PX = 3;
const LABEL_COLLISION_GAP_PX = 6;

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

function getTierFont(tier) {
    return `${tier.size}px ${LABEL_FONT_FAMILY}`;
}

function chooseAnchorForLabel(component, componentPixels, W, H, width, height) {
    const centroidX = component.sumX / component.area;
    const centroidY = component.sumY / component.area;
    let fallbackX = component.anchorX;
    let fallbackY = component.anchorY;
    let bestX = null;
    let bestY = null;
    let bestDistanceSq = Infinity;

    for (let i = 0; i < component.area; i++) {
        const pixelIndex = componentPixels[i];
        const x = pixelIndex % W;
        const y = (pixelIndex / W) | 0;
        const dx = x - centroidX;
        const dy = y - centroidY;
        const distanceSq = dx * dx + dy * dy;

        if (distanceSq < bestDistanceSq) {
            fallbackX = x;
            fallbackY = y;
        }

        if (
            x - width / 2 < 0 ||
            x + width / 2 > W ||
            y - height / 2 < 0 ||
            y + height / 2 > H
        ) {
            continue;
        }

        if (distanceSq < bestDistanceSq || bestX === null) {
            bestDistanceSq = distanceSq;
            bestX = x;
            bestY = y;
        }
    }

    return {
        x: bestX ?? fallbackX,
        y: bestY ?? fallbackY,
    };
}

function getRegionDepth(info) {
    const depth = Number(info && info.depth);
    return Number.isFinite(depth) ? depth : 99;
}

function makeLabelCandidate(component, componentPixels, W, H, brainDict, ctx, options) {
    const info = brainDict[component.regionId];
    const text = info && info.acronym ? info.acronym.trim() : '';
    if (!text) return null;

    const isFocus = component.regionId === options.focusRegionId;
    const minArea = isFocus ? FOCUS_LABEL_MIN_AREA_PX : options.minArea;
    if (component.area < minArea) return null;
    const displayScale = Number.isFinite(options.displayScale) && options.displayScale > 0
        ? options.displayScale
        : 1;

    const bboxWidth = component.maxX - component.minX + 1;
    const bboxHeight = component.maxY - component.minY + 1;

    let chosen = null;
    for (const tier of LABEL_FONT_TIERS) {
        if (!isFocus && component.area < tier.minArea) continue;

        ctx.font = getTierFont(tier);
        const textWidth = Math.ceil(ctx.measureText(text).width);
        const lineHeight = tier.size + LABEL_MIN_HEIGHT_EXTRA_PX;
        const textWidthAtlas = textWidth / displayScale;
        const lineHeightAtlas = lineHeight / displayScale;
        const paddingAtlas = tier.padding / displayScale;

        if (textWidthAtlas + LABEL_MIN_WIDTH_EXTRA_PX / displayScale > bboxWidth) continue;
        if (lineHeightAtlas > bboxHeight) continue;

        chosen = {
            tier,
            font: getTierFont(tier),
            width: textWidthAtlas + paddingAtlas * 2,
            height: lineHeightAtlas,
        };
        break;
    }

    if (!chosen) return null;

    const width = chosen.width;
    const height = chosen.height;
    const anchor = chooseAnchorForLabel(component, componentPixels, W, H, width, height);
    const centerX = anchor.x;
    const centerY = anchor.y;
    return {
        text,
        x: centerX - width / 2,
        y: centerY - height / 2,
        width,
        height,
        textX: centerX,
        textY: centerY,
        font: chosen.font,
        fontSize: chosen.tier.size,
        regionId: component.regionId,
        area: component.area,
        depth: getRegionDepth(info),
        isFocus,
    };
}

function makeLabelCandidateFromComponent(component, W, H, brainDict, ctx, options) {
    const info = brainDict[component.regionId];
    const text = info && info.acronym ? info.acronym.trim() : '';
    if (!text) return null;

    const isFocus = component.regionId === options.focusRegionId;
    const minArea = isFocus ? FOCUS_LABEL_MIN_AREA_PX : options.minArea;
    if (component.area < minArea) return null;
    const displayScale = Number.isFinite(options.displayScale) && options.displayScale > 0
        ? options.displayScale
        : 1;

    const bboxWidth = component.maxX - component.minX + 1;
    const bboxHeight = component.maxY - component.minY + 1;

    let chosen = null;
    for (const tier of LABEL_FONT_TIERS) {
        if (!isFocus && component.area < tier.minArea) continue;

        ctx.font = getTierFont(tier);
        const textWidth = Math.ceil(ctx.measureText(text).width);
        const lineHeight = tier.size + LABEL_MIN_HEIGHT_EXTRA_PX;
        const textWidthAtlas = textWidth / displayScale;
        const lineHeightAtlas = lineHeight / displayScale;
        const paddingAtlas = tier.padding / displayScale;

        if (textWidthAtlas + LABEL_MIN_WIDTH_EXTRA_PX / displayScale > bboxWidth) continue;
        if (lineHeightAtlas > bboxHeight) continue;

        chosen = {
            tier,
            font: getTierFont(tier),
            width: textWidthAtlas + paddingAtlas * 2,
            height: lineHeightAtlas,
        };
        break;
    }

    if (!chosen) return null;

    const width = chosen.width;
    const height = chosen.height;
    const centerX = clamp(component.anchorX, width / 2, W - width / 2);
    const centerY = clamp(component.anchorY, height / 2, H - height / 2);
    return {
        text,
        x: centerX - width / 2,
        y: centerY - height / 2,
        width,
        height,
        textX: centerX,
        textY: centerY,
        font: chosen.font,
        fontSize: chosen.tier.size,
        regionId: component.regionId,
        area: component.area,
        depth: getRegionDepth(info),
        isFocus,
    };
}

function findComponent(annotationData, W, H, startIndex, visited, stack, componentPixels) {
    const regionId = annotationData[startIndex];
    let stackSize = 0;
    let area = 0;
    let sumX = 0;
    let sumY = 0;
    let minX = W;
    let maxX = -1;
    let minY = H;
    let maxY = -1;
    let pixelCount = 0;

    visited[startIndex] = 1;
    stack[stackSize++] = startIndex;

    while (stackSize > 0) {
        const index = stack[--stackSize];
        const x = index % W;
        const y = (index / W) | 0;

        area++;
        componentPixels[pixelCount++] = index;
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

    const centroidX = sumX / area;
    const centroidY = sumY / area;
    let anchorX = centroidX;
    let anchorY = centroidY;
    let bestDistanceSq = Infinity;

    for (let i = 0; i < pixelCount; i++) {
        const pixelIndex = componentPixels[i];
        const x = pixelIndex % W;
        const y = (pixelIndex / W) | 0;
        const dx = x - centroidX;
        const dy = y - centroidY;
        const distanceSq = dx * dx + dy * dy;
        if (distanceSq < bestDistanceSq) {
            bestDistanceSq = distanceSq;
            anchorX = x;
            anchorY = y;
        }
    }

    return { regionId, area, sumX, sumY, minX, maxX, minY, maxY, anchorX, anchorY };
}

/**
 * 为当前标注切片计算脑图谱风格的脑区缩写标签。
 *
 * 算法流程：
 *   1. 八邻域洪水填充扫描，提取每个脑区 ID 的连通组件
 *   2. 按面积和文本适配性过滤（四档字体大小自适应）
 *   3. 按字号权重 > 面积排序，碰撞检测去重
 *   4. 使用 WeakMap 缓存计算结果，避免重复扫描
 *
 * @param {Uint8Array|Uint16Array|Uint32Array} annotationData - 标注数据（脑区 ID）
 * @param {number} W - 画布宽度 (px)
 * @param {number} H - 画布高度 (px)
 * @param {Object} brainDict - 脑区字典 { id: { acronym, name, rgb } }
 * @param {CanvasRenderingContext2D} ctx - 用于文本宽度测量的 2D 上下文
 * @returns {Array<{text:string,x:number,y:number,width:number,height:number,regionId:number,area:number}>}
 */
export function computeSliceLabels(annotationData, W, H, brainDict, ctx, options = {}) {
    if (!annotationData || !brainDict || !ctx) return [];

    const labelOptions = {
        focusRegionId: Number.isInteger(options.focusRegionId) ? options.focusRegionId : -1,
        minArea: Number.isFinite(options.minArea) ? options.minArea : LABEL_MIN_AREA_PX,
        maxCount: Number.isFinite(options.maxCount) ? options.maxCount : LABEL_MAX_COUNT,
        displayScale: quantizeDisplayScale(options.displayScale),
        components: Array.isArray(options.components) ? options.components : null,
    };
    const cacheKey = [
        `${W}x${H}`,
        'sparse-acronym-v2',
        getBrainDictVersion(brainDict),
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
        for (const component of labelOptions.components) {
            if (!brainDict[component.regionId]) continue;
            const candidate = makeLabelCandidateFromComponent(
                component, W, H, brainDict, ctx, labelOptions,
            );
            if (candidate) candidates.push(candidate);
        }
    } else {
        const total = annotationData.length;
        const visited = new Uint8Array(total);
        const stack = new Int32Array(total);
        const componentPixels = new Int32Array(total);

        for (let index = 0; index < total; index++) {
            if (visited[index]) continue;

            const regionId = annotationData[index];
            if (regionId <= 1 || !brainDict[regionId]) {
                visited[index] = 1;
                continue;
            }

            const component = findComponent(annotationData, W, H, index, visited, stack, componentPixels);
            if (
                component.area < labelOptions.minArea &&
                component.regionId !== labelOptions.focusRegionId
            ) continue;

            const candidate = makeLabelCandidate(
                component, componentPixels, W, H, brainDict, ctx, labelOptions,
            );
            if (candidate) candidates.push(candidate);
        }
    }

    ctx.restore();

    candidates.sort((a, b) => {
        if (a.isFocus !== b.isFocus) return a.isFocus ? -1 : 1;
        if (b.fontSize !== a.fontSize) return b.fontSize - a.fontSize;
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

/**
 * 将 computeSliceLabels 计算出的标签绘制到 Canvas。
 * 使用纯黑色缩写居中绘制，字号由标签对象的 font 属性指定。
 *
 * @param {CanvasRenderingContext2D} ctx - 2D 渲染上下文
 * @param {Array} labels - computeSliceLabels 的输出数组
 */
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
