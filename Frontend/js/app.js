// =============================================================================
// app.js 鈥?SAMCS 鍓嶇搴旂敤鍏ュ彛锛坥rchestrator锛?
//
// 鏈枃浠朵粎璐熻矗锛?
//   - 妯″潡瀵煎叆涓?DOM 寮曠敤
//   - 鑴戝尯瀛楀吀鍔犺浇 (PapaParse)
//   - 杩愬姩瀛︿富寰幆 (updateKinematics) 鈥?涓茶仈鎵€鏈夋ā鍧?
//   - 瑙嗗浘鍒囨崲 (switchTo3D / switchToSlice) 鈥?宸︿晶绔栨帓鎸夐挳椹卞姩
//   - 浜嬩欢缁戝畾 鈥?婊戝潡 / 鎸夐挳 / 澶嶉€夋 / resize
//   - 鍚姩 鈥?鍔犺浇瀛楀吀 + 鑴戞ā鍨?+ 鍔ㄧ敾寰幆
//
// 鏁版嵁鑾峰彇閫昏緫宸叉娊鍑哄埌 data-fetch.js锛?
// 鎺㈤拡鐘舵€佽鍙栦笌娲剧敓璁＄畻鍦?probe-state.js 涓紝
// UI 鏂囨湰鏇存柊鍦?ui-state.js 涓紝
// 3D 娓叉煋閫昏緫鍒嗘暎鍦?three-scene / brain-model / probe-model / slice-3d 涓紝
// 2D 娓叉煋閫昏緫鍦?slice-2d / slice-boundary 涓紝
// 鎺㈤拡鏉″甫鍦?probe-areas / probe-area-strip 涓€?
//
// =============================================================================

import * as THREE from 'three';
import { scene, camera, threeContainer, axesGroup, animate, resizeThreeView } from './three-scene.js';
import { brainCenter, brainMesh, loadBrainModel, applyBrainScale } from './brain-model.js';
import { probeGroup, updateProbePose } from './probe-model.js';
import {
    slice3dMesh, slice3dPlane, isSlice3dActive, setSlice3dPlane, refreshSlice3D,
} from './slice-3d.js';
import {
    currentSliceData,
    currentBaseImageData, invalidateBaseLayer, setLayerMode, setRegionTree,
    draw2DFromCurrentCoords, drawSliceForPlane, redrawSliceOverlay,
    renderSliceBoundaryLayer, setBoundaryCanvas,
} from './slice-2d.js';
import { buildRegionTree } from './region-tree.js';
import {
    probeAreaSegments, fetchProbeAreas,
    update3DProbeShaftColors, drawProbeAreaStrip,
    updateProbeAreaStripSize, abortProbeAreasRequest, clearProbeAreas,
} from './probe-areas.js';
import {
    loadSliceData, updateRegionInfo, abortActiveRequests,
    currentSliceKey, resetSliceCoord,
} from './data-fetch.js';
import {
    projectProbeSlicePoint, AP_SIZE_FULL, DV_SIZE_FULL, ML_SIZE_FULL,
    PROBE_SHAFT_LENGTH_MM, PROBE_GUIDE_LENGTH_MM,
    PROBE_AXIS_START_MM, PROBE_AXIS_END_MM,
} from './coords.js';
import { contactPoint, updateCollisionDetection, hideContactMarker, setContactPointChangeCallback } from './collision-detect.js';
import { readProbeSliders, computeProbeState } from './probe-state.js';
import { updateSliderValueDisplay, updateTargetPointDisplay, updateContactPointText, showProbeOutOfBounds } from './ui-state.js';
import { initSliceViewport, resetSliceViewport, syncSliceViewport } from './slice-viewport.js';

// --- 鍏ㄥ眬鐘舵€?---

/** 鑴戝尯瀛楀吀: { index: { acronym, name, color_hex_triplet, rgb } } */
let brainDict = {};

/** 鏈€杩戜竴娆?CCF 浣撶礌鍧愭爣锛堜緵瓒婄晫鍒ゆ柇鍜岄噸缁橈級 */
let lastVoxelML = -1, lastVoxelDV = -1, lastVoxelAP = -1;

