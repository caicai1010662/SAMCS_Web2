// =============================================================================
// app.js — SAMCS 前端应用入口（orchestrator）
//
// 本文件仅负责：
//   - 模块导入与 DOM 引用
//   - 脑区字典加载 (PapaParse)
//   - 运动学主循环 (updateKinematics) — 串联所有模块
//   - 视图切换 (setMainView)
//   - 事件绑定 — 滑块 / 按钮 / 复选框 / resize
//   - 启动 — 加载字典 + 脑模型 + 动画循环
//
// 数据获取逻辑已抽出到 data-fetch.js，
// 3D 渲染逻辑分散在 three-scene / brain-model / probe-model / slice-3d 中，
// 2D 渲染逻辑在 slice-2d / slice-boundary 中，
// 探针条带在 probe-areas / probe-area-strip 中。
//
// ╔══════════════════════════════════════════════════════════════════════════╗
// ║  参数速查 (搜索 "🔧可调" 快速定位)                                    ║
// ╠══════════════════════════════════════════════════════════════════════════╣
// ║  🔧 脑模型精度  loadBrainModel('10um')   (brain-model.js)              ║
// ║  🔧 模型透明度  opacity 0.25             (brain-model.js)              ║
// ║  🔧 Nissl 亮度   gray = data[i] * 0.5     (slice-2d.js)                ║
// ║  🔧 探针轴颜色  0x2266cc                 (probe-model.js)              ║
// ║  🔧 引导线颜色  0xff3333                 (probe-model.js)              ║
// ║  📐 BREGMA_CCF  (520, 44, 570.5)        (coords.js)                   ║
// ║  📐 STD_BL_DIST 4.1                      (coords.js)                   ║
// ╚══════════════════════════════════════════════════════════════════════════╝
// =============================================================================

import * as THREE from 'three';
import { scene, camera, threeContainer, animate, resizeThreeView } from './three-scene.js';
import { brainCenter, loadBrainModel, applyBrainScale } from './brain-model.js';
import { probeGroup, updateProbePose } from './probe-model.js';
import {
    slice3dMesh, showSlice3D, setShowSlice3D, refreshSlice3D,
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
    getTransformMatrices, AP_SIZE_FULL, DV_SIZE_FULL, ML_SIZE_FULL,
} from './coords.js';

// ═══════════════════════════════════════════════════════════════════════════
// 全局状态
// ═══════════════════════════════════════════════════════════════════════════

/** 脑区字典: { index: { acronym, name, color_hex_triplet, rgb } } */
let brainDict = {};

/** 最近一次 CCF 体素坐标（供越界判断和重绘） */
let lastVoxelML = -1, lastVoxelDV = -1, lastVoxelAP = -1;

/** 最近一次 Bregma 坐标（供视图切换和 resize 时重绘） */
let lastBregmaAP = 0, lastBregmaML = 0, lastBregmaDV = 0, lastBL = 4.1;

/** 当前主视图 ('3d' | '2d') */
let currentMainView = '3d';

/** 当前切面类型 ('coronal' | 'sagittal' | 'horizontal') */
let currentPlane = 'coronal';

// ═══════════════════════════════════════════════════════════════════════════
// DOM 引用
// ═══════════════════════════════════════════════════════════════════════════

