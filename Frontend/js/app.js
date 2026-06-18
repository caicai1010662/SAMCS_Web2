// =============================================================================
// SAMCS 前端应用入口
//
// 职责: 模块导入、脑区字典加载、数据获取 (切片/脑区)、
//       运动学主循环、视图切换、事件绑定。
//
// 子模块:
//   coords.js       — 坐标变换
//   three-scene.js  — Three.js 场景
//   brain-model.js  — 脑模型
//   probe-model.js  — 探针 3D 模型
//   slice-3d.js     — 3D 正交切片
//   slice-2d.js     — 2D 切片渲染
//   probe-areas.js  — 脑区条带
//   cache.js        — 缓存工具
//
// ╔══════════════════════════════════════════════════════════════╗
// ║  参数速查 (搜索 "🔧可调" 快速定位)                         ║
// ╠══════════════════════════════════════════════════════════════╣
// ║  🔧 脑模型精度  loadBrainModel('30um')    (brain-model.js) ║
// ║  🔧 模型透明度  opacity 0.25              (brain-model.js) ║
// ║  🔧 Nissl 亮度   gray = data[i] * 0.5      (slice-2d.js)   ║
// ║  🔧 探针轴颜色  0x2266cc                  (probe-model.js) ║
// ║  🔧 引导线颜色  0xff3333                  (probe-model.js) ║
// ║  📐 BREGMA_CCF  (520, 44, 570.5)         (coords.js)      ║
// ║  📐 STD_BL_DIST 4.1                       (coords.js)      ║
// ╚══════════════════════════════════════════════════════════════╝
// =============================================================================

import * as THREE from 'three';
import { scene, camera, threeContainer, animate, resizeThreeView } from './three-scene.js';
import { brainCenter, loadBrainModel, applyBrainScale } from './brain-model.js';
import { probeGroup, updateProbePose } from './probe-model.js';
import { slice3dMesh, showSlice3D, setShowSlice3D, refreshSlice3D } from './slice-3d.js';
import {
    currentSliceData, currentAnnotationData, showTemplate, showOverlay,
    currentBaseImageData, invalidateBaseLayer, setShowTemplate, setShowOverlay, useSliceData,
    draw2DFromCurrentCoords, drawSliceForPlane
} from './slice-2d.js';
import {
    probeAreaSegments, fetchProbeAreas as _fetchProbeAreas,
    update3DProbeShaftColors, drawProbeAreaStrip,
    updateProbeAreaStripSize as _updateProbeAreaStripSize,
    abortProbeAreasRequest, clearProbeAreas
} from './probe-areas.js';
import {
    getTransformMatrices, getSliceKey, getVoxelKey,
    getSliceGeometry, AP_SIZE_FULL, DV_SIZE_FULL, ML_SIZE_FULL,
} from './coords.js';
import {
    getLruCache, setLruCache, SLICE_CACHE_LIMIT, VOXEL_CACHE_LIMIT
} from './cache.js';

// ══════════════════════════════════════════════════════════
// 全局状态
// ══════════════════════════════════════════════════════════

let brainDict = {};             // 脑区字典: { index: { acronym, name, color_hex_triplet, rgb } }

// DOM 引用
const canvas2d = document.getElementById('sliceCanvas');
const ctx2d = canvas2d.getContext('2d');
const sliceStatusEl = document.getElementById('sliceStatus');
const regionAcronym3dEl = document.getElementById('regionAcronym3d');
const regionFullName3dEl = document.getElementById('regionFullName3d');
const workspaceEl = document.getElementById('workspace');
const threePane = document.getElementById('threePane');
const slicePane = document.getElementById('slicePane');

// 切片 & 体素缓存
const sliceCache = new Map();
const voxelCache = new Map();
let activeSliceAbortController = null;
let activeVoxelAbortController = null;
let currentSliceKey = '';
let currentVoxelKey = '';
let sliceRequestId = 0;
let voxelRequestId = 0;

// 探针坐标追踪
let lastVoxelML = -1, lastVoxelDV = -1, lastVoxelAP = -1;
let lastBregmaAP = 0, lastBregmaML = 0, lastBregmaDV = 0, lastBL = 4.1;
let lastSliceCoord = -1;

// 视图 & 切面
let currentMainView = '3d';
let currentPlane = 'coronal';

// ══════════════════════════════════════════════════════════
// 脑区字典加载
// ══════════════════════════════════════════════════════════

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
                            parseInt(row.color_hex_triplet.substring(4, 6), 16) || 0
                        ];
                    }
                    brainDict[index] = row;
                });
                console.log('Brain dictionary loaded:', Object.keys(brainDict).length, 'records');
                invalidateBaseLayer();
                updateKinematics();
            }
        });
    } catch (e) {
        console.error('脑区字典加载失败:', e);
        updateKinematics();
    }
}

