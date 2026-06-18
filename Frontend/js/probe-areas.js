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

// ══════════════════════════════════════════════════════════
// 状态
// ══════════════════════════════════════════════════════════

export let probeAreaSegments = { segments: [], insertion_depth: 0 };

let activeProbeAreasAbortController = null;
let probeAreasRequestId = 0;
const probeAreasCache = new Map();
let currentProbeAreasKey = '';

// ══════════════════════════════════════════════════════════
// 2D 条带 Canvas
// ══════════════════════════════════════════════════════════

const probeAreaStripCanvas = document.getElementById('probeAreaStrip');
const probeAreaStripCtx = probeAreaStripCanvas.getContext('2d');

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

// ══════════════════════════════════════════════════════════
// 2D 条带面板绘制 (NTE 风格)
// ══════════════════════════════════════════════════════════

/**
 * 绘制 2D 脑区条带面板。
 * 深度轴: 0 = 入脑点 (顶部), maxDepth = 最深点 (底部)
 */
export function drawProbeAreaStrip(brainDict) {
    const canvas = probeAreaStripCanvas;
    const ctx = probeAreaStripCtx;
    const segs = probeAreaSegments.segments;

    const rect = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const width = rect.width || canvas.width / dpr;
    const height = rect.height || canvas.height / dpr;

    ctx.clearRect(0, 0, width, height);

    if (!segs || segs.length === 0) return;

    const padTop = 16;
    const padBottom = 16;
    const axisX = 26;
    const stripX = 40;
    const stripW = Math.max(40, Math.min(58, width - stripX - 14));
    const stripRight = stripX + stripW;
    const usableH = Math.max(40, height - padTop - padBottom);
    const maxDepth = segs[segs.length - 1].depth_end;
    if (maxDepth <= 0) return;

    // ---- 逐段填色 ----
    segs.forEach(seg => {
        const y0 = padTop + (seg.depth_start / maxDepth) * usableH;
        const y1 = padTop + (seg.depth_end / maxDepth) * usableH;

        const info = brainDict[seg.region_id];
        let fillStyle = '#808080';
        if (info && info.rgb) {
            fillStyle = `rgb(${info.rgb[0]},${info.rgb[1]},${info.rgb[2]})`;
        }

        ctx.fillStyle = fillStyle;
        ctx.fillRect(stripX, y0, stripW, y1 - y0);

        // 段边界白线 (非第一段)
        if (seg.depth_start > 0) {
            ctx.strokeStyle = 'rgba(255,255,255,0.85)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(stripX, y0);
            ctx.lineTo(stripX + stripW, y0);
            ctx.stroke();
        }
    });

    // ---- 入脑标记红线 (depth=0) ----
    ctx.strokeStyle = '#ff3333';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(stripX, padTop);
    ctx.lineTo(stripX + stripW, padTop);
    ctx.stroke();

    // ---- 深度刻度 (左侧短横线 + 标签) ----
    ctx.fillStyle = '#555';
    ctx.font = '9px "Consolas", monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    const tickInterval = maxDepth > 0.6 ? 0.2 : 0.1;
    for (let d = 0; d <= maxDepth + tickInterval / 2; d += tickInterval) {
        const y = padTop + (d / maxDepth) * usableH;
        if (y > padTop + usableH + 1) continue;
        // 刻度线
        ctx.strokeStyle = '#999';
        ctx.lineWidth = 0.5;
        ctx.beginPath();
        ctx.moveTo(stripX - 3, y);
        ctx.lineTo(stripX, y);
        ctx.stroke();
        // 数值
        ctx.fillText(d.toFixed(1), stripX - 5, y);
    }

    // ---- 脑区缩写标签 (仅高度 > 12px 的段) ----
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 10px "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    segs.forEach(seg => {
        const y0 = padTop + (seg.depth_start / maxDepth) * usableH;
        const y1 = padTop + (seg.depth_end / maxDepth) * usableH;
        const segH = y1 - y0;
        if (segH < 12) return;
        const info = brainDict[seg.region_id];
        if (!info || !info.acronym) return;
        // 描边提高可读性
        ctx.strokeStyle = 'rgba(0,0,0,0.5)';
        ctx.lineWidth = 2.5;
        ctx.strokeText(info.acronym, stripX + stripW / 2, (y0 + y1) / 2);
        ctx.fillText(info.acronym, stripX + stripW / 2, (y0 + y1) / 2);
    });
}

// ══════════════════════════════════════════════════════════
// 响应式缩放
// ══════════════════════════════════════════════════════════

/**
 * 按 CSS 实际尺寸 × devicePixelRatio 重设 Canvas 像素尺寸。
 */
export function updateProbeAreaStripSize(brainDict) {
    const rect = probeAreaStripCanvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.floor(rect.width * dpr);
    const h = Math.floor(rect.height * dpr);
    if (probeAreaStripCanvas.width !== w || probeAreaStripCanvas.height !== h) {
        probeAreaStripCanvas.width = w;
        probeAreaStripCanvas.height = h;
        probeAreaStripCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
        drawProbeAreaStrip(brainDict);
    }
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
