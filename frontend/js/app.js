// =============================================================================
// app.js  -  SAMCS 前端应用入口（orchestrator）
//
// 本文件仅负责：
//   - 模块导入与 DOM 引用
//   - 脑区字典加载 (PapaParse)
//   - 运动学主循环 (updateKinematics)  -  串联所有模块
//   - 视图切换 (switchTo3D / switchToSlice)  -  左侧竖排按钮驱动
//   - 事件绑定  -  数字输入 / 按钮 / resize
//   - 启动  -  加载字典 + 脑模型 + 动画循环
//
// 数据获取逻辑已抽出到 data-fetch.js，
// 探针状态读取与派生计算在 probe-state.js 中，
// UI 文本更新在 ui-state.js 中，
// 3D 渲染逻辑分散在 three-scene / brain-model / probe-model / slice-3d 中，
// 2D 渲染逻辑在 slice-2d 中，
// 探针条带在 probe-areas / probe-area-strip 中。
//
// =============================================================================

import * as THREE from 'three';
import { axesGroup, animate, resizeThreeView } from './three-scene.js';
import { brainMesh, loadBrainModel, applyBrainScale } from './brain-model.js';
import { updateProbePose } from './probe-model.js';
import {
    slice3dMesh, slice3dPlane, isSlice3dActive, setSlice3dPlane, refreshSlice3D,
} from './slice-3d.js';
import {
    currentSliceData,
    currentBaseImageData, invalidateBaseLayer, setLayerMode,
    draw2DFromCurrentCoords, drawSliceForPlane, redrawSliceOverlay,
    renderSliceBoundaryLayer, setBoundaryCanvas,
} from './slice-2d.js';
import {
    update3DProbeShaftColors, drawProbeAreaStrip,
    updateProbeAreaStripSize, clearProbeAreas,
    useProbeAreaSegments,
} from './probe-areas.js';
import {
    loadSliceData, updateRegionInfo, renderRegionInfo, abortActiveRequests,
    currentSliceKey, resetSliceCoord,
} from './data-fetch.js';
import {
    projectProbeSlicePoint, AP_SIZE_FULL, DV_SIZE_FULL, ML_SIZE_FULL,
    PROBE_SHAFT_LENGTH_MM, PROBE_GUIDE_LENGTH_MM,
} from './coords.js';
import { contactPoint, updateCollisionDetection, hideContactMarker, setContactPointChangeCallback } from './collision-detect.js';
import { computeProbeState } from './probe-state.js';
import {
    abortProbeAxisRequest,
    getProbeAxisKey,
    getProbeSegmentsAtDepth,
    getRegionAtDepth,
    hasPreparedAxis,
    prepareProbeAxis,
} from './probe-axis-cache.js';
import {
    handleManualProbeInput,
    installProbeInputDebugApi,
    readProbeInputState,
    setProbeInputChangeCallback,
    setProbeInputModeChangeCallback,
    toggleProbeInputMode,
} from './probe-input-state.js';
import { updateTargetPointDisplay, updateContactPointText, showProbeOutOfBounds } from './ui-state.js';
import { initSliceViewport, resetSliceViewport, syncSliceViewport } from './slice-viewport.js';

// --- 全局状态 ---

/** 脑区字典: { index: { acronym, name, color_hex_triplet, rgb } } */
let brainDict = {};

/** 最近一次 CCF 体素坐标（供越界判断和重绘） */
let lastVoxelAP = -1, lastVoxelML = -1, lastVoxelDV = -1;

/** 最近一次 Bregma 坐标（供视图切换和 resize 时重绘） */
let lastBregmaAP = 0, lastBregmaML = 0, lastBregmaDV = 0, lastBregmaLambdaDistance = 4.1;
let lastEntryAP = 0, lastEntryML = 0, lastEntryDV = 0;
let lastPitch = 90, lastRotation = 0;
let lastProbeDirection = new THREE.Vector3(0, -1, 0);