// ══════════════════════════════════════════════════════════
// 数据获取: 切片
// ══════════════════════════════════════════════════════════

async function loadSliceData(ap, ml, dv, bl) {
    const cacheKey = getSliceKey(ap, ml, dv, bl, currentPlane);

    if (currentSliceKey !== cacheKey && activeSliceAbortController) {
        activeSliceAbortController.abort();
        activeSliceAbortController = null;
        sliceRequestId++;
    }

    const cached = getLruCache(sliceCache, cacheKey);
    if (cached) {
        if (currentSliceKey !== cacheKey) {
            useSliceData(cacheKey, cached, (prop, val) => {
                if (prop === 'currentSliceKey') currentSliceKey = val;
                if (prop === 'lastSliceCoord') lastSliceCoord = val;
            });
        }
        return true;
    }

    if (activeSliceAbortController) activeSliceAbortController.abort();
    const controller = new AbortController();
    activeSliceAbortController = controller;
    const requestId = ++sliceRequestId;
    sliceStatusEl.innerText = '切片数据加载..';

    try {
        const params = new URLSearchParams({ plane: currentPlane, ap, ml, dv, bl });
        const [resGray, resAnno] = await Promise.all([
            fetch(`/get_bregma_slice?${params}`, { signal: controller.signal }),
            fetch(`/get_bregma_annotation_slice?${params}`, { signal: controller.signal })
        ]);

        if (!resGray.ok || !resAnno.ok) {
            throw new Error(`切片请求失败: gray=${resGray.status}, anno=${resAnno.status}`);
        }

        const geom = getSliceGeometry(ap, ml, dv, bl, currentPlane);
        const W = geom.W;
        const H = geom.H;

        if (requestId !== sliceRequestId || controller.signal.aborted) return false;

        const grayBuffer = await resGray.arrayBuffer();
        const expectedGrayBytes = W * H * Uint16Array.BYTES_PER_ELEMENT;
        if (grayBuffer.byteLength !== expectedGrayBytes) {
            throw new Error(`灰度切片长度错误: expected=${expectedGrayBytes}, actual=${grayBuffer.byteLength}`);
        }

        const annoBuffer = await resAnno.arrayBuffer();
        const numPixels = W * H;
        const validAnnoBytes = [
            numPixels * Uint32Array.BYTES_PER_ELEMENT,
            numPixels * Uint16Array.BYTES_PER_ELEMENT,
            numPixels * Uint8Array.BYTES_PER_ELEMENT
        ];
        if (!validAnnoBytes.includes(annoBuffer.byteLength)) {
            throw new Error(`标注切片长度错误: actual=${annoBuffer.byteLength}`);
        }

        if (requestId !== sliceRequestId || controller.signal.aborted) return false;

        const planeCoord = currentPlane === 'coronal' ? ap
            : (currentPlane === 'sagittal' ? ml : dv);

        const sliceEntry = {
            planeCoord,
            gray: new Uint16Array(grayBuffer),
            annotation: annoBuffer.byteLength === numPixels * 4
                ? new Uint32Array(annoBuffer)
                : (annoBuffer.byteLength === numPixels * 2 ? new Uint16Array(annoBuffer) : new Uint8Array(annoBuffer)),
        };

        setLruCache(sliceCache, cacheKey, sliceEntry, SLICE_CACHE_LIMIT);
        useSliceData(cacheKey, sliceEntry, (prop, val) => {
            if (prop === 'currentSliceKey') currentSliceKey = val;
            if (prop === 'lastSliceCoord') lastSliceCoord = val;
        });

        sliceStatusEl.innerText = '切片数据加载成功';
        return true;
    } catch (e) {
        if (e.name === 'AbortError') return false;
        console.error('网络请求失败', e);
        if (requestId === sliceRequestId) sliceStatusEl.innerText = '切片数据加载失败';
        return false;
    } finally {
        if (activeSliceAbortController === controller) activeSliceAbortController = null;
    }
}

// ══════════════════════════════════════════════════════════
// 数据获取: 脑区查询
// ══════════════════════════════════════════════════════════

