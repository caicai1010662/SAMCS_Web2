// =============================================================================
// probe-areas.js  -  探针脑区条带（数据获取 + 3D 着色 + 2D 面板调度）
//
// 本模块负责：
//   - useProbeAreaSegments()  -  使用 probe-axis-cache.js 的本地分段结果
//   - update3DProbeShaftColors()  -  清理 3D 探针彩色分段（当前保留蓝色原样）
//   - drawProbeAreaStrip() / updateProbeAreaStripSize()  -  代理到 probe-area-strip.js
//
// 依赖: probe-model.js, probe-area-strip.js
// =============================================================================

import { probeAreaGroup, probeShaftCylinder } from './probe-model.js';
import {
    drawProbeAreaStripView,
    updateProbeAreaStripSizeView,
} from './probe-area-strip.js';

/** 当前探针轨迹的脑区分段结果 */
let probeAreaSegments = { segments: [], insertion_depth: 0 };

/** 脑区字典引用（由 useProbeAreaSegments 首次调用时缓存） */
let _brainDict = null;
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

export function useProbeAreaSegments(data, brainDict) {
    _brainDict = brainDict;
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
/**
 * 清空探针脑区数据（越界时调用）。
 */
export function clearProbeAreas() {
    probeAreaSegments = { segments: [], insertion_depth: 0 };
}