/** 当前切面类型 ('coronal' | 'sagittal' | 'horizontal' | 'probe') */
let currentPlane = 'coronal';
let pendingKinematicsFrame = 0;
let kinematicsRunning = false;
let kinematicsQueued = false;
let pendingSlicePipelineId = 0;
const DEPTH_LOOKUP_WINDOW_MM = 5;
const PROBE_SLICE_REFRESH_INTERVAL_MS = 300;
let latestProbeSliceState = null;
let pendingProbeSliceRefreshTimer = 0;
let lastProbeSliceRefreshAt = 0;
let lastProbeSlicePoseKey = '';

// --- DOM 引用 ---

const canvas2d = document.getElementById('sliceCanvas');
const ctx2d = canvas2d.getContext('2d', { alpha: true, willReadFrequently: true });
const boundaryCanvas2d = document.getElementById('sliceBoundaryCanvas');
const overlayCanvas2d = document.getElementById('sliceOverlayCanvas');
const overlayCtx2d = overlayCanvas2d.getContext('2d', { alpha: true });
const canvasWrapper = document.getElementById('canvas-wrapper');
const sliceStatusEl = document.getElementById('sliceStatus');
const workspaceEl = document.getElementById('workspace');
const threePane = document.getElementById('threePane');
const slicePane = document.getElementById('slicePane');
const btnBrain = document.getElementById('btnBrain');
const btnSlice3D = document.getElementById('btnSlice3D');
const btnInputMode = document.getElementById('btnInputMode');
const stereotaxicPanel = document.getElementById('stereotaxicPanel');
const SLICE_3D_STATES = [
    { plane: 'coronal', label: '3D Coronal' },
    { plane: 'sagittal', label: '3D Sagittal' },
    { plane: 'horizontal', label: '3D Horizontal' },
    { plane: 'probe', label: '3D Probe' },
];

function getCurrentSlice3DStateIndex() {
    const index = SLICE_3D_STATES.findIndex(item => item.plane === slice3dPlane);
    return index >= 0 ? index : 0;
}

function syncSlice3DButton(state = SLICE_3D_STATES[getCurrentSlice3DStateIndex()]) {
    btnSlice3D.textContent = state.label;
    btnSlice3D.classList.add('active');
}

function syncInputModeButton(mode) {
    if (!btnInputMode) return;
    const external = mode === 'external';
    btnInputMode.textContent = external ? 'External' : 'Manual';
    btnInputMode.dataset.mode = external ? 'external' : 'manual';
    btnInputMode.classList.add('active');
    if (stereotaxicPanel) stereotaxicPanel.classList.toggle('hidden', external);
}

function selectSlice3DState(state) {
    setSlice3dPlane(state.plane);
    currentPlane = state.plane;
    syncSlice3DButton(state);
    resetSliceCoord();
    resetProbeSliceThrottle();
    updateKinematics();
}

function scheduleKinematics() {
    kinematicsQueued = true;
    if (pendingKinematicsFrame || kinematicsRunning) return;
    pendingKinematicsFrame = requestAnimationFrame(runScheduledKinematics);
}

async function runScheduledKinematics() {
    pendingKinematicsFrame = 0;
    if (!kinematicsQueued) return;
    kinematicsQueued = false;
    kinematicsRunning = true;
    try {
        await updateKinematics();
    } finally {
        kinematicsRunning = false;
        if (kinematicsQueued && !pendingKinematicsFrame) {
            pendingKinematicsFrame = requestAnimationFrame(runScheduledKinematics);
        }
    }
}

function getDepthLookupWindow(depth) {
    const depthEl = document.getElementById('sliderDepth');
    const sliderMin = parseFloat(depthEl.min);
    const min = Number.isFinite(sliderMin) ? sliderMin : 0;
    const trueDepth = Number.isFinite(depth) ? depth : min;
    const windowIndex = Math.floor((trueDepth - min) / DEPTH_LOOKUP_WINDOW_MM);
    const windowMin = min + windowIndex * DEPTH_LOOKUP_WINDOW_MM;
    return {
        min: windowMin,
        max: windowMin + DEPTH_LOOKUP_WINDOW_MM,
    };
}

