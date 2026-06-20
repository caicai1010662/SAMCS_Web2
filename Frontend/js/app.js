// =============================================================================
// app.js — SAMCS 前端应用入口（orchestrator）
//
// 本文件仅负责：
//   - 模块导入与 DOM 引用
//   - 脑区字典加载 (PapaParse)
//   - 运动学主循环 (updateKinematics) — 串联所有模块
//   - 视图切换 (switchTo3D / switchToSlice) — 左侧竖排按钮驱动
//   - 事件绑定 — 滑块 / 按钮 / 复选框 / resize
//   - 启动 — 加载字典 + 脑模型 + 动画循环
//
// 数据获取逻辑已抽出到 data-fetch.js，
// 3D 渲染逻辑分散在 three-scene / brain-model / probe-model / slice-3d 中，
// 2D 渲染逻辑在 slice-2d / slice-boundary 中，
// 探针条带在 probe-areas / probe-area-strip 中。
//
// =============================================================================

import * as THREE from 'three';
import { scene, camera, threeContainer, animate, resizeThreeView } from './three-scene.js';
import { brainCenter, brainMesh, loadBrainModel, applyBrainScale } from './brain-model.js';
import { probeGroup, updateProbePose } from './probe-model.js';
import {
    slice3dMesh, slice3dPlane, isSlice3dActive, setSlice3dPlane, refreshSlice3D,
} from './slice-3d.js';
import {
    currentSliceData, currentAnnotationData, showTemplate, showOverlay,
    currentBaseImageData, invalidateBaseLayer, setShowTemplate, setShowOverlay,
    draw2DFromCurrentCoords, drawSliceForPlane,
} from './slice-2d.js';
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
    getTransformMatrices, getProbeSliceOverlay, AP_SIZE_FULL, DV_SIZE_FULL, ML_SIZE_FULL,
} from './coords.js';
import { contactPoint, updateCollisionDetection, hideContactMarker, setContactPointChangeCallback } from './collision-detect.js';

// ═══════════════════════════════════════════════════════════════════════════
// 全局状态
// ═══════════════════════════════════════════════════════════════════════════

/** 脑区字典: { index: { acronym, name, color_hex_triplet, rgb } } */
let brainDict = {};

/** 最近一次 CCF 体素坐标（供越界判断和重绘） */
let lastVoxelML = -1, lastVoxelDV = -1, lastVoxelAP = -1;

/** 最近一次 Bregma 坐标（供视图切换和 resize 时重绘） */
let lastBregmaAP = 0, lastBregmaML = 0, lastBregmaDV = 0, lastBL = 4.1;
let lastEntryAP = 0, lastEntryML = 0, lastEntryDV = 0;
let lastPitch = 90, lastRot = 0;
let lastProbeDirection = new THREE.Vector3(0, -1, 0);

/** 当前切面类型 ('coronal' | 'sagittal' | 'horizontal' | 'probe') */
let currentPlane = 'coronal';

// ═══════════════════════════════════════════════════════════════════════════
// DOM 引用
// ═══════════════════════════════════════════════════════════════════════════

const canvas2d = document.getElementById('sliceCanvas');
const ctx2d = canvas2d.getContext('2d', { alpha: true, willReadFrequently: true });
const sliceStatusEl = document.getElementById('sliceStatus');
const regionAcronym3dEl = document.getElementById('regionAcronym3d');
const regionFullName3dEl = document.getElementById('regionFullName3d');
const workspaceEl = document.getElementById('workspace');
const threePane = document.getElementById('threePane');
const slicePane = document.getElementById('slicePane');
const btnBrain = document.getElementById('btnBrain');
const btnSlice3D = document.getElementById('btnSlice3D');
const cpAPEl = document.getElementById('cpAP');
const cpMLEl = document.getElementById('cpML');
const cpDVEl = document.getElementById('cpDV');
const cpVoxelEl = document.getElementById('cpVoxel');
const SLICE_3D_STATES = [
    { plane: null, label: '关闭切片' },
    { plane: 'coronal', label: '冠状切片' },
    { plane: 'sagittal', label: '矢状切片' },
    { plane: 'horizontal', label: '水平切片' },
    { plane: 'probe', label: '电极切片' },
];

