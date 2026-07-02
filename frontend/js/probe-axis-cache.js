// =============================================================================
// probe-axis-cache.js - realtime Depth -> brain region lookup
//
// A fixed probe axis is prepared once by the backend. High-frequency Depth
// updates then stay local: current region lookup and probe-strip segments are
// derived from an in-memory region_id array.
// =============================================================================

import {
    PROBE_AXIS_START_MM,
    PROBE_AXIS_END_MM,
} from './coords.js';

const AXIS_STEP_MM = 0.001;
const AXIS_KEY_DIGITS = 3;
const AXIS_REQUEST_TIMEOUT_MS = 5000;

let currentAxis = null;
let currentAxisKey = '';
let pendingAxisKey = '';
let pendingController = null;
let requestId = 0;

function roundKey(value, digits = AXIS_KEY_DIGITS) {
    const n = Number(value);
    return Number.isFinite(n) ? n.toFixed(digits) : 'nan';
}

export function getProbeAxisKey(ap, ml, dv, pitch, rotation, bregmaLambdaDistance, depthMin, depthMax) {
    return [
        roundKey(ap), roundKey(ml), roundKey(dv),
        roundKey(pitch), roundKey(rotation), roundKey(bregmaLambdaDistance),
        roundKey(depthMin), roundKey(depthMax),
        roundKey(AXIS_STEP_MM, 4),
    ].join('|');
}

function axisRangeForDepthLimits(depthMin, depthMax) {
    return {
        axisStart: depthMin + PROBE_AXIS_START_MM,
        axisEnd: depthMax + PROBE_AXIS_END_MM,
    };
}

export function hasPreparedAxis(axisKey) {
    return !!currentAxis && currentAxisKey === axisKey;
}

export function abortProbeAxisRequest() {
    if (pendingController) {
        pendingController.abort();
        pendingController = null;
    }
    pendingAxisKey = '';
    requestId++;
}

export async function prepareProbeAxis(ap, ml, dv, pitch, rotation, bregmaLambdaDistance, depthMin, depthMax) {
    const axisKey = getProbeAxisKey(ap, ml, dv, pitch, rotation, bregmaLambdaDistance, depthMin, depthMax);
    if (hasPreparedAxis(axisKey)) return true;
    if (pendingAxisKey === axisKey) return false;

    abortProbeAxisRequest();
    const controller = new AbortController();
    pendingController = controller;
    pendingAxisKey = axisKey;
    const thisRequestId = ++requestId;
    const { axisStart, axisEnd } = axisRangeForDepthLimits(depthMin, depthMax);
    let timedOut = false;
    const timeoutId = window.setTimeout(() => {
        timedOut = true;
        controller.abort();
    }, AXIS_REQUEST_TIMEOUT_MS);

    const params = new URLSearchParams({
        ap,
        ml,
        dv,
        pitch,
        rotation,
        bregma_lambda_distance: bregmaLambdaDistance,
        axis_start: axisStart,
        axis_end: axisEnd,
        axis_step: AXIS_STEP_MM,
    });

    try {
        const resp = await fetch(`/prepare_probe_axis?${params}`, { signal: controller.signal });
        if (!resp.ok) throw new Error(`prepare_probe_axis failed: HTTP ${resp.status}`);
        const data = await resp.json();
        if (thisRequestId !== requestId || controller.signal.aborted) return false;

        currentAxis = {
            ...data,
            region_ids: Array.isArray(data.region_ids) ? data.region_ids : [],
        };
        currentAxisKey = axisKey;
        pendingAxisKey = '';
        return true;
    } catch (err) {
        if (timedOut) {
            console.warn('prepare_probe_axis timed out');
        } else if (err.name !== 'AbortError') {
            console.error('prepare_probe_axis failed', err);
        }
        return false;
    } finally {
        window.clearTimeout(timeoutId);
        if (pendingController === controller) {
            pendingController = null;
            pendingAxisKey = '';
        }
    }
}

function indexForAbsoluteDepth(absDepth) {
    if (!currentAxis) return -1;
    return Math.round((absDepth - currentAxis.axis_start) / currentAxis.axis_step);
}

export function getRegionAtDepth(depth) {
    if (!currentAxis) return null;
    const index = indexForAbsoluteDepth(depth);
    if (index < 0 || index >= currentAxis.region_ids.length) return null;
    return currentAxis.region_ids[index] || 0;
}

export function getProbeSegmentsAtDepth(depth) {
    if (!currentAxis) {
        return { segments: [], insertion_depth: 0, max_depth: PROBE_AXIS_END_MM };
    }

    const startAbs = depth + PROBE_AXIS_START_MM;
    const endAbs = depth + PROBE_AXIS_END_MM;

    const segments = (currentAxis.segments || [])
        .filter(seg => seg.depth_end >= startAbs && seg.depth_start <= endAbs)
        .map(seg => ({
            depth_start: Number(Math.max(PROBE_AXIS_START_MM, seg.depth_start - depth).toFixed(3)),
            depth_end: Number(Math.min(PROBE_AXIS_END_MM, seg.depth_end - depth).toFixed(3)),
            region_id: seg.region_id,
        }))
        .filter(seg => seg.depth_end > seg.depth_start);

    return {
        segments,
        // Absolute first-brain depth on this prepared axis. The strip renderer
        // currently consumes segments, while diagnostics may inspect this value.
        insertion_depth: currentAxis.insertion_depth ?? 0,
        max_depth: PROBE_AXIS_END_MM,
        axis_start: PROBE_AXIS_START_MM,
        axis_end: PROBE_AXIS_END_MM,
    };
}