/** 鏈€杩戜竴娆?Bregma 鍧愭爣锛堜緵瑙嗗浘鍒囨崲鍜?resize 鏃堕噸缁橈級 */
let lastBregmaAP = 0, lastBregmaML = 0, lastBregmaDV = 0, lastBL = 4.1;
let lastEntryAP = 0, lastEntryML = 0, lastEntryDV = 0;
let lastPitch = 90, lastRot = 0;
let lastProbeDirection = new THREE.Vector3(0, -1, 0);

const PROBE_MODEL_LENGTH_MM = PROBE_SHAFT_LENGTH_MM;

/** 褰撳墠鍒囬潰绫诲瀷 ('coronal' | 'sagittal' | 'horizontal' | 'probe') */
let currentPlane = 'coronal';
let pendingKinematicsFrame = 0;
let kinematicsRunning = false;
let kinematicsQueued = false;
let pendingProbeAreasTimer = 0;
let pendingProbeAreasArgs = null;
const PROBE_AREAS_DEBOUNCE_MS = 120;

// --- DOM 寮曠敤 ---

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
const SLICE_3D_STATES = [
    { plane: 'coronal', label: '3D鍐犵姸' },
    { plane: 'sagittal', label: '3D鐭㈢姸' },
    { plane: 'horizontal', label: '3D姘村钩' },
    { plane: 'probe', label: '3D鎺㈤拡' },
];

function getCurrentSlice3DStateIndex() {
    const index = SLICE_3D_STATES.findIndex(item => item.plane === slice3dPlane);
    return index >= 0 ? index : 0;
}

function syncSlice3DButton(state = SLICE_3D_STATES[getCurrentSlice3DStateIndex()]) {
    btnSlice3D.textContent = state.label;
    btnSlice3D.classList.add('active');
}