function syncSlice3DButton() {
    const state = SLICE_3D_STATES.find(item => item.plane === slice3dPlane) || SLICE_3D_STATES[0];
    btnSlice3D.textContent = state.label;
    btnSlice3D.classList.toggle('active', !!state.plane);
}

// ═══════════════════════════════════════════════════════════════════════════
// 脑区字典加载
// ═══════════════════════════════════════════════════════════════════════════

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
            complete: function (results) {
                results.data.forEach((row, index) => {
                    if (row.color_hex_triplet) {
                        row.rgb = [
                            parseInt(row.color_hex_triplet.substring(0, 2), 16) || 0,
                            parseInt(row.color_hex_triplet.substring(2, 4), 16) || 0,
                            parseInt(row.color_hex_triplet.substring(4, 6), 16) || 0,
                        ];
                    }
                    brainDict[index] = row;
                });
                console.log('Brain dictionary loaded:', Object.keys(brainDict).length, 'records');
                invalidateBaseLayer();
                updateKinematics();
            },
        });
    } catch (e) {
        console.error('脑区字典加载失败:', e);
        updateKinematics();
    }
}

// ═══════════════════════════════════════════════════════════════════════════
// 接触点坐标显示
// ═══════════════════════════════════════════════════════════════════════════

/**
 * 将 contactPoint 状态渲染到 ContactPoint 面板。
 * 有接触时显示 Bregma 毫米坐标 + CCF 体素坐标，
 * 无接触时显示 "--" 和 "无接触"。
 */
function updateContactPointDisplay() {
    // 防御：ContactPoint 面板元素可能被移除
    if (!cpAPEl || !cpMLEl || !cpDVEl || !cpVoxelEl) return;
    if (contactPoint.hasContact) {
        cpAPEl.textContent = contactPoint.bregma.ap.toFixed(3);
        cpMLEl.textContent = contactPoint.bregma.ml.toFixed(3);
        cpDVEl.textContent = contactPoint.bregma.dv.toFixed(3);
        cpVoxelEl.textContent =
            `[${contactPoint.ccf.vAP}, ${contactPoint.ccf.vDV}, ${contactPoint.ccf.vML}]`;
        cpAPEl.style.color = '';
        cpMLEl.style.color = '';
        cpDVEl.style.color = '';
        cpVoxelEl.style.color = '#00cc66'; // 绿色强调 CCF 坐标
    } else {
        cpAPEl.textContent = '--';
        cpMLEl.textContent = '--';
        cpDVEl.textContent = '--';
        cpVoxelEl.textContent = '无接触';
        cpAPEl.style.color = '#999';
        cpMLEl.style.color = '#999';
        cpDVEl.style.color = '#999';
        cpVoxelEl.style.color = '#999';
    }
}

// ═══════════════════════════════════════════════════════════════════════════
// 运动学主循环 — 用户交互 → 数据 → 渲染的中央调度器
// ═══════════════════════════════════════════════════════════════════════════

/**
 * 读取所有滑块值，依次执行：
 *   1. B-L 缩放脑模型
 *   2. 计算探针位姿
 *   3. Bregma → CCF 反算
 *   4. 越界检查
 *   5. 并行请求探针脑区条带
 *   6. 请求切片数据
 *   7. 刷新 3D 切片平面
 *   8. 渲染 2D 切片
 *   9. 查询体素脑区名称
 */