function applyRealtimeAxisLookup(state) {
    const { bregmaLambdaDistance, ap, ml, dv, pitch, rotation, depth, vAP, vDV, vML } = state;
    const limits = getDepthLookupWindow(depth);
    const axisKey = getProbeAxisKey(ap, ml, dv, pitch, rotation, bregmaLambdaDistance, limits.min, limits.max);

    if (hasPreparedAxis(axisKey)) {
        const regionId = getRegionAtDepth(depth);
        if (regionId !== null) renderRegionInfo(regionId, brainDict);
        useProbeAreaSegments(getProbeSegmentsAtDepth(depth), brainDict);
        return;
    }

    prepareProbeAxis(ap, ml, dv, pitch, rotation, bregmaLambdaDistance, limits.min, limits.max).then((ready) => {
        if (!ready) return;
        const latest = readProbeInputState();
        const latestKey = getProbeAxisKey(
            latest.ap, latest.ml, latest.dv, latest.pitch, latest.rotation, latest.bregmaLambdaDistance,
            limits.min, limits.max,
        );
        if (latestKey !== axisKey) return;
        const regionId = getRegionAtDepth(latest.depth);
        if (regionId !== null) renderRegionInfo(regionId, brainDict);
        useProbeAreaSegments(getProbeSegmentsAtDepth(latest.depth), brainDict);
    });

    // Fallback only while the axis table is warming up.
    updateRegionInfo(vAP, vDV, vML, brainDict);
}

/**
 * 从 CSV 文件异步加载 Allen CCF v3 脑区结构字典。
 *
 * 加载完成后触发首次运动学更新和基底图层失效，
 * 确保 2D 切片在有字典信息后立即显示正确的脑区颜色。
 */
async function autoLoadDictionary() {
    try {
        const response = await fetch('/models/structure_tree_safe_2017.csv');
        if (!response.ok) {
            throw new Error(`Dictionary request failed: ${response.status}`);
        }
        Papa.parse(await response.text(), {
            header: true,
            skipEmptyLines: true,
            complete: (results) => {
                results.data.forEach((row, index) => {
                    if (row.color_hex_triplet) {
                        row.rgb = [
                            parseInt(row.color_hex_triplet.substring(0, 2), 16) || 0,
                            parseInt(row.color_hex_triplet.substring(2, 4), 16) || 0,
                            parseInt(row.color_hex_triplet.substring(4, 6), 16) || 0,
                        ];
                    }
                    // annotation_volume_10um_by_index.npy uses 1-based
                    // structure_tree row numbers, matching the MATLAB atlas tools.
                    brainDict[index + 1] = row;
                });
                invalidateBaseLayer();
                updateKinematics();
            },
        });
    } catch (e) {
        console.error('脑区字典加载失败:', e);
        scheduleKinematics();
    }
}

/**
 * 将 contactPoint 状态渲染到右上角信息面板。
 * 有接触时仅显示 Bregma 毫米坐标；无接触时显示 "--"。
 */
function updateContactPointDisplay() {
    updateContactPointText(
        contactPoint.hasContact,
        contactPoint.bregma.ap,
        contactPoint.bregma.dv,
        contactPoint.bregma.ml,
    );
    if (currentPlane === 'probe' && slicePane.classList.contains('active')) {
        triggerDraw2D();
    }
}

// --- 运动学主循环 ---

/**
 * 将 computeProbeState 的返回值记录到模块级 last* 变量，
 * 供视图切换和 resize 时重绘使用。
 *
 * @param {Object} state - computeProbeState() 的返回值
 */
function _recordProbeState(state) {
    const {
        bregmaLambdaDistance, ap, ml, dv, pitch, rotation,
        direction, tpAP, tpDV, tpML, vAP, vDV, vML,
    } = state;
    lastVoxelAP = vAP; lastVoxelML = vML; lastVoxelDV = vDV;
    lastBregmaAP = tpAP; lastBregmaML = tpML; lastBregmaDV = tpDV; lastBregmaLambdaDistance = bregmaLambdaDistance;
    lastEntryAP = ap; lastEntryML = ml; lastEntryDV = dv;
    lastPitch = pitch; lastRotation = rotation;
    lastProbeDirection.copy(direction);
}

/**
 * 检查 TargetPoint 的 CCF 体素坐标是否在有效脑体积范围内。
 *
 * @param {number} vAP - CCF AP 体素索引
 * @param {number} vDV - CCF DV 体素索引
 * @param {number} vML - CCF ML 体素索引
 * @returns {boolean} 任一轴越界返回 true
 */