function selectSlice3DState(state) {
    setSlice3dPlane(state.plane);
    currentPlane = state.plane;
    syncSlice3DButton(state);
    resetSliceCoord();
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

function scheduleProbeAreas(...args) {
    pendingProbeAreasArgs = args;
    if (pendingProbeAreasTimer) clearTimeout(pendingProbeAreasTimer);
    pendingProbeAreasTimer = window.setTimeout(() => {
        pendingProbeAreasTimer = 0;
        if (pendingProbeAreasArgs) fetchProbeAreas(...pendingProbeAreasArgs);
        pendingProbeAreasArgs = null;
    }, PROBE_AREAS_DEBOUNCE_MS);
}

function cancelScheduledProbeAreas() {
    if (pendingProbeAreasTimer) {
        clearTimeout(pendingProbeAreasTimer);
        pendingProbeAreasTimer = 0;
    }
    pendingProbeAreasArgs = null;
}

/**
 * 浠?CSV 鏂囦欢寮傛鍔犺浇 Allen CCF v3 鑴戝尯缁撴瀯瀛楀吀銆?
 *
 * 鍔犺浇瀹屾垚鍚庤Е鍙戦娆¤繍鍔ㄥ鏇存柊鍜屽熀搴曞浘灞傚け鏁堬紝
 * 纭繚 2D 鍒囩墖鍦ㄦ湁瀛楀吀淇℃伅鍚庣珛鍗虫樉绀烘纭殑鑴戝尯棰滆壊銆?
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
            complete: function (results) {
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
                console.log('Brain dictionary loaded:', Object.keys(brainDict).length, 'records');
                const regionTree = buildRegionTree(brainDict);
                setRegionTree(regionTree);
                console.log('Region tree built:', regionTree.parentMap.size, 'nodes');
                invalidateBaseLayer();
                updateKinematics();
            },
        });
    } catch (e) {
        console.error('鑴戝尯瀛楀吀鍔犺浇澶辫触:', e);
        scheduleKinematics();
    }
}

/**
 * 灏?contactPoint 鐘舵€佹覆鏌撳埌鍙充笂瑙掍俊鎭潰鏉裤€?
 * 鏈夋帴瑙︽椂浠呮樉绀?Bregma 姣背鍧愭爣锛涙棤鎺ヨЕ鏃舵樉绀?"--"銆?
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

// --- 杩愬姩瀛︿富寰幆 ---

/**
 * 灏?computeProbeState 鐨勮繑鍥炲€艰褰曞埌妯″潡绾?last* 鍙橀噺锛?
 * 渚涜鍥惧垏鎹㈠拰 resize 鏃堕噸缁樹娇鐢ㄣ€?
 *
 * @param {Object} state - computeProbeState() 鐨勮繑鍥炲€?
 */
function _recordProbeState(state) {
    const { bl, ap, ml, dv, pitch, rot, direction, tpAP, tpDV, tpML, vAP, vDV, vML } = state;
    lastVoxelML = vML; lastVoxelDV = vDV; lastVoxelAP = vAP;
    lastBregmaAP = tpAP; lastBregmaML = tpML; lastBregmaDV = tpDV; lastBL = bl;
    lastEntryAP = ap; lastEntryML = ml; lastEntryDV = dv;
    lastPitch = pitch; lastRot = rot;
    lastProbeDirection.copy(direction);
}

/**
 * 妫€鏌?TargetPoint 鐨?CCF 浣撶礌鍧愭爣鏄惁鍦ㄦ湁鏁堣剳浣撶Н鑼冨洿鍐呫€?
 *
 * @param {number} vAP - CCF AP 浣撶礌绱㈠紩
 * @param {number} vDV - CCF DV 浣撶礌绱㈠紩
 * @param {number} vML - CCF ML 浣撶礌绱㈠紩
 * @returns {boolean} 浠讳竴杞磋秺鐣岃繑鍥?true
 */
function _isProbeOutOfBounds(vAP, vDV, vML) {
    return vAP < 0 || vAP > AP_SIZE_FULL - 1 ||
           vDV < 0 || vDV > DV_SIZE_FULL - 1 ||
           vML < 0 || vML > ML_SIZE_FULL - 1;
}

/**
 * 鎺㈤拡瓒婄晫鏃剁殑缁熶竴澶勭悊锛氬彇娑堣姹傘€佹竻鐞?3D/2D 鏄剧ず銆佹樉绀鸿秺鐣屾彁绀恒€?
 * 浠呭湪 updateKinematics 瓒婄晫鍒嗘敮涓皟鐢ㄣ€?
 */
function _onProbeOutOfBounds() {
    abortActiveRequests();
    cancelScheduledProbeAreas();
    abortProbeAreasRequest();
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
 * 璇诲彇鎵€鏈夋粦鍧楀€硷紝渚濇鎵ц锛?
 *   1. B-L 缂╂斁鑴戞ā鍨?
 *   2. 璁＄畻鎺㈤拡浣嶅Э
 *   3. Bregma 鈫?CCF 鍙嶇畻
 *   4. 瓒婄晫妫€鏌?
 *   5. 骞惰璇锋眰鎺㈤拡鑴戝尯鏉″甫
 *   6. 璇锋眰鍒囩墖鏁版嵁
 *   7. 鍒锋柊 3D 鍒囩墖骞抽潰
 *   8. 娓叉煋 2D 鍒囩墖
 *   9. 鏌ヨ浣撶礌鑴戝尯鍚嶇О
 */
async function updateKinematics() {
    const sliders = readProbeSliders();
    const { bl, ap, ml, dv, pitch, rot, depth } = sliders;

    applyBrainScale(bl);

    // computeProbeState 鍐呴儴: computeProbeDirection 鈫?computeTargetPoint 鈫?computeTargetVoxel
    const state = computeProbeState(sliders);
    const { direction, entryPoint, targetPoint, tpAP, tpDV, tpML, vAP, vDV, vML } = state;

    // TargetPoint Bregma 鍧愭爣锛堢敤浜庢樉绀?+ 鍚庣閲囨牱锛?
    updateTargetPointDisplay(tpAP, tpDV, tpML);
    updateRegionInfo(vAP, vDV, vML, brainDict);

    updateProbePose(targetPoint, direction);

    // 璁板綍鏈€杩戝潗鏍囷紙渚涜鍥惧垏鎹?/ resize 鏃堕噸缁橈紝浣跨敤 TargetPoint锛?
    _recordProbeState(state);

    if (_isProbeOutOfBounds(vAP, vDV, vML)) {
        _onProbeOutOfBounds();
        return;
    }

    // 纰版挒妫€娴嬶細娌胯酱绾挎悳绱紝寮傚父涓嶅奖鍝嶅垏鐗?
    try {
        updateCollisionDetection(targetPoint, entryPoint, direction, bl, pitch, rot);
    } catch (err) {
        console.warn('纰版挒妫€娴嬪紓甯革紙涓嶅奖鍝嶅垏鐗囷級:', err);
        hideContactMarker();
    }

    scheduleProbeAreas(tpAP, tpML, tpDV, pitch, rot, bl, PROBE_AXIS_START_MM, PROBE_AXIS_END_MM, brainDict);

    const sliceReady = await loadSliceData(tpAP, tpML, tpDV, bl, currentPlane, { pitch, rot });
    if (!sliceReady) return;

    const renderOptions = getCurrentSliceRenderOptions(tpAP, tpML, tpDV, bl);

    refreshSlice3D(
        tpAP, tpML, tpDV, bl, currentPlane,
        !!currentSliceData, currentBaseImageData,
        renderOptions,
    );

    drawSliceForPlane(
        tpAP, tpML, tpDV, bl, currentPlane, ctx2d, canvas2d,
        overlayCtx2d, overlayCanvas2d, sliceStatusEl, currentSliceKey, brainDict,
        (imgData) => refreshSlice3D(
            tpAP, tpML, tpDV, bl, currentPlane,
            !!currentSliceData, imgData,
            renderOptions,
        ),
        renderOptions,
    );
    syncSliceViewport();
}

// --- 2D 閲嶇粯杈呭姪 ---

/**
 * 浣跨敤鏈€杩戣褰曠殑鍧愭爣閲嶇粯 2D 鍒囩墖銆?
 * 鐢ㄤ簬鍥惧眰寮€鍏炽€佺獥鍙ｇ缉鏀剧瓑鍦烘櫙銆?
 */
function getCurrentSliceRenderOptions(ap, ml, dv, bl) {
    const options = {
        pitch: lastPitch,
        rot: lastRot,
        probeDirection: lastProbeDirection.clone(),
    };
    if (currentPlane !== 'probe') return options;

    options.probeModelOverlay = buildProbeModelOverlay(ap, ml, dv, bl);
    return options;
}

function vectorToBregmaPoint(point) {
    return {
        ap: point.x,
        ml: point.z,
        dv: -point.y,
    };
}

function buildProbeModelOverlay(ap, ml, dv, bl) {
    const target = { ap, ml, dv };
    const direction = lastProbeDirection.clone();
    if (direction.lengthSq() < 1e-12) return null;
    direction.normalize();

    const targetWorld = new THREE.Vector3(ap, -dv, ml);
    const shaftTail = targetWorld.clone().addScaledVector(direction, -PROBE_MODEL_LENGTH_MM);
    const guideEnd = targetWorld.clone().addScaledVector(direction, PROBE_GUIDE_LENGTH_MM);
    const entry = { ap: lastEntryAP, ml: lastEntryML, dv: lastEntryDV };
    const contact = contactPoint.hasContact ? {
        ap: contactPoint.bregma.ap,
        ml: contactPoint.bregma.ml,
        dv: contactPoint.bregma.dv,
    } : null;
    const project = (point) => projectProbeSlicePoint(point, target, bl, lastPitch, lastRot);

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
        lastBregmaAP, lastBregmaML, lastBregmaDV, lastBL,
        (ap, ml, dv, bl) => drawSliceForPlane(
            ap, ml, dv, bl, currentPlane, ctx2d, canvas2d,
            overlayCtx2d, overlayCanvas2d, sliceStatusEl, currentSliceKey, brainDict,
            (imgData) => refreshSlice3D(
                ap, ml, dv, bl, currentPlane,
                !!currentSliceData, imgData,
                getCurrentSliceRenderOptions(ap, ml, dv, bl),
            ),
            getCurrentSliceRenderOptions(ap, ml, dv, bl),
        ),
        currentSliceKey,
    );
}

// --- 瑙嗗浘鍒囨崲 ---

/**
 * 鍒囨崲鍒?3D 妯″瀷瑙嗗浘锛堥椤碉級銆?
 * 闅愯棌 2D 鍒囩墖闈㈡澘锛屾樉绀?3D 闈㈡澘锛屾仮澶?3D 鍒囩墖骞抽潰鍙鎬с€?
 */
function switchTo3D() {
    // 娓呯┖鎸夐挳 active 鐘舵€?
    document.querySelectorAll('#sliceViewBtns button')
        .forEach(b => b.classList.remove('active'));

    // 鍒囨崲闈㈡澘
    threePane.classList.add('active');
    slicePane.classList.remove('active');
    workspaceEl.classList.add('view-3d');
    workspaceEl.classList.remove('view-2d');
    btnBrain.disabled = false;
    btnBrain.classList.add('active');
    btnSlice3D.disabled = false;

    // 灏?3D 鍒囩墖骞抽潰鍚屾涓哄綋鍓?2D 鍒囬潰锛坱oggle 鍥?3D 鏃朵繚鎸佷竴鑷达級
    setSlice3dPlane(currentPlane);
    const state = SLICE_3D_STATES.find(s => s.plane === currentPlane);
    if (state) {
        currentPlane = state.plane;
        syncSlice3DButton(state);
    }

    // 3D 鍒囩墖骞抽潰鍙鎬?
    if (slice3dMesh) slice3dMesh.visible = isSlice3dActive() && !!currentSliceData;

    requestAnimationFrame(() => {
        resizeThreeView();
        updateProbeAreaStripSize(brainDict);
    });
    updateKinematics();
}

/**
 * 鍒囨崲鍒版寚瀹氬垏闈㈢殑 2D 鍒囩墖澶у浘銆?
 * 鑻ュ綋鍓嶅凡鍦ㄨ鍒囬潰锛屽垯杩斿洖 3D 瑙嗗浘锛坱oggle 琛屼负锛夈€?
 *
 * Bregma 瀵归綈鍒囬潰锛歝oronal / sagittal / horizontal銆?
 * 鎺㈤拡鍒囬潰 (probe)锛氫緷璧栧綋鍓?pitch/rot 浣嶅Э锛屾棤鏈夋晥浣嶅Э鏃跺彲鑳芥棤鎰忎箟銆?
 *
 * @param {string} plane - 'coronal' | 'sagittal' | 'horizontal' | 'probe'
 */
function switchToSlice(plane) {
    // 宸插湪 2D 涓斿悓涓€骞抽潰 鈫?鍥炲埌 3D
    if (slicePane.classList.contains('active') && currentPlane === plane) {
        switchTo3D();
        return;
    }

    // 楂樹寒鎸夐挳
    document.querySelectorAll('#sliceViewBtns button')
        .forEach(b => b.classList.toggle('active', b.dataset.plane === plane));
    currentPlane = plane;
    resetSliceViewport();

    // 鍒囨崲闈㈡澘
    threePane.classList.remove('active');
    slicePane.classList.add('active');
    workspaceEl.classList.remove('view-3d');
    workspaceEl.classList.add('view-2d');
    btnBrain.disabled = true;
    btnBrain.classList.remove('active');
    btnSlice3D.disabled = true;
    btnSlice3D.classList.remove('active');

    // 闅愯棌 3D 鍒囩墖骞抽潰
    if (slice3dMesh) slice3dMesh.visible = false;

    resetSliceCoord();
    updateKinematics();
}

// --- 浜嬩欢缁戝畾 ---

// 鍒囬潰鍒囨崲锛堝啝鐘?/ 鐭㈢姸 / 姘村钩 / 鎺㈤拡锛? 3D 鍥為€€ toggle
document.getElementById('sliceViewBtns').addEventListener('click', (e) => {
    if (e.target.tagName !== 'BUTTON') return;
    switchToSlice(e.target.dataset.plane);
});

// 婊戝潡 input 浜嬩欢
['sliderBL', 'sliderAP', 'sliderML', 'sliderDV', 'sliderPitch', 'sliderRot', 'sliderDepth'].forEach(id => {
    document.getElementById(id).addEventListener('input', (e) => {
        // 鍚屾鏇存柊鏁板€兼樉绀?
        updateSliderValueDisplay(id, e.target.value);
        scheduleKinematics();
    });
});

// 鍙充笅瑙掑浘灞傚垏鎹紙鐏板害妯℃澘 鈫?鑴戝尯鐫€鑹诧級
const btnLayer = document.getElementById('btnLayer');
const LAYER_STATES = [
    { label: '鐏板害妯℃澘', mode: 'template' },
    { label: '鑴戝尯鐫€鑹?, mode: 'annotation' },
];
let layerStateIdx = 0;

btnLayer.addEventListener('click', function () {
    layerStateIdx = (layerStateIdx + 1) % LAYER_STATES.length;
    const st = LAYER_STATES[layerStateIdx];
    this.textContent = st.label;
    this.classList.add('active');
    setLayerMode(st.mode);
    scheduleKinematics();
});

// 鑴戞ā鍨嬫樉闅?
btnBrain.addEventListener('click', function () {
    if (slicePane.classList.contains('active')) return;
    if (!brainMesh) return;
    const nextVisible = !brainMesh.visible;
    brainMesh.visible = nextVisible;
    axesGroup.visible = nextVisible;
    this.textContent = nextVisible ? '妯″瀷鏄剧ず' : '妯″瀷闅愯棌';
    this.classList.add('active');
});

// 3D 鍒囩墖骞抽潰寰幆閫夋嫨锛堝啝鐘?鈫?鐭㈢姸 鈫?姘村钩 鈫?鎺㈤拡锛?
btnSlice3D.addEventListener('click', () => {
    if (slicePane.classList.contains('active')) return;

    const currentIndex = getCurrentSlice3DStateIndex();
    const nextState = SLICE_3D_STATES[(currentIndex + 1) % SLICE_3D_STATES.length];
    selectSlice3DState(nextState);
});

// 绐楀彛缂╂斁
window.addEventListener('resize', () => {
    resizeThreeView();
    updateProbeAreaStripSize(brainDict);
    syncSliceViewport();
    // 2D 鍒囩墖涔熷缁堥噸缁橈紙鍗充娇闅愯棌涔熶笉娴垂鈥斺€斾笅娆″垏鍒?2D 鏃跺凡灏辩华锛?
    draw2DFromCurrentCoords(
        lastVoxelAP, lastVoxelML, lastVoxelDV,
        lastBregmaAP, lastBregmaML, lastBregmaDV, lastBL,
        (ap, ml, dv, bl) => drawSliceForPlane(
            ap, ml, dv, bl, currentPlane, ctx2d, canvas2d,
            overlayCtx2d, overlayCanvas2d, sliceStatusEl, currentSliceKey, brainDict,
            (imgData) => refreshSlice3D(
                ap, ml, dv, bl, currentPlane,
                !!currentSliceData, imgData,
                getCurrentSliceRenderOptions(ap, ml, dv, bl),
            ),
            getCurrentSliceRenderOptions(ap, ml, dv, bl),
        ),
        currentSliceKey,
    );
});

window.addEventListener('sliceEnhancementsReady', (event) => {
    const detail = event.detail || {};
    if (detail.baseChanged) {
        triggerDraw2D();
        return;
    }
    if (detail.contoursChanged) {
        renderSliceBoundaryLayer(true);
        if (threePane.classList.contains('active')) {
            triggerDraw2D();
            return;
        }
    }
    if (detail.labelsChanged) {
        window.setTimeout(() => redrawSliceOverlay(overlayCtx2d, overlayCanvas2d, ctx2d), 80);
    } else {
        redrawSliceOverlay(overlayCtx2d, overlayCanvas2d, ctx2d);
    }
});

// 绔嬩綋瀹氫綅闈㈡澘鎶樺彔/灞曞紑
document.getElementById('stereoToggle').addEventListener('click', () => {
    document.getElementById('stereotaxicPanel').classList.toggle('open');
});

// 鑴戝尯鏉″甫鎶樺彔/灞曞紑
document.getElementById('probeStripToggle').addEventListener('click', () => {
    document.getElementById('probeStripPanel').classList.toggle('open');
});

// --- 鍚姩 ---

autoLoadDictionary();
loadBrainModel('50um');
setBoundaryCanvas(boundaryCanvas2d);
initSliceViewport(canvasWrapper, canvas2d, {
    onViewportChange: () => {
        renderSliceBoundaryLayer();
        redrawSliceOverlay(overlayCtx2d, overlayCanvas2d, ctx2d);
    },
});
setContactPointChangeCallback(updateContactPointDisplay);  // 娉ㄥ唽纰版挒妫€娴嬪洖璋?
animate();