const canvas2d = document.getElementById('sliceCanvas');
const ctx2d = canvas2d.getContext('2d');
const sliceStatusEl = document.getElementById('sliceStatus');
const regionAcronym3dEl = document.getElementById('regionAcronym3d');
const regionFullName3dEl = document.getElementById('regionFullName3d');
const workspaceEl = document.getElementById('workspace');
const threePane = document.getElementById('threePane');
const slicePane = document.getElementById('slicePane');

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

    // ── Step 2: 脑模型 B-L 缩放 ──
    applyBrainScale(bl);

    // ── Step 3: 探针位姿计算 ──
    const tipPoint = new THREE.Vector3(ap, -dv, ml);
    const bregmaPoint = new THREE.Vector3(ap, dv, ml);

    // ── Step 4: 进针方向 ──
    const direction = new THREE.Vector3(0, -1, 0);
    const actualPitch = 90 - pitch;
    direction.applyAxisAngle(
        new THREE.Vector3(0, 0, 1), THREE.MathUtils.degToRad(actualPitch),
    );
    direction.applyAxisAngle(
        new THREE.Vector3(0, 1, 0), THREE.MathUtils.degToRad(-rot),
    );

    // ── Step 5: 更新探针 3D 模型 ──
    updateProbePose(tipPoint, direction);

    // ── Step 6: Bregma → CCF 反算 ──
    const { bregmaToCcf } = getTransformMatrices(bl);
    const tipVoxel = bregmaPoint.clone().applyMatrix4(bregmaToCcf);
    const vAP = Math.round(tipVoxel.x);
    const vDV = Math.round(tipVoxel.y);
    const vML = Math.round(tipVoxel.z);

    // 记录最近坐标（供视图切换 / resize 时重绘）
    lastVoxelML = vML; lastVoxelDV = vDV; lastVoxelAP = vAP;
    lastBregmaAP = ap; lastBregmaML = ml; lastBregmaDV = dv; lastBL = bl;

    // ── 越界检查 ──
    if (vAP < 0 || vAP > AP_SIZE_FULL - 1 ||
        vDV < 0 || vDV > DV_SIZE_FULL - 1 ||
        vML < 0 || vML > ML_SIZE_FULL - 1) {
        abortActiveRequests();
        abortProbeAreasRequest();
        clearProbeAreas();
        update3DProbeShaftColors();
        drawProbeAreaStrip(brainDict);
        regionAcronym3dEl.innerText = '探针位于脑外';
        regionAcronym3dEl.style.color = '#f44336';
        regionFullName3dEl.innerText = '';
        if (slice3dMesh) slice3dMesh.visible = false;
        ctx2d.clearRect(0, 0, canvas2d.width, canvas2d.height);
        return;
    }

    // ── Step 7: 并行请求探针脑区条带（非阻塞）──
    fetchProbeAreas(ap, ml, dv, pitch, rot, bl, brainDict);

    // ── Step 8: 请求切片数据 ──
    const sliceReady = await loadSliceData(ap, ml, dv, bl, currentPlane);
    if (!sliceReady) return;

    // ── Step 9: 刷新 3D 切片平面纹理 ──
    refreshSlice3D(
        ap, ml, dv, bl, currentPlane, currentMainView,
        !!currentSliceData, currentBaseImageData,
    );

    // ── Step 10: 渲染 2D 切片 Canvas ──
    drawSliceForPlane(
        ap, ml, dv, bl, currentPlane, ctx2d, canvas2d,
        sliceStatusEl, currentSliceKey, brainDict,
        (imgData) => refreshSlice3D(
            ap, ml, dv, bl, currentPlane, currentMainView,
            !!currentSliceData, imgData,
        ),
    );

    // ── Step 11: 查询体素脑区名称 ──
    updateRegionInfo(vAP, vDV, vML, brainDict);
}

// ═══════════════════════════════════════════════════════════════════════════
// 2D 重绘辅助
// ═══════════════════════════════════════════════════════════════════════════

/**
 * 使用最近记录的坐标重绘 2D 切片。
 * 用于视图切换、图层开关、窗口缩放等场景。
 */
function triggerDraw2D() {
    draw2DFromCurrentCoords(
        lastVoxelAP, lastVoxelML, lastVoxelDV,
        lastBregmaAP, lastBregmaML, lastBregmaDV, lastBL,
        (ap, ml, dv, bl) => drawSliceForPlane(
            ap, ml, dv, bl, currentPlane, ctx2d, canvas2d,
            sliceStatusEl, currentSliceKey, brainDict,
            (imgData) => refreshSlice3D(
                ap, ml, dv, bl, currentPlane, currentMainView,
                !!currentSliceData, imgData,
            ),
        ),
        currentSliceKey,
    );
}

// ═══════════════════════════════════════════════════════════════════════════
// 视图切换
// ═══════════════════════════════════════════════════════════════════════════