function _isProbeOutOfBounds(vAP, vDV, vML) {
    return vAP < 0 || vAP > AP_SIZE_FULL - 1 ||
           vDV < 0 || vDV > DV_SIZE_FULL - 1 ||
           vML < 0 || vML > ML_SIZE_FULL - 1;
}

/**
 * 探针越界时的统一处理：取消请求、清理 3D/2D 显示、显示越界提示。
 * 仅在 updateKinematics 越界分支中调用。
 */
function _onProbeOutOfBounds() {
    abortActiveRequests();
    abortProbeAxisRequest();
    resetProbeSliceThrottle();
    clearProbeAreas();
    update3DProbeShaftColors();
    drawProbeAreaStrip(brainDict);
    showProbeOutOfBounds();
    if (slice3dMesh) slice3dMesh.visible = false;
    ctx2d.clearRect(0, 0, canvas2d.width, canvas2d.height);
    if (boundaryCanvas2d) {
        const boundaryCtx = boundaryCanvas2d.getContext('2d', { alpha: true });
        boundaryCtx.clearRect(0, 0, boundaryCanvas2d.width, boundaryCanvas2d.height);
    }
    overlayCtx2d.clearRect(0, 0, overlayCanvas2d.width, overlayCanvas2d.height);
    hideContactMarker();
}

/**
 * 读取所有滑块值，依次执行：
 *   1. B-L 缩放脑模型
 *   2. 计算探针位姿
 *   3. Bregma -> CCF 反算
 *   4. 越界检查
 *   5. 更新探针轴线查表和脑区条带
 *   6. 请求切片数据
 *   7. 刷新 3D 切片平面
 *   8. 渲染 2D 切片
 *   9. 查询体素脑区名称
 */
async function updateKinematics() {
    const sliders = readProbeInputState();
    const { bregmaLambdaDistance, pitch, rotation } = sliders;

    applyBrainScale(bregmaLambdaDistance);

    // computeProbeState 内部: computeProbeDirection -> computeTargetPoint -> computeTargetVoxel
    const state = computeProbeState(sliders);
    const { direction, entryPoint, targetPoint, tpAP, tpDV, tpML, vAP, vDV, vML } = state;

    // TargetPoint Bregma 坐标（用于显示 + 后端采样）
    updateTargetPointDisplay(tpAP, tpDV, tpML);

    updateProbePose(targetPoint, direction);

    // 记录最近坐标（供视图切换 / resize 时重绘，使用 TargetPoint）
    _recordProbeState(state);

    if (_isProbeOutOfBounds(vAP, vDV, vML)) {
        _onProbeOutOfBounds();
        return;
    }

    // 碰撞检测：沿轴线搜索，异常不影响切片
    try {
        updateCollisionDetection(targetPoint, entryPoint, direction, bregmaLambdaDistance, pitch, rotation);
    } catch (err) {
        console.warn('碰撞检测异常（不影响切片）:', err);
        hideContactMarker();
    }

    applyRealtimeAxisLookup(state);

    requestSlicePipelineRefresh(state);
}

function getProbeSlicePoseKey(state) {
    const {
        bregmaLambdaDistance, ap, ml, dv, pitch, rotation,
    } = state;
    return [
        bregmaLambdaDistance, ap, ml, dv, pitch, rotation,
    ].map(value => Number.isFinite(value) ? value.toFixed(3) : 'nan').join('|');
}

function clearPendingProbeSliceRefresh() {
    if (!pendingProbeSliceRefreshTimer) return;
    window.clearTimeout(pendingProbeSliceRefreshTimer);
    pendingProbeSliceRefreshTimer = 0;
}

function resetProbeSliceThrottle() {
    clearPendingProbeSliceRefresh();
    latestProbeSliceState = null;
    lastProbeSliceRefreshAt = 0;
    lastProbeSlicePoseKey = '';
}

