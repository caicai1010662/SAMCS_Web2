// =============================================================================
// probe-areas.js  -  探针脑区条带（数据获取 + 3D 着色 + 2D 面板调度）
//
// 本模块负责：
//   - fetchProbeAreas()  -  调用 /get_probe_areas 获取探针轨迹脑区分段
//   - update3DProbeShaftColors()  -  清理 3D 探针彩色分段（当前保留蓝色原样）
//   - drawProbeAreaStrip() / updateProbeAreaStripSize()  -  代理到 probe-area-strip.js
//
// 数据获取使用 createCachedFetcher 封装 LRU + AbortController 去重。
// data-fetch.js 共享 cache.js 的 LRU helper，但切片/体素请求生命周期仍在模块内管理。
//
// 依赖: cache.js, coords.js, probe-model.js, probe-area-strip.js
// =============================================================================

import { getProbeAreasKey, PROBE_AXIS_START_MM, PROBE_AXIS_END_MM } from './coords.js';
import {
    createCachedFetcher, PROBE_AREAS_CACHE_LIMIT,
} from './cache.js';
import { probeAreaGroup, probeShaftCylinder } from './probe-model.js';
import {
    drawProbeAreaStripView,
    updateProbeAreaStripSizeView,
} from './probe-area-strip.js';

/** 当前探针轨迹的脑区分段结果 */
export let probeAreaSegments = { segments: [], insertion_depth: 0 };

/** 脑区字典引用（由 fetchProbeAreas 首次调用时缓存） */
let _brainDict = null;
let currentProbeAreasKey = '';
let pendingStripDrawFrame = 0;
let pendingStripDrawBrainDict = null;
let pendingStripDrawSegments = null;

function scheduleProbeAreaStripDraw(brainDict, segments) {
    pendingStripDrawBrainDict = brainDict;
    pendingStripDrawSegments = segments;
    if (pendingStripDrawFrame) return;

    pendingStripDrawFrame = requestAnimationFrame(() => {
        pendingStripDrawFrame = 0;
        drawProbeAreaStripView(pendingStripDrawBrainDict, pendingStripDrawSegments);
        pendingStripDrawBrainDict = null;
        pendingStripDrawSegments = null;
    });
}

function _onProbeAreasData(data, cacheKey) {
    currentProbeAreasKey = cacheKey;
    probeAreaSegments = data;
    update3DProbeShaftColors();
    drawProbeAreaStripView(_brainDict, probeAreaSegments);
}

const probeAreasFetcher = createCachedFetcher({
    cache: new Map(),
    limit: PROBE_AREAS_CACHE_LIMIT,

    buildRequest: (cacheKey) => {
        // cacheKey 格式: "probe:1.234:2.345:3.456:0.000:0.000:bl=4.100:start=-3.840:end=1.160"
        const [, ap, ml, dv, pitch, rot, blPart, startPart, endPart] = cacheKey.split(':');
        const bl = blPart ? blPart.replace('bl=', '') : '4.1';
        const axis_start = startPart ? startPart.replace('start=', '') : PROBE_AXIS_START_MM.toFixed(3);
        const axis_end = endPart ? endPart.replace('end=', '') : PROBE_AXIS_END_MM.toFixed(3);
        const params = new URLSearchParams({ ap, ml, dv, pitch, rot, bl, axis_start, axis_end });
        return {
            url: `/get_probe_areas?${params}`,
            options: { responseType: 'json' },
        };
    },

    onCacheHit: _onProbeAreasData,
    onSuccess: _onProbeAreasData,

    onError: (err) => {
        console.error('探针脑区查询失败', err);
    },
});

/**
 * 请求后端 /get_probe_areas 获取探针轨迹上的脑区分段。
 *
 * 内置 LRU 缓存 + AbortController 去重：
 *   - 相同位姿不重复请求
 *   - 快速拖拽时自动取消旧请求
 *   - 成功后自动触发 3D 着色和 2D 条带重绘
 *
 * @param {number} ap, ml, dv - 针尖 Bregma 坐标 (mm)
 * @param {number} pitch - 进针俯仰角 (度)
 * @param {number} rot - 进针旋转角 (度)
 * @param {number} bl - B-L 距离 (mm)
 * @param {number} axisStart - 相对针尖的采样起点 (mm)
 * @param {number} axisEnd - 相对针尖的采样终点 (mm)
 * @param {Object} brainDict - 脑区字典
 */
// Legacy fallback/debug path. Realtime Depth updates use probe-axis-cache.js.
export function fetchProbeAreas(ap, ml, dv, pitch, rot, bl, axisStart, axisEnd, brainDict) {
    _brainDict = brainDict;
    const cacheKey = getProbeAreasKey(ap, ml, dv, pitch, rot, bl, axisStart, axisEnd);
    probeAreasFetcher.fetch(cacheKey);
}

export function useProbeAreaSegments(data, brainDict) {
    _brainDict = brainDict;
    currentProbeAreasKey = data && data.cacheKey ? data.cacheKey : 'local-axis';
    probeAreaSegments = data || { segments: [], insertion_depth: 0 };
    update3DProbeShaftColors();
    scheduleProbeAreaStripDraw(_brainDict, probeAreaSegments);
}

/**
 * 清理 3D 探针杆上的脑区分段着色，保持蓝色原样。
 *
 * 当前产品决策：3D 探针不显示彩色分段，
 * 脑区信息仅在 2D 条带面板展示。
 */
export function update3DProbeShaftColors() {
    while (probeAreaGroup.children.length > 0) {
        const child = probeAreaGroup.children[0];
        if (child.geometry) child.geometry.dispose();
        if (child.material) child.material.dispose();
        probeAreaGroup.remove(child);
    }
    probeShaftCylinder.visible = true;
}

/**
 * 绘制探针脑区 2D 条带面板。
 *
 * @param {Object} brainDict - 脑区字典
 */
export function drawProbeAreaStrip(brainDict) {
    drawProbeAreaStripView(brainDict, probeAreaSegments);
}

/**
 * 窗口缩放时更新探针条带 Canvas 尺寸并重绘。
 *
 * @param {Object} brainDict - 脑区字典
 */
export function updateProbeAreaStripSize(brainDict) {
    updateProbeAreaStripSizeView(brainDict, probeAreaSegments);
}

/**
 * 取消进行中的探针脑区请求。
 */
export function abortProbeAreasRequest() {
    probeAreasFetcher.abort();
}

/**
 * 清空探针脑区数据（越界时调用）。
 */
export function clearProbeAreas() {
    probeAreaSegments = { segments: [], insertion_depth: 0 };
}