/**
 * 切换 3D 模型视图 ↔ 2D 切片视图。
 *
 * @param {string} view - '3d' | '2d'
 */
function setMainView(view) {
    currentMainView = view;

    // 切换按钮 active 状态
    document.querySelectorAll('#mainViewBtns button').forEach(button => {
        button.classList.toggle('active', button.dataset.mainView === view);
    });

    // 切换视图面板
    threePane.classList.toggle('active', view === '3d');
    slicePane.classList.toggle('active', view === '2d');
    workspaceEl.classList.toggle('view-3d', view === '3d');
    workspaceEl.classList.toggle('view-2d', view === '2d');
    document.getElementById('regionInfo3d').style.display = view === '3d' ? '' : 'none';

    if (view === '3d') {
        if (slice3dMesh) slice3dMesh.visible = showSlice3D && !!currentSliceData;
        requestAnimationFrame(() => {
            resizeThreeView();
            updateProbeAreaStripSize(brainDict);
        });
        updateKinematics();
    } else {
        if (slice3dMesh) slice3dMesh.visible = false;
        requestAnimationFrame(() => triggerDraw2D());
    }
}

// ═══════════════════════════════════════════════════════════════════════════
// 事件绑定
// ═══════════════════════════════════════════════════════════════════════════

// ── 主视图切换（3D / 2D）──
document.getElementById('mainViewBtns').addEventListener('click', (e) => {
    if (e.target.tagName !== 'BUTTON') return;
    setMainView(e.target.dataset.mainView);
});

// ── 切面切换（冠状 / 矢状 / 水平）──
document.getElementById('sliceViewBtns').addEventListener('click', (e) => {
    if (e.target.tagName !== 'BUTTON') return;
    document.querySelectorAll('#sliceViewBtns button')
        .forEach(b => b.classList.remove('active'));
    e.target.classList.add('active');
    currentPlane = e.target.dataset.plane;
    resetSliceCoord();
    updateKinematics();
});

// ── 滑块 input 事件（6 个滑块统一处理）──
['sliderBL', 'sliderAP', 'sliderML', 'sliderDV', 'sliderPitch', 'sliderRot'].forEach(id => {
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

// ── 图层开关 ──
document.getElementById('showTemplate').addEventListener('change', (e) => {
    setShowTemplate(e.target.checked);
    triggerDraw2D();
});

document.getElementById('showOverlay').addEventListener('change', (e) => {
    setShowOverlay(e.target.checked);
    triggerDraw2D();
});

document.getElementById('showSlice3D').addEventListener('change', (e) => {
    setShowSlice3D(e.target.checked);
    if (showSlice3D) {
        refreshSlice3D(
            lastBregmaAP, lastBregmaML, lastBregmaDV, lastBL,
            currentPlane, currentMainView, !!currentSliceData, currentBaseImageData,
        );
    }
    if (slice3dMesh) {
        slice3dMesh.visible = (
            currentMainView === '3d' && showSlice3D && !!currentSliceData
        );
    }
});

// ── 窗口缩放 ──
window.addEventListener('resize', () => {
    resizeThreeView();
    if (currentMainView === '3d') updateProbeAreaStripSize(brainDict);
    if (currentMainView === '2d') {
        draw2DFromCurrentCoords(
            lastVoxelAP, lastVoxelML, lastVoxelDV,
            lastBregmaAP, lastBregmaML, lastBregmaDV, lastBL,
            (ap, ml, dv, bl) => drawSliceForPlane(
                ap, ml, dv, bl, currentPlane, ctx2d, canvas2d,
                sliceStatusEl, currentSliceKey, brainDict,
                (imgData, key) => refreshSlice3D(
                    ap, ml, dv, bl, currentPlane, currentMainView,
                    !!currentSliceData, imgData,
                ),
            ),
            currentSliceKey,
        );
    }
});

// ═══════════════════════════════════════════════════════════════════════════
// 启动
// ═══════════════════════════════════════════════════════════════════════════

autoLoadDictionary();
loadBrainModel('10um');   // 🔧可调: 初始脑模型精度
animate();