function requestSlicePipelineRefresh(state) {
    if (currentPlane !== 'probe') {
        resetProbeSliceThrottle();
        refreshSlicePipelineLatest(state);
        return;
    }

    latestProbeSliceState = state;
    const poseKey = getProbeSlicePoseKey(state);
    const poseChanged = poseKey !== lastProbeSlicePoseKey;
    const needsInitialSlice = !currentSliceKey || !currentSliceData;
    const now = performance.now();
    const elapsed = now - lastProbeSliceRefreshAt;

    // Depth-only updates keep the overlay responsive while the heavier probe
    // slice image requests are throttled.
    triggerDraw2D();

    if (poseChanged || needsInitialSlice || elapsed >= PROBE_SLICE_REFRESH_INTERVAL_MS) {
        clearPendingProbeSliceRefresh();
        lastProbeSlicePoseKey = poseKey;
        lastProbeSliceRefreshAt = now;
        refreshSlicePipelineLatest(state);
        return;
    }

    if (pendingProbeSliceRefreshTimer) return;
    pendingProbeSliceRefreshTimer = window.setTimeout(() => {
        pendingProbeSliceRefreshTimer = 0;
        if (currentPlane !== 'probe' || !latestProbeSliceState) return;
        lastProbeSlicePoseKey = getProbeSlicePoseKey(latestProbeSliceState);
        lastProbeSliceRefreshAt = performance.now();
        refreshSlicePipelineLatest(latestProbeSliceState);
    }, Math.max(0, PROBE_SLICE_REFRESH_INTERVAL_MS - elapsed));
}

async function refreshSlicePipelineLatest(state) {
    const pipelineId = ++pendingSlicePipelineId;
    const { tpAP, tpML, tpDV, bregmaLambdaDistance, pitch, rotation } = state;

    const sliceReady = await loadSliceData(tpAP, tpML, tpDV, bregmaLambdaDistance, currentPlane, { pitch, rotation });
    if (pipelineId !== pendingSlicePipelineId) return;
    if (!sliceReady) return;

    const renderOptions = getCurrentSliceRenderOptions(tpAP, tpML, tpDV, bregmaLambdaDistance);

    refreshSlice3D(
        tpAP, tpML, tpDV, bregmaLambdaDistance, currentPlane,
        !!currentSliceData, currentBaseImageData,
        renderOptions,
    );

    drawSliceForPlane(
        tpAP, tpML, tpDV, bregmaLambdaDistance, currentPlane, ctx2d, canvas2d,
        overlayCtx2d, overlayCanvas2d, sliceStatusEl, currentSliceKey, brainDict,
        _makeSlice3DRefresher(tpAP, tpML, tpDV, bregmaLambdaDistance),
        renderOptions,
    );
    syncSliceViewport();

}

// --- 2D 重绘辅助 ---

/**
 * 创建一个回调，用于在切片数据加载完成后刷新 3D 切片平面纹理。
 * 消除 updateKinematics / triggerDraw2D / resize 三处重复代码。
 */
function _makeSlice3DRefresher(ap, ml, dv, bregmaLambdaDistance) {
    return (imgData) => refreshSlice3D(
        ap, ml, dv, bregmaLambdaDistance, currentPlane,
        !!currentSliceData, imgData,
        getCurrentSliceRenderOptions(ap, ml, dv, bregmaLambdaDistance),
    );
}

/**
 * 使用最近记录的坐标重绘 2D 切片。
 * 用于图层开关、窗口缩放等场景。
 */
function getCurrentSliceRenderOptions(ap, ml, dv, bregmaLambdaDistance) {
    const options = {
        pitch: lastPitch,
        rotation: lastRotation,
        probeDirection: lastProbeDirection.clone(),
    };
    if (currentPlane !== 'probe') return options;

    options.probeModelOverlay = buildProbeModelOverlay(ap, ml, dv, bregmaLambdaDistance);
    return options;
}

function vectorToBregmaPoint(point) {
    return {
        ap: point.x,
        ml: point.z,
        dv: -point.y,
    };
}