async function updateKinematics() {
    // ── Step 1: 读取 UI 控件 ──
    const bl = parseFloat(document.getElementById('sliderBL').value);
    const ap = parseFloat(document.getElementById('sliderAP').value);
    const ml = parseFloat(document.getElementById('sliderML').value);
    const dv = parseFloat(document.getElementById('sliderDV').value);
    const pitch = parseFloat(document.getElementById('sliderPitch').value);
    const rot = parseFloat(document.getElementById('sliderRot').value);
    const depth = parseFloat(document.getElementById('sliderDepth').value);

    // ── Step 2: 脑模型 B-L 缩放 ──
    applyBrainScale(bl);

    // ── Step 3: 进针方向 ──
    const direction = new THREE.Vector3(0, -1, 0);
    const actualPitch = 90 - pitch;
    direction.applyAxisAngle(
        new THREE.Vector3(0, 0, 1), THREE.MathUtils.degToRad(actualPitch),
    );
    direction.applyAxisAngle(
        new THREE.Vector3(0, 1, 0), THREE.MathUtils.degToRad(-rot),
    );

    // ── Step 4: TargetPoint = EntryPoint + direction × Depth ──
    const entryPoint = new THREE.Vector3(ap, -dv, ml);
    const targetPoint = entryPoint.clone().addScaledVector(direction, depth);

    // TargetPoint Bregma 坐标（用于显示 + 后端采样）
    const tpAP = targetPoint.x;
    const tpDV = -targetPoint.y;   // THREE Y = -DV
    const tpML = targetPoint.z;
    document.getElementById('tpAP').textContent = tpAP.toFixed(3);
    document.getElementById('tpML').textContent = tpML.toFixed(3);
    document.getElementById('tpDV').textContent = tpDV.toFixed(3);

    // ── Step 5: 更新探针 3D 模型（尖端在 TargetPoint）──
    updateProbePose(targetPoint, direction);

    // ── Step 5.5: 探针-脑表面碰撞检测（沿轴线搜索）──
    try {
        updateCollisionDetection(targetPoint, entryPoint, direction, bl, pitch, rot);
    } catch (err) {
        // 碰撞检测异常不应阻断切片数据加载和渲染
        console.warn('碰撞检测异常（不影响切片）:', err);
        hideContactMarker();
    }

    // ── Step 6: Bregma → CCF 反算（从 TargetPoint 出发）──
    const { bregmaToCcf } = getTransformMatrices(bl);
    const tipBregma = new THREE.Vector3(tpAP, tpDV, tpML);
    const tipVoxel = tipBregma.clone().applyMatrix4(bregmaToCcf);
    const vAP = Math.round(tipVoxel.x);
    const vDV = Math.round(tipVoxel.y);
    const vML = Math.round(tipVoxel.z);

    // 记录最近坐标（供视图切换 / resize 时重绘，使用 TargetPoint）
    lastVoxelML = vML; lastVoxelDV = vDV; lastVoxelAP = vAP;
    lastBregmaAP = tpAP; lastBregmaML = tpML; lastBregmaDV = tpDV; lastBL = bl;
    lastEntryAP = ap; lastEntryML = ml; lastEntryDV = dv;
    lastPitch = pitch; lastRot = rot;
    lastProbeDirection.copy(direction);

    // ── 越界检查 ──
    if (vAP < 0 || vAP > AP_SIZE_FULL - 1 ||
        vDV < 0 || vDV > DV_SIZE_FULL - 1 ||
        vML < 0 || vML > ML_SIZE_FULL - 1) {
        abortActiveRequests();
        abortProbeAreasRequest();
        clearProbeAreas();
        update3DProbeShaftColors();
        drawProbeAreaStrip(brainDict);
        // 探针越界提示 — 直接用简称位显示，全称位留空
        regionAcronym3dEl.innerText = '探针位于脑外';
        regionAcronym3dEl.style.color = '#f44336';
        regionFullName3dEl.innerText = '拖动滑块移回脑内';
        if (slice3dMesh) slice3dMesh.visible = false;
        ctx2d.clearRect(0, 0, canvas2d.width, canvas2d.height);
        hideContactMarker();
        return;
    }

    // ── Step 6.5: 探针-脑表面碰撞检测（回调自动刷新 ContactPoint UI）──
    updateCollisionDetection(targetPoint, direction, bl, pitch, rot);

    // ── Step 7: 并行请求探针脑区条带（非阻塞）──
    fetchProbeAreas(tpAP, tpML, tpDV, pitch, rot, bl, 2.0, brainDict);

    // ── Step 8: 请求切片数据（TargetPoint 位置）──
    const sliceReady = await loadSliceData(tpAP, tpML, tpDV, bl, currentPlane, { pitch, rot });
    if (!sliceReady) return;

    const renderOptions = getCurrentSliceRenderOptions(tpAP, tpML, tpDV, bl);

    // ── Step 9: 刷新 3D 切片平面纹理 ──
    refreshSlice3D(
        tpAP, tpML, tpDV, bl, currentPlane,
        !!currentSliceData, currentBaseImageData,
        renderOptions,
    );

    // ── Step 10: 渲染 2D 切片 Canvas ──
    drawSliceForPlane(
        tpAP, tpML, tpDV, bl, currentPlane, ctx2d, canvas2d,
        sliceStatusEl, currentSliceKey, brainDict,
        (imgData) => refreshSlice3D(
            tpAP, tpML, tpDV, bl, currentPlane,
            !!currentSliceData, imgData,
            renderOptions,
        ),
        renderOptions,
    );

    // ── Step 11: 查询体素脑区名称 ──
    updateRegionInfo(vAP, vDV, vML, brainDict);
}