async function updateRegionInfo(vAP, vDV, vML) {
    if (Object.keys(brainDict).length === 0) return;

    const cacheKey = getVoxelKey(vAP, vDV, vML);
    if (currentVoxelKey !== cacheKey && activeVoxelAbortController) {
        activeVoxelAbortController.abort();
        activeVoxelAbortController = null;
        voxelRequestId++;
    }

    const cachedRegionId = getLruCache(voxelCache, cacheKey);
    if (cachedRegionId !== null) {
        currentVoxelKey = cacheKey;
        renderRegionInfo(cachedRegionId);
        return;
    }

    if (activeVoxelAbortController) activeVoxelAbortController.abort();
    const controller = new AbortController();
    activeVoxelAbortController = controller;
    const requestId = ++voxelRequestId;

    try {
        const response = await fetch(`/get_voxel?x=${vAP}&y=${vDV}&z=${vML}`, { signal: controller.signal });
        if (!response.ok) throw new Error(`脑区查询失败: ${response.status}`);
        const data = await response.json();
        if (requestId !== voxelRequestId || controller.signal.aborted) return;
        setLruCache(voxelCache, cacheKey, data.region_id, VOXEL_CACHE_LIMIT);
        currentVoxelKey = cacheKey;
        renderRegionInfo(data.region_id);
    } catch (err) {
        if (err.name !== 'AbortError') console.error('脑区查询失败', err);
    } finally {
        if (activeVoxelAbortController === controller) activeVoxelAbortController = null;
    }
}

function renderRegionInfo(regionId) {
    const info = brainDict[regionId];
    if (info) {
        regionAcronym3dEl.innerText = info.acronym;
        regionAcronym3dEl.style.color = `#${info.color_hex_triplet}`;
        regionFullName3dEl.innerText = info.name || '';
    } else {
        regionAcronym3dEl.innerText = '背景区域';
        regionAcronym3dEl.style.color = '#777';
        regionFullName3dEl.innerText = '';
    }
}

// ══════════════════════════════════════════════════════════
// 运动学主循环
// ══════════════════════════════════════════════════════════