function buildProbeModelOverlay(ap, ml, dv, bregmaLambdaDistance) {
    const target = { ap, ml, dv };
    const direction = lastProbeDirection.clone();
    if (direction.lengthSq() < 1e-12) return null;
    direction.normalize();

    const targetWorld = new THREE.Vector3(ap, -dv, ml);
    const shaftTail = targetWorld.clone().addScaledVector(direction, -PROBE_SHAFT_LENGTH_MM);
    const guideEnd = targetWorld.clone().addScaledVector(direction, PROBE_GUIDE_LENGTH_MM);
    const entry = { ap: lastEntryAP, ml: lastEntryML, dv: lastEntryDV };
    const contact = contactPoint.hasContact ? {
        ap: contactPoint.bregma.ap,
        ml: contactPoint.bregma.ml,
        dv: contactPoint.bregma.dv,
    } : null;
    const project = (point) => projectProbeSlicePoint(point, target, bregmaLambdaDistance, lastPitch, lastRotation);

    return {
        shaftTail: project(vectorToBregmaPoint(shaftTail)),
        target: project(target),
        guideEnd: project(vectorToBregmaPoint(guideEnd)),
        entry: project(entry),
        contact: contact ? project(contact) : null,
    };
}

function triggerDraw2D() {
    draw2DFromCurrentCoords(
        lastVoxelAP, lastVoxelML, lastVoxelDV,
        lastBregmaAP, lastBregmaML, lastBregmaDV, lastBregmaLambdaDistance,
        (ap, ml, dv, bregmaLambdaDistance) => drawSliceForPlane(
            ap, ml, dv, bregmaLambdaDistance, currentPlane, ctx2d, canvas2d,
            overlayCtx2d, overlayCanvas2d, sliceStatusEl, currentSliceKey, brainDict,
            _makeSlice3DRefresher(ap, ml, dv, bregmaLambdaDistance),
            getCurrentSliceRenderOptions(ap, ml, dv, bregmaLambdaDistance),
        ),
        currentSliceKey,
    );
}

// --- 视图切换 ---

/**
 * 切换到 3D 模型视图（首页）。
 * 隐藏 2D 切片面板，显示 3D 面板，恢复 3D 切片平面可见性。
 */
function switchTo3D() {
    // 清空按钮 active 状态
    document.querySelectorAll('#sliceViewBtns button')
        .forEach(b => b.classList.remove('active'));

    // 切换面板
    threePane.classList.add('active');
    slicePane.classList.remove('active');
    workspaceEl.classList.add('view-3d');
    workspaceEl.classList.remove('view-2d');

    btnBrain.disabled = false;
    btnBrain.classList.add('active');
    btnSlice3D.disabled = false;

    // 将 3D 切片平面同步为当前 2D 切面（toggle 回 3D 时保持一致）
    setSlice3dPlane(currentPlane);
    const state = SLICE_3D_STATES.find(s => s.plane === currentPlane);
    if (state) {
        currentPlane = state.plane;
        syncSlice3DButton(state);
    }

    // 3D 切片平面可见性
    if (slice3dMesh) slice3dMesh.visible = isSlice3dActive() && !!currentSliceData;

    requestAnimationFrame(() => {
        resizeThreeView();
        updateProbeAreaStripSize(brainDict);
    });
    updateKinematics();
}

/**
 * 切换到指定切面的 2D 切片大图。
 * 若当前已在该切面，则返回 3D 视图（toggle 行为）。
 *
 * Bregma 对齐切面：coronal / sagittal / horizontal。
 * 探针切面 (probe)：依赖当前 pitch/rotation 位姿，无有效位姿时可能无意义。
 *
 * @param {string} plane - 'coronal' | 'sagittal' | 'horizontal' | 'probe'
 */
function switchToSlice(plane) {
    // 已在 2D 且同一平面 -> 回到 3D
    if (slicePane.classList.contains('active') && currentPlane === plane) {
        switchTo3D();
        return;
    }

    // 高亮按钮
    document.querySelectorAll('#sliceViewBtns button')
        .forEach(b => b.classList.toggle('active', b.dataset.plane === plane));
    currentPlane = plane;
    resetSliceViewport();

    // 切换面板
    threePane.classList.remove('active');
    slicePane.classList.add('active');
    workspaceEl.classList.remove('view-3d');
    workspaceEl.classList.add('view-2d');

    btnBrain.disabled = true;
    btnBrain.classList.remove('active');
    btnSlice3D.disabled = true;
    btnSlice3D.classList.remove('active');

    // 隐藏 3D 切片平面
    if (slice3dMesh) slice3dMesh.visible = false;

    resetSliceCoord();
    resetProbeSliceThrottle();
    updateKinematics();
}