// ═══════════════════════════════════════════════════════════════════════════
// 2D 重绘辅助
// ═══════════════════════════════════════════════════════════════════════════

/**
 * 使用最近记录的坐标重绘 2D 切片。
 * 用于图层开关、窗口缩放等场景。
 */
function getCurrentSliceRenderOptions(ap, ml, dv, bl) {
    const options = {
        pitch: lastPitch,
        rot: lastRot,
        probeDirection: lastProbeDirection.clone(),
    };
    if (currentPlane !== 'probe') return options;

    options.probeOverlay = getProbeSliceOverlay(
        { ap: lastEntryAP, ml: lastEntryML, dv: lastEntryDV },
        { ap, ml, dv },
        bl,
        lastPitch,
        lastRot,
    );
    return options;
}

function triggerDraw2D() {
    draw2DFromCurrentCoords(
        lastVoxelAP, lastVoxelML, lastVoxelDV,
        lastBregmaAP, lastBregmaML, lastBregmaDV, lastBL,
        (ap, ml, dv, bl) => drawSliceForPlane(
            ap, ml, dv, bl, currentPlane, ctx2d, canvas2d,
            sliceStatusEl, currentSliceKey, brainDict,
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

// ═══════════════════════════════════════════════════════════════════════════
// 视图切换
// ═══════════════════════════════════════════════════════════════════════════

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
    btnSlice3D.disabled = false;

    // 如果 3D 切片平面激活，恢复切面方向 + 按钮状态
    if (slice3dPlane) {
        currentPlane = slice3dPlane;
    }
    syncSlice3DButton();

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
 * @param {string} plane - 'coronal' | 'sagittal' | 'horizontal'
 */
function switchToSlice(plane) {
    // 已在 2D 且同一平面 → 回到 3D
    if (slicePane.classList.contains('active') && currentPlane === plane) {
        switchTo3D();
        return;
    }

    // 高亮按钮
    document.querySelectorAll('#sliceViewBtns button')
        .forEach(b => b.classList.toggle('active', b.dataset.plane === plane));
    currentPlane = plane;

    // 切换面板
    threePane.classList.remove('active');
    slicePane.classList.add('active');
    workspaceEl.classList.remove('view-3d');
    workspaceEl.classList.add('view-2d');
    btnBrain.disabled = true;
    btnSlice3D.disabled = true;

    // 隐藏 3D 切片平面 + 清除按钮视觉（保留 slice3dPlane 状态供切回时恢复）
    if (slice3dMesh) slice3dMesh.visible = false;
    btnSlice3D.classList.remove('active');

    resetSliceCoord();
    updateKinematics();
}

// ═══════════════════════════════════════════════════════════════════════════
// 事件绑定
// ═══════════════════════════════════════════════════════════════════════════

// ── 切面切换（冠状 / 矢状 / 水平）+ 3D 回退 toggle ──
document.getElementById('sliceViewBtns').addEventListener('click', (e) => {
    if (e.target.tagName !== 'BUTTON') return;
    switchToSlice(e.target.dataset.plane);
});

// ── 滑块 input 事件（6 个滑块统一处理）──
['sliderBL', 'sliderAP', 'sliderML', 'sliderDV', 'sliderPitch', 'sliderRot', 'sliderDepth'].forEach(id => {
    document.getElementById(id).addEventListener('input', (e) => {
        // 同步更新数值显示
        const valId = id.replace('slider', 'val');
        const valEl = document.getElementById(valId);
        if (valEl) {
            valEl.innerText = parseFloat(e.target.value).toFixed(3);
        }
        updateKinematics();
    });
});

// ── 图层切换（右下角单按钮三态循环：灰度模板 → 脑区着色 → 关闭）──
const btnLayer = document.getElementById('btnLayer');
const LAYER_STATES = [
    { label: '灰度模板', template: true,  overlay: false },
    { label: '脑区着色', template: false, overlay: true  },
    { label: '隐藏图层', template: false, overlay: false },
];
let layerStateIdx = 0;  // 初始: 灰度模板

btnLayer.addEventListener('click', function () {
    layerStateIdx = (layerStateIdx + 1) % LAYER_STATES.length;
    const st = LAYER_STATES[layerStateIdx];
    this.textContent = st.label;
    // 始终蓝底强调
    this.classList.add('active');
    setShowTemplate(st.template);
    setShowOverlay(st.overlay);
    triggerDraw2D();
});

// ── 脑模型显隐（始终蓝底）──
btnBrain.addEventListener('click', function () {
    if (slicePane.classList.contains('active')) return;
    if (!brainMesh) return;
    brainMesh.visible = !brainMesh.visible;
    this.textContent = brainMesh.visible ? '模型显示' : '模型隐藏';
    this.classList.add('active');
    if (!brainMesh.visible) hideContactMarker();
});

// ── 3D 切片平面循环选择（关闭 → 冠状 → 矢状 → 水平）──
btnSlice3D.addEventListener('click', () => {
    if (slicePane.classList.contains('active')) return;

    const currentIndex = SLICE_3D_STATES.findIndex(item => item.plane === slice3dPlane);
    const nextState = SLICE_3D_STATES[(currentIndex + 1) % SLICE_3D_STATES.length];
    setSlice3dPlane(nextState.plane);
    syncSlice3DButton();

    if (!nextState.plane) {
        if (slice3dMesh) slice3dMesh.visible = false;
        return;
    }

    currentPlane = nextState.plane;
    resetSliceCoord();
    updateKinematics();
});

// ── 窗口缩放 ──
window.addEventListener('resize', () => {
    resizeThreeView();
    updateProbeAreaStripSize(brainDict);
    // 2D 切片也始终重绘（即使隐藏也不浪费——下次切到 2D 时已就绪）
    draw2DFromCurrentCoords(
        lastVoxelAP, lastVoxelML, lastVoxelDV,
        lastBregmaAP, lastBregmaML, lastBregmaDV, lastBL,
        (ap, ml, dv, bl) => drawSliceForPlane(
            ap, ml, dv, bl, currentPlane, ctx2d, canvas2d,
            sliceStatusEl, currentSliceKey, brainDict,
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

// ── 立体定位面板折叠/展开 ──
document.getElementById('stereoToggle').addEventListener('click', () => {
    document.getElementById('stereotaxicPanel').classList.toggle('open');
});

// ═══════════════════════════════════════════════════════════════════════════
// 启动
// ═══════════════════════════════════════════════════════════════════════════

autoLoadDictionary();
loadBrainModel('10um');   // 初始脑模型精度
setContactPointChangeCallback(updateContactPointDisplay);  // 注册碰撞检测回调
animate();