async function updateKinematics() {
    // ---- Step 1: 读取 UI 控件 ----
    const bl = parseFloat(document.getElementById('sliderBL').value);
    const ap = parseFloat(document.getElementById('sliderAP').value);
    const ml = parseFloat(document.getElementById('sliderML').value);
    const dv = parseFloat(document.getElementById('sliderDV').value);
    const pitch = parseFloat(document.getElementById('sliderPitch').value);
    const rot = parseFloat(document.getElementById('sliderRot').value);

    // ---- Step 2: 脑模型 B-L 缩放 ----
    applyBrainScale();

    // ---- Step 3: 探针位置 ----
    const tipPoint = new THREE.Vector3(ap, -dv, ml);
    const bregmaPoint = new THREE.Vector3(ap, dv, ml);

    // ---- Step 4: 进针方向 ----
    const direction = new THREE.Vector3(0, -1, 0);
    const actualPitch = 90 - pitch;
    direction.applyAxisAngle(new THREE.Vector3(0, 0, 1), THREE.MathUtils.degToRad(actualPitch));
    direction.applyAxisAngle(new THREE.Vector3(0, 1, 0), THREE.MathUtils.degToRad(-rot));

    // ---- Step 5: 更新探针位姿 ----
    updateProbePose(tipPoint, direction);

    // ---- Step 6: Bregma → CCF 反算 ----
    const { bregmaToCcf } = getTransformMatrices(bl);
    const tipVoxel = bregmaPoint.clone().applyMatrix4(bregmaToCcf);
    const vAP = Math.round(tipVoxel.x);
    const vDV = Math.round(tipVoxel.y);
    const vML = Math.round(tipVoxel.z);

    lastVoxelML = vML; lastVoxelDV = vDV; lastVoxelAP = vAP;
    lastBregmaAP = ap; lastBregmaML = ml; lastBregmaDV = dv; lastBL = bl;

    // ---- 越界检查 ----
    if (vAP < 0 || vAP > AP_SIZE_FULL - 1 || vDV < 0 || vDV > DV_SIZE_FULL - 1 || vML < 0 || vML > ML_SIZE_FULL - 1) {
        abortActiveRequests();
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

    // ---- Step 7: 并行请求探针脑区条带 (非阻塞) ----
    _fetchProbeAreas(ap, ml, dv, pitch, rot, bl, brainDict);

    // ---- Step 8: 请求切片数据 ----
    const sliceReady = await loadSliceData(ap, ml, dv, bl);
    if (!sliceReady) return;

    // ---- Step 9: 刷新 3D 切片 ----
    refreshSlice3D(ap, ml, dv, bl, currentPlane, currentMainView,
                   !!currentSliceData, currentBaseImageData);

    // ---- Step 10: 渲染 2D 切片 ----
    drawSliceForPlane(ap, ml, dv, bl, currentPlane, ctx2d, canvas2d,
                      sliceStatusEl, currentSliceKey, brainDict,
                      (imgData, key) => {
                          // 回调: 通知 3D 切片模块基底图已更新
                          refreshSlice3D(ap, ml, dv, bl, currentPlane, currentMainView,
                                         !!currentSliceData, imgData);
                      });

    // ---- Step 11: 查询体素脑区 ----
    updateRegionInfo(vAP, vDV, vML);
}

// ══════════════════════════════════════════════════════════
// 请求取消
// ══════════════════════════════════════════════════════════

function abortActiveRequests() {
    if (activeSliceAbortController) activeSliceAbortController.abort();
    if (activeVoxelAbortController) activeVoxelAbortController.abort();
    abortProbeAreasRequest();
    activeSliceAbortController = null;
    activeVoxelAbortController = null;
    sliceRequestId++;
    voxelRequestId++;
}

// ══════════════════════════════════════════════════════════
// 2D 重绘辅助 (避免 4 处重复的回调构建)
// ══════════════════════════════════════════════════════════

function triggerDraw2D() {
    draw2DFromCurrentCoords(
        lastVoxelAP, lastVoxelML, lastVoxelDV,
        lastBregmaAP, lastBregmaML, lastBregmaDV, lastBL,
        (ap, ml, dv, bl, _sliceKey) => drawSliceForPlane(
            ap, ml, dv, bl, currentPlane, ctx2d, canvas2d,
            sliceStatusEl, currentSliceKey, brainDict,
            (imgData) => refreshSlice3D(ap, ml, dv, bl, currentPlane, currentMainView, !!currentSliceData, imgData)
        ),
        currentSliceKey
    );
}

// ══════════════════════════════════════════════════════════
// 视图切换
// ══════════════════════════════════════════════════════════

function setMainView(view) {
    currentMainView = view;
    document.querySelectorAll('#mainViewBtns button').forEach(button => {
        button.classList.toggle('active', button.dataset.mainView === view);
    });

    threePane.classList.toggle('active', view === '3d');
    slicePane.classList.toggle('active', view === '2d');
    workspaceEl.classList.toggle('view-3d', view === '3d');
    workspaceEl.classList.toggle('view-2d', view === '2d');
    document.getElementById('regionInfo3d').style.display = view === '3d' ? '' : 'none';

    if (view === '3d') {
        if (slice3dMesh) slice3dMesh.visible = showSlice3D && !!currentSliceData;
        requestAnimationFrame(() => {
            resizeThreeView();
            _updateProbeAreaStripSize(brainDict);
        });
        updateKinematics();
    } else {
        if (slice3dMesh) slice3dMesh.visible = false;
        requestAnimationFrame(() => triggerDraw2D());
    }
}

// ══════════════════════════════════════════════════════════
// 事件绑定
// ══════════════════════════════════════════════════════════

// 主视图切换
document.getElementById('mainViewBtns').addEventListener('click', (e) => {
    if (e.target.tagName !== 'BUTTON') return;
    setMainView(e.target.dataset.mainView);
});

// 切面切换
document.getElementById('sliceViewBtns').addEventListener('click', (e) => {
    if (e.target.tagName !== 'BUTTON') return;
    document.querySelectorAll('#sliceViewBtns button').forEach(b => b.classList.remove('active'));
    e.target.classList.add('active');
    currentPlane = e.target.dataset.plane;
    lastSliceCoord = -1;
    updateKinematics();
});

// 滑块
['sliderBL', 'sliderAP', 'sliderML', 'sliderDV', 'sliderPitch', 'sliderRot'].forEach(id => {
    document.getElementById(id).addEventListener('input', (e) => {
        const valId = id.replace('slider', 'val');
        if (document.getElementById(valId)) {
            document.getElementById(valId).innerText = parseFloat(e.target.value).toFixed(3);
        }
        updateKinematics();
    });
});

// 图层开关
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
    if (showSlice3D) refreshSlice3D(lastBregmaAP, lastBregmaML, lastBregmaDV, lastBL,
                                     currentPlane, currentMainView, !!currentSliceData, currentBaseImageData);
    if (slice3dMesh) slice3dMesh.visible = (currentMainView === '3d' && showSlice3D && !!currentSliceData);
});

// 窗口缩放
window.addEventListener('resize', () => {
    resizeThreeView();
    if (currentMainView === '3d') _updateProbeAreaStripSize(brainDict);
    if (currentMainView === '2d') draw2DFromCurrentCoords(
        lastVoxelAP, lastVoxelML, lastVoxelDV,
        lastBregmaAP, lastBregmaML, lastBregmaDV, lastBL,
        (ap, ml, dv, bl, _sliceKey) => drawSliceForPlane(
            ap, ml, dv, bl, currentPlane, ctx2d, canvas2d,
            sliceStatusEl, currentSliceKey, brainDict,
            (imgData, key) => refreshSlice3D(ap, ml, dv, bl, currentPlane, currentMainView, !!currentSliceData, imgData)
        ),
        currentSliceKey
    );
});

// ══════════════════════════════════════════════════════════
// 启动
// ══════════════════════════════════════════════════════════

autoLoadDictionary();
loadBrainModel('30um');   // 🔧可调: 初始脑模型精度
animate();