// --- 事件绑定 ---

// 切面切换（冠状 / 矢状 / 水平 / 探针）+ 3D 回退 toggle
document.getElementById('sliceViewBtns').addEventListener('click', (e) => {
    if (e.target.tagName !== 'BUTTON') return;
    switchToSlice(e.target.dataset.plane);
});

// 探针参数数值输入
['sliderBregmaLambdaDistance', 'sliderAP', 'sliderML', 'sliderDV', 'sliderPitch', 'sliderRotation', 'sliderDepth'].forEach(id => {
    const input = document.getElementById(id);
    const onManualInput = (e) => {
        // 同步更新数值显示
        handleManualProbeInput(id, e.target.value);
        scheduleKinematics();
    };
    input.addEventListener('input', onManualInput);
    input.addEventListener('change', onManualInput);
});

// 右下角图层切换（灰度模板 <-> 脑区着色）
const btnLayer = document.getElementById('btnLayer');
const LAYER_STATES = [
    { label: 'Template', mode: 'template' },
    { label: 'Annotation', mode: 'annotation' },
];
let layerStateIdx = 0;

btnLayer.addEventListener('click', () => {
    layerStateIdx = (layerStateIdx + 1) % LAYER_STATES.length;
    const st = LAYER_STATES[layerStateIdx];
    btnLayer.textContent = st.label;
    btnLayer.classList.add('active');
    setLayerMode(st.mode);
    scheduleKinematics();
});

// 脑模型显隐
btnBrain.addEventListener('click', function () {
    if (slicePane.classList.contains('active')) return;
    if (!brainMesh) return;
    const nextVisible = !brainMesh.visible;
    brainMesh.visible = nextVisible;
    axesGroup.visible = nextVisible;
    this.textContent = nextVisible ? 'Show Model' : 'Hide Model';
    this.classList.add('active');
});

// 3D 切片平面循环选择（冠状 -> 矢状 -> 水平 -> 探针）
btnSlice3D.addEventListener('click', () => {
    if (slicePane.classList.contains('active')) return;

    const currentIndex = getCurrentSlice3DStateIndex();
    const nextState = SLICE_3D_STATES[(currentIndex + 1) % SLICE_3D_STATES.length];
    selectSlice3DState(nextState);
});

// Manual / External 数据源切换
if (btnInputMode) {
    btnInputMode.addEventListener('click', () => {
        toggleProbeInputMode();
    });
}

// 窗口缩放
window.addEventListener('resize', () => {
    resizeThreeView();
    updateProbeAreaStripSize(brainDict);
    syncSliceViewport();
    triggerDraw2D();  // 即使 2D 面板隐藏也重绘，下次切换时已就绪
});

/**
 * 切片增强数据就绪回调。
 * 标签更新需延迟一帧（避免 Canvas 未完成上一帧绑制时覆盖）。
 */
function _onSliceEnhancementsReady(event) {
    const detail = event.detail || {};
    if (detail.baseChanged) {
        triggerDraw2D();
        return;
    }
    if (detail.labelsChanged) {
        window.setTimeout(() => redrawSliceOverlay(overlayCtx2d, overlayCanvas2d, ctx2d), 80);
    } else {
        redrawSliceOverlay(overlayCtx2d, overlayCanvas2d, ctx2d);
    }
}
window.addEventListener('sliceEnhancementsReady', _onSliceEnhancementsReady);

// --- 启动 ---

autoLoadDictionary();
setProbeInputChangeCallback(scheduleKinematics);
setProbeInputModeChangeCallback(syncInputModeButton);
installProbeInputDebugApi();
syncInputModeButton('manual');
const initialBregmaLambdaDistance = parseFloat(document.getElementById('sliderBregmaLambdaDistance').value) || 4.1;
loadBrainModel('100um', initialBregmaLambdaDistance);
setBoundaryCanvas(boundaryCanvas2d);
initSliceViewport(canvasWrapper, canvas2d, {
    onViewportChange: () => {
        renderSliceBoundaryLayer();
        redrawSliceOverlay(overlayCtx2d, overlayCanvas2d, ctx2d);
    },
});
setContactPointChangeCallback(updateContactPointDisplay);  // 注册碰撞检测回调
animate();
