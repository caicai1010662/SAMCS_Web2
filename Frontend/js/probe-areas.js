// =============================================================================
// probe-areas.js — 探针脑区条带 (数据获取 + 3D 着色 + 2D 面板)
//
// 数据流:
//   fetchProbeAreas() → GET /get_probe_areas
//     → update3DProbeShaftColors()    (3D 探针杆分段着色)
//     → drawProbeAreaStrip()          (2D 条带 Canvas 面板)
//
// 参考: NTE MATLAB 实现 (neuropixels_trajectory_explorer.m)
// =============================================================================

import { getProbeAreasKey } from './coords.js';
import { getLruCache, setLruCache, PROBE_AREAS_CACHE_LIMIT } from './cache.js';
import { probeAreaGroup, probeShaftCylinder } from './probe-model.js';
import {
    drawProbeAreaStripView,
    updateProbeAreaStripSizeView
} from './probe-area-strip.js';

// ══════════════════════════════════════════════════════════
// 状态
// ══════════════════════════════════════════════════════════

export let probeAreaSegments = { segments: [], insertion_depth: 0 };

let activeProbeAreasAbortController = null;
let probeAreasRequestId = 0;
const probeAreasCache = new Map();
let currentProbeAreasKey = '';

// ══════════════════════════════════════════════════════════
// 数据获取
// ══════════════════════════════════════════════════════════

/**
 * 请求后端 /get_probe_areas 获取探针轨迹上的脑区分段数据。
 * 复用 LRU 缓存 + AbortController + requestId 去重模式。
 */
export async function fetchProbeAreas(ap, ml, dv, pitch, rot, bl, brainDict) {
    const cacheKey = getProbeAreasKey(ap, ml, dv, pitch, rot, bl);

    // 缓存命中
    const cached = getLruCache(probeAreasCache, cacheKey);
    if (cached !== null) {
        currentProbeAreasKey = cacheKey;
        probeAreaSegments = cached;
        update3DProbeShaftColors();
        drawProbeAreaStrip(brainDict);
        return;
    }

    // 去重: abort 旧请求
    if (activeProbeAreasAbortController) {
        activeProbeAreasAbortController.abort();
        activeProbeAreasAbortController = null;
        probeAreasRequestId++;
    }

    const controller = new AbortController();
    activeProbeAreasAbortController = controller;
    const requestId = ++probeAreasRequestId;

    try {
        const params = new URLSearchParams({
            ap: ap.toString(), ml: ml.toString(), dv: dv.toString(),
            pitch: pitch.toString(), rot: rot.toString(), bl: bl.toString()
        });
        const resp = await fetch(`/get_probe_areas?${params}`, { signal: controller.signal });
        if (!resp.ok) throw new Error(`探针脑区请求失败: ${resp.status}`);
        const data = await resp.json();

        if (requestId !== probeAreasRequestId || controller.signal.aborted) return;

        setLruCache(probeAreasCache, cacheKey, data, PROBE_AREAS_CACHE_LIMIT);
        currentProbeAreasKey = cacheKey;
        probeAreaSegments = data;
        update3DProbeShaftColors();
        drawProbeAreaStrip(brainDict);
    } catch (err) {
        if (err.name !== 'AbortError') console.error('探针脑区查询失败', err);
    } finally {
        if (activeProbeAreasAbortController === controller)
            activeProbeAreasAbortController = null;
    }
}

// ══════════════════════════════════════════════════════════
// 3D 探针着色
// ══════════════════════════════════════════════════════════

/**
 * 清理脑区分段着色，保持蓝色探针杆原样。
 * (用户要求 3D 探针不显示彩色分段，仅在 2D 条带面板显示)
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

export function drawProbeAreaStrip(brainDict) {
    drawProbeAreaStripView(brainDict, probeAreaSegments);
}

// ══════════════════════════════════════════════════════════
// 响应式缩放
// ══════════════════════════════════════════════════════════

export function updateProbeAreaStripSize(brainDict) {
    updateProbeAreaStripSizeView(brainDict, probeAreaSegments);
}

// ══════════════════════════════════════════════════════════
// Abort 控制
// ══════════════════════════════════════════════════════════

export function abortProbeAreasRequest() {
    if (activeProbeAreasAbortController) {
        activeProbeAreasAbortController.abort();
        activeProbeAreasAbortController = null;
    }
    probeAreasRequestId++;
}

export function clearProbeAreas() {
    probeAreaSegments = { segments: [], insertion_depth: 0 };
}
