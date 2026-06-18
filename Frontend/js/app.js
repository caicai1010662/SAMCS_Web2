// =============================================================================
// SAMCS 前端核心引擎 — 3D 轨迹导航 + 2D 切片覆盖
// 技术栈：Three.js (3D渲染) + Canvas 2D (切片叠加) + PapaParse (CSV解析)
// 数据来源：同源 FastAPI 服务（使用相对路径，无需关心端口）
//
// ╔══════════════════════════════════════════════════════════════╗
// ║  参数速查 — 搜索 "🔧可调" 快速定位                            ║
// ╠══════════════════════════════════════════════════════════════╣
// ║  🔧 脑模型精度   loadBrainModel('10um')    (L378)           ║
// ║  🔧 场景背景色    scene.background = 0xffffff  (L280)       ║
// ║  🔧 模型透明度    opacity 0.25              (L347)           ║
// ║  🔧 模型粗糙度    roughness 0.7             (L348)           ║
// ║  🔧 环境光强度    0.5                       (L298)           ║
// ║  🔧 方向光强度    0.75                      (L300)           ║
// ║  🔧 相机位置      camera.position (9,9,9)   (L286)           ║
// ║  🔧 Nissl 亮度    gray = data[i] * 0.5      (L1158)          ║
// ║  🔧 覆盖层透明度  alpha 0.9                 (L1173)          ║
// ║  🔧 轮廓内/外层   [255,255,255]/[32,32,32]  (L1193-1194)     ║
// ║  🔧 轮廓半径      radius=1                  (L1193)          ║
// ║  🔧 轴长          AXIS_LEN 1.0              (L308)           ║
// ║  🔧 探针轴长/径   shaftLength 2.0 / r 0.03  (L400-401)       ║
// ║  🔧 探针轴颜色    0x2266cc                  (L405)           ║
// ║  🔧 引导线颜色    0xff3333                  (L422)           ║
// ║  🔧 斜切面透明度  opacity 0.82              (L450)           ║
// ║  🔧 滑块位数      digits = 3                (L611)           ║
// ║  📐 BREGMA_CCF    (520, 44, 570.5)         (L82)            ║
// ║  📐 CCF_SCALE_MM  (-1.031/100, ...)        (L83)            ║
// ║  📐 STD_BL_DIST   4.1                       (L87)            ║
// ╚══════════════════════════════════════════════════════════════╝
// =============================================================================

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';


// ═══════════════════════════════════════════════════════════
//   9. 正交切面 3D 显示
//   复用在 2D Canvas 已算好的基底图，0 额外 API 请求
//   🔧可调: 平面透明度 opacity
// ═══════════════════════════════════════════════════════════

// 离屏 Canvas 用于生成 3D 纹理
offscreen3d = document.createElement('canvas');
offscreen3dCtx = offscreen3d.getContext('2d', { willReadFrequently: true });

// 纹理
slice3dTexture = new THREE.CanvasTexture(offscreen3d);
slice3dTexture.flipY = false;
slice3dTexture.minFilter = THREE.LinearFilter;
slice3dTexture.magFilter = THREE.LinearFilter;

// 网格初始几何体（4 顶点矩形，等数据到达后更新位置）
const _sliceMat = new THREE.MeshBasicMaterial({
    map: slice3dTexture,
    transparent: true,
    opacity: 0.82,   // 🔧可调: 3D 切片纹理透明度
    side: THREE.DoubleSide,
    depthWrite: false,
    depthTest: false,
});
slice3dMesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), _sliceMat);
slice3dMesh.renderOrder = 20;
slice3dMesh.visible = false;
slice3dMesh.name = 'slice3d';
scene.add(slice3dMesh);

/**
 * 更新 3D 切片平面的空间位置。
 * 根据当前切面类型（冠状/矢状/水平）计算四个角在 Bregma 空间的坐标。
 */
function updateSlice3dMesh(ap, ml, dv, bl) {
    const sf = bl / STD_BL_DIST;

    // Bregma mm 边界
    const apMin = (0 - BREGMA_CCF.x) * CCF_SCALE_MM.x * sf;
    const apMax = (AP_SIZE_FULL - 1 - BREGMA_CCF.x) * CCF_SCALE_MM.x * sf;
    const dvMin = (0 - BREGMA_CCF.y) * CCF_SCALE_MM.y * sf;
    const dvMax = (DV_SIZE_FULL - 1 - BREGMA_CCF.y) * CCF_SCALE_MM.y * sf;
    const mlMin = (0 - BREGMA_CCF.z) * CCF_SCALE_MM.z * sf;
    const mlMax = (ML_SIZE_FULL - 1 - BREGMA_CCF.z) * CCF_SCALE_MM.z * sf;

    // Four corners in Bregma space: [BL, BR, TR, TL]
    // Three.js: X=AP, Y=-DV, Z=ML
    let corners;
    if (currentPlane === 'coronal') {
        // 固定 X=ap，平面在 Z(ML) × Y(-DV)
        corners = [
            [ap, -dvMax, mlMin], [ap, -dvMax, mlMax],
            [ap, -dvMin, mlMax], [ap, -dvMin, mlMin],
        ];
    } else if (currentPlane === 'sagittal') {
        // 固定 Z=ml，平面在 X(AP) × Y(-DV)
        corners = [
            [apMax, -dvMax, ml], [apMin, -dvMax, ml],
            [apMin, -dvMin, ml], [apMax, -dvMin, ml],
        ];
    } else {
        // horizontal: 固定 Y=-dv，平面在 X(AP) × Z(ML)
        corners = [
            [apMin, -dv, mlMin], [apMax, -dv, mlMin],
            [apMax, -dv, mlMax], [apMin, -dv, mlMax],
        ];
    }

    const verts = new Float32Array(corners.flat());
    const uvs = new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]);
    const indices = [0, 1, 2, 0, 2, 3];

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(verts, 3));
    geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geom.setIndex(indices);
    geom.computeVertexNormals();

    slice3dMesh.geometry.dispose();
    slice3dMesh.geometry = geom;
}

/**
 * 刷新 3D 切片平面：复用 2D Canvas 的基底图（不含十字线/标签），
 * 直接写入离屏 Canvas → 更新纹理 → 定位平面。
 */
function refreshSlice3D(ap, ml, dv, bl) {
    if (!showSlice3D || !slice3dMesh || !currentSliceData) {
        if (slice3dMesh) slice3dMesh.visible = false;
        return;
    }

    updateSlice3dMesh(ap, ml, dv, bl);

    if (currentBaseImageData) {
        if (offscreen3d.width !== currentBaseImageData.width)
            offscreen3d.width = currentBaseImageData.width;
        if (offscreen3d.height !== currentBaseImageData.height)
            offscreen3d.height = currentBaseImageData.height;
        offscreen3dCtx.putImageData(currentBaseImageData, 0, 0);
        slice3dTexture.needsUpdate = true;
    }

    slice3dMesh.visible = currentMainView === '3d';
}

// ═══════════════════════════════════════════════════════════
//  10. 渲染循环 & 视角切换
// ═══════════════════════════════════════════════════════════

function animate() {
    requestAnimationFrame(animate);
    headLight.position.copy(camera.position);
    renderer.render(scene, camera);
}
animate();

function resizeThreeView() {
    if (!threeContainer.clientWidth || !threeContainer.clientHeight) return;
    camera.aspect = threeContainer.clientWidth / threeContainer.clientHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(threeContainer.clientWidth, threeContainer.clientHeight);
}

function setMainView(view) {
    currentMainView = view;
    document.querySelectorAll('#mainViewBtns button').forEach(button => {
        button.classList.toggle('active', button.dataset.mainView === view);
    });

    // 3D/2D 共用同一个舞台；active 控制主面板，view-* 控制对应工具栏。
    threePane.classList.toggle('active', view === '3d');
    slicePane.classList.toggle('active', view === '2d');
    workspaceEl.classList.toggle('view-3d', view === '3d');
    workspaceEl.classList.toggle('view-2d', view === '2d');
    // 3D 模式显示脑区名称，2D 模式隐藏
    document.getElementById('regionInfo3d').style.display = view === '3d' ? '' : 'none';

    // 切换后下一帧再计算尺寸，确保浏览器已经应用 display 状态。
    if (view === '3d') {
        if (slice3dMesh) slice3dMesh.visible = showSlice3D && !!currentSliceData;
        requestAnimationFrame(resizeThreeView);
        updateKinematics();
    } else {
        if (slice3dMesh) slice3dMesh.visible = false;
        requestAnimationFrame(draw2DFromCurrentCoords);
    }
}

document.getElementById('mainViewBtns').addEventListener('click', (e) => {
    if (e.target.tagName !== 'BUTTON') return;
    setMainView(e.target.dataset.mainView);
});

// 切面切换按钮
document.getElementById('sliceViewBtns').addEventListener('click', (e) => {
    if (e.target.tagName !== 'BUTTON') return;
    document.querySelectorAll('#sliceViewBtns button').forEach(b => b.classList.remove('active'));
    e.target.classList.add('active');
    currentPlane = e.target.dataset.plane;
    lastSliceCoord = -1;  // 强制重新加载
    updateKinematics();
});

// ═══════════════════════════════════════════════════════════
//  11. UI 事件绑定
//   🔧可调: 滑块小数位数 (digits = 3)
// ═══════════════════════════════════════════════════════════

/**
 * 为所有控制滑块绑定 input 事件
 * 当用户拖动滑块时：①同步更新显示的数字 ②触发运动学重算
 */
['sliderBL', 'sliderAP', 'sliderML', 'sliderDV', 'sliderPitch', 'sliderRot'].forEach(id => {
    document.getElementById(id).addEventListener('input', (e) => {
        const valId = id.replace('slider', 'val');
        if (document.getElementById(valId)) {
            const digits = 3;  // 全部参数精确到三位小数
            document.getElementById(valId).innerText = parseFloat(e.target.value).toFixed(digits);
        }
        updateKinematics();
    });
});

// 模板开关
document.getElementById('showTemplate').addEventListener('change', (e) => {
    showTemplate = e.target.checked;
    refreshSlice3D(lastBregmaAP, lastBregmaML, lastBregmaDV, lastBL);
    draw2DFromCurrentCoords();
});

// 彩色覆盖开关
document.getElementById('showOverlay').addEventListener('change', (e) => {
    showOverlay = e.target.checked;
    refreshSlice3D(lastBregmaAP, lastBregmaML, lastBregmaDV, lastBL);
    draw2DFromCurrentCoords();
});

// 3D 切片显示开关
document.getElementById('showSlice3D').addEventListener('change', (e) => {
    showSlice3D = e.target.checked;
    if (slice3dMesh) {
        slice3dMesh.visible = (currentMainView === '3d' && showSlice3D && !!currentSliceData);
    }
    if (showSlice3D) {
        refreshSlice3D(lastBregmaAP, lastBregmaML, lastBregmaDV, lastBL);
    }
});

/**
 * 根据当前体素坐标重绘 2D 切片
 */
function draw2DFromCurrentCoords() {
    if (lastVoxelML < 0 || lastVoxelDV < 0 || lastVoxelAP < 0) return;
    invalidateBaseLayer();
    requestDrawSlice(lastBregmaAP, lastBregmaML, lastBregmaDV, lastBL);
}

// ═══════════════════════════════════════════════════════════
//  13. 运动学更新 (核心)
//   坐标变换 → 探针定位 → 切片请求 → 脑区查询 → 渲染
// ═══════════════════════════════════════════════════════════

async function loadSliceData(ap, ml, dv, bl) {
    const cacheKey = getSliceKey(ap, ml, dv, bl);
    const planeCoord = getBregmaPlaneCoord(ap, ml, dv);
    if (currentSliceKey !== cacheKey && activeSliceAbortController) {
        activeSliceAbortController.abort();
        activeSliceAbortController = null;
        sliceRequestId++;
    }

    const cached = getLruCache(sliceCache, cacheKey);
    if (cached) {
        if (currentSliceKey !== cacheKey) useSliceData(cacheKey, cached);
        return true;
    }

    if (activeSliceAbortController) activeSliceAbortController.abort();
    const controller = new AbortController();
    activeSliceAbortController = controller;
    const requestId = ++sliceRequestId;
    sliceStatusEl.innerText = "切片数据加载中...";

    try {
        const params = new URLSearchParams({ plane: currentPlane, ap, ml, dv, bl });
        const [resGray, resAnno] = await Promise.all([
            fetch(`/get_bregma_slice?${params}`, { signal: controller.signal }),
            fetch(`/get_bregma_annotation_slice?${params}`, { signal: controller.signal })
        ]);

        if (!resGray.ok || !resAnno.ok) {
            throw new Error(`切片请求失败: gray=${resGray.status}, anno=${resAnno.status}`);
        }

        // 正交面：固定尺寸
        const geom = getSliceGeometry(ap, ml, dv, bl);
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

        const sliceEntry = {
            planeCoord,
            gray: new Uint16Array(grayBuffer),
            annotation: annoBuffer.byteLength === numPixels * 4
                ? new Uint32Array(annoBuffer)
                : (annoBuffer.byteLength === numPixels * 2 ? new Uint16Array(annoBuffer) : new Uint8Array(annoBuffer))
        };
        setLruCache(sliceCache, cacheKey, sliceEntry, SLICE_CACHE_LIMIT);
        useSliceData(cacheKey, sliceEntry);

        sliceStatusEl.innerText = "切片数据加载成功";
        return true;
    } catch (e) {
        if (e.name === 'AbortError') return false;
        console.error("网络请求失败", e);
        if (requestId === sliceRequestId) sliceStatusEl.innerText = "切片数据加载失败";
        return false;
    } finally {
        if (activeSliceAbortController === controller) activeSliceAbortController = null;
    }
}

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
        if (err.name !== 'AbortError') console.error("脑区查询失败", err);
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
        regionAcronym3dEl.innerText = "背景区域 / 未标注";
        regionAcronym3dEl.style.color = "#777";
        regionFullName3dEl.innerText = "";
    }
}

/**
 * 主运动学更新函数
 * 每次滑块变化时调用，执行以下步骤：
 *  1. 更新大脑模型的个体差异缩放
 *  2. 计算探针位置和姿态（Bregma 空间）
 *  3. 将探针尖位置反算为 CCF 体素坐标
 *  4. 向后端请求 Bregma 对齐切片数据
 *  5. 查询体素所属脑区并更新显示
 *  6. 渲染 2D 冠状面切片
 */
async function updateKinematics() {
    // ---- Step 1: 读取所有 UI 控件的当前值 ----
    const bl = parseFloat(document.getElementById('sliderBL').value);
    const ap = parseFloat(document.getElementById('sliderAP').value);
    const ml = parseFloat(document.getElementById('sliderML').value);
    const dv = parseFloat(document.getElementById('sliderDV').value);
    const pitch = parseFloat(document.getElementById('sliderPitch').value);
    const rot = parseFloat(document.getElementById('sliderRot').value);

    // ---- Step 2: 更新大脑 3D 模型的个体差异缩放 ----
    applyBrainScale();

    // ---- Step 3: 探针位置 ----
    // tipPoint: Three.js 坐标 (Y-up, 腹侧=-Y)
    const tipPoint = new THREE.Vector3(ap, -dv, ml);
    // bregmaPoint: Bregma mm 坐标 (DV 正值=腹侧)
    const bregmaPoint = new THREE.Vector3(ap, dv, ml);

    // ---- Step 4: 计算进针方向 ----
    const direction = new THREE.Vector3(0, -1, 0);
    const actualPitch = 90 - pitch;  // UI:0°=垂直进针, 90°=水平
    direction.applyAxisAngle(new THREE.Vector3(0, 0, 1), THREE.MathUtils.degToRad(actualPitch));
    direction.applyAxisAngle(new THREE.Vector3(0, 1, 0), THREE.MathUtils.degToRad(-rot));  // 负号颠倒方向

    // ---- Step 5: 更新探针 3D 模型的位置和姿态 ----
    probeGroup.position.copy(tipPoint);
    const quaternion = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, -1, 0), direction);
    probeGroup.setRotationFromQuaternion(quaternion);

    // ---- Step 6: Bregma → CCF 体素坐标反算 ----
    const { bregmaToCcf } = getTransformMatrices(bl);
    const tipVoxel = bregmaPoint.clone().applyMatrix4(bregmaToCcf);

    const vAP = Math.round(tipVoxel.x);
    const vDV = Math.round(tipVoxel.y);
    const vML = Math.round(tipVoxel.z);

    lastVoxelML = vML; lastVoxelDV = vDV; lastVoxelAP = vAP;
    lastBregmaAP = ap; lastBregmaML = ml; lastBregmaDV = dv; lastBL = bl;

    // 越界检查：CCF 矩阵维度为 1320×800×1140
    if (vAP < 0 || vAP > 1319 || vDV < 0 || vDV > 799 || vML < 0 || vML > 1139) {
        abortActiveRequests();
        regionAcronym3dEl.innerText = "❌ 探针位于脑外";
        regionAcronym3dEl.style.color = "#f44336";
        regionFullName3dEl.innerText = "";
        if (slice3dMesh) slice3dMesh.visible = false;
        ctx2d.clearRect(0, 0, canvas2d.width, canvas2d.height);
        return;
    }

    // ---- Step 7: 根据切面类型请求切片数据 ----
    const sliceReady = await loadSliceData(ap, ml, dv, bl);
    if (!sliceReady) return;

    // ---- Step 8: 刷新 3D 切片平面
    refreshSlice3D(ap, ml, dv, bl);

    // ---- Step 9: 渲染 2D 切片（灰度底图 + 彩色脑区覆盖 + 十字线）----
    requestDrawSlice(ap, ml, dv, bl);

    // ---- Step 9: 查询体素所属脑区 ----
    updateRegionInfo(vAP, vDV, vML);
}

// ═══════════════════════════════════════════════════════════
//  14. 2D Canvas 渲染管线
//   🔧可调: Nissl亮度(*0.5) / 覆盖层alpha(0.9) / 轮廓颜色/半径
// ═══════════════════════════════════════════════════════════

/**
 * 在 Canvas 上绘制当前切面切片
 *
 * 绘制内容（按图层顺序）：
 *  1. 灰度底图（Nissl 模板，亮度×0.15）
 *  2. 彩色脑区填充 + 轮廓描边（四邻域边界，柔和深灰线框）
 *  3. 脑区文字标注（像素统计真实质心 + 碰撞检测 + 面积优先排序）
 *  4. 青色十字线定位（标示当前 ML/DV 坐标）
 *  5. 红色圆点标记（精确探针位置）
 *
 * @param {number} ap - 当前探针的 AP Bregma 坐标
 * @param {number} ml - 当前探针的 ML Bregma 坐标
 * @param {number} dv - 当前探针的 DV Bregma 坐标
 */
function bregmaAxisPixel(value, origin, scale, bl) {
    return origin + value / (scale * (bl / STD_BL_DIST));
}

function getSliceGeometry(ap, ml, dv, bl) {
    const apX = bregmaAxisPixel(ap, BREGMA_CCF.x, CCF_SCALE_MM.x, bl);
    const dvY = bregmaAxisPixel(dv, BREGMA_CCF.y, CCF_SCALE_MM.y, bl);
    const mlX = bregmaAxisPixel(ml, BREGMA_CCF.z, CCF_SCALE_MM.z, bl);

    switch (currentPlane) {
        case 'coronal':
        default:
            return { W: 1140, H: 800, crossX: mlX, crossY: dvY };
        case 'sagittal':
            return { W: 1320, H: 800, crossX: apX, crossY: dvY };
        case 'horizontal':
            return { W: 1140, H: 1320, crossX: mlX, crossY: apX };
    }
}

function drawSliceForPlane(ap, ml, dv, bl) {
    if (!currentSliceData) return;

    const { W, H, crossX, crossY } = getSliceGeometry(ap, ml, dv, bl);
    if (canvas2d.width !== W) canvas2d.width = W;
    if (canvas2d.height !== H) canvas2d.height = H;

    draw2DCanvas(W, H, crossX, crossY);
}

function blendPixel(imgData, pixelIndex, rgb, alpha) {
    const idx = pixelIndex * 4;
    const inv = 1 - alpha;
    imgData.data[idx] = imgData.data[idx] * inv + rgb[0] * alpha;
    imgData.data[idx + 1] = imgData.data[idx + 1] * inv + rgb[1] * alpha;
    imgData.data[idx + 2] = imgData.data[idx + 2] * inv + rgb[2] * alpha;
}

function buildBoundaryMask8(annotationData, W, H) {
    const total = annotationData.length;
    const boundaryMask = new Uint8Array(total);

    for (let i = 0; i < total; i++) {
        const ri = annotationData[i];
        if (ri <= 1) continue;

        const x = i % W;
        const y = (i / W) | 0;
        let isBoundary = false;

        for (let dy = -1; dy <= 1 && !isBoundary; dy++) {
            const ny = y + dy;
            if (ny < 0 || ny >= H) continue;

            for (let dx = -1; dx <= 1; dx++) {
                if (dx === 0 && dy === 0) continue;
                const nx = x + dx;
                if (nx < 0 || nx >= W) continue;

                if (annotationData[ny * W + nx] !== ri) {
                    isBoundary = true;
                    break;
                }
            }
        }

        if (isBoundary) boundaryMask[i] = 1;
    }

    return boundaryMask;
}

function drawDilatedBoundary(imgData, boundaryMask, W, H, radius, rgb, alpha) {
    const radiusSq = radius * radius;
    const total = boundaryMask.length;

    for (let i = 0; i < total; i++) {
        if (!boundaryMask[i]) continue;

        const x = i % W;
        const y = (i / W) | 0;
        for (let dy = -radius; dy <= radius; dy++) {
            const ny = y + dy;
            if (ny < 0 || ny >= H) continue;

            for (let dx = -radius; dx <= radius; dx++) {
                if (dx * dx + dy * dy > radiusSq) continue;
                const nx = x + dx;
                if (nx < 0 || nx >= W) continue;
                blendPixel(imgData, ny * W + nx, rgb, alpha);
            }
        }
    }
}

function draw2DCanvas(W, H, crossX, crossY) {
    if (!currentSliceData) return;

    sliceStatusEl.innerText = "";

    const baseImageKey = [
        currentSliceKey,
        W,
        H,
        showTemplate ? 1 : 0,
        showOverlay ? 1 : 0,
        0.9.toFixed(3)
    ].join('|');

    if (!currentBaseImageData || currentBaseImageKey !== baseImageKey) {
        const imgData = ctx2d.createImageData(W, H);

        // ---- Pass 1: 渲染模板底图 + 彩色脑区填充 ----
        for (let i = 0; i < currentSliceData.length; i++) {
            let r = 0, g = 0, b = 0;

            // 灰度模板底图
            if (showTemplate) {
                let gray = currentSliceData[i] * 0.5;  // 🔧可调: Nissl 亮度系数
                if (gray > 255) gray = 255;
                r = gray; g = gray; b = gray;
            }

            // 彩色脑区覆盖：在底图上叠加
            if (showOverlay && currentAnnotationData) {
                const regionIndex = currentAnnotationData[i];
                if (regionIndex > 1) {
                    const info = brainDict[regionIndex];
                    if (info && info.rgb) {
                        if (showTemplate) {
                            r = r * (1 - 0.9) + info.rgb[0] * 0.9;
                            g = g * (1 - 0.9) + info.rgb[1] * 0.9;
                            b = b * (1 - 0.9) + info.rgb[2] * 0.9;
                        } else {
                            r = info.rgb[0] * 0.9;
                            g = info.rgb[1] * 0.9;
                            b = info.rgb[2] * 0.9;
                        }
                    }
                }
            }

            const idx = i * 4;
            imgData.data[idx] = r;
            imgData.data[idx + 1] = g;
            imgData.data[idx + 2] = b;
            imgData.data[idx + 3] = 255;
        }

        // ---- Pass 2: 轮廓描边 — 八邻域边界 + 双层抗锯齿式叠加 ----
        if (currentAnnotationData) {
            const boundaryMask = buildBoundaryMask8(currentAnnotationData, W, H);
            drawDilatedBoundary(imgData, boundaryMask, W, H, 1, [255, 255, 255], 0.5);
            drawDilatedBoundary(imgData, boundaryMask, W, H, 1, [32, 32, 32], 0.6);
        }

        ctx2d.putImageData(imgData, 0, 0);

        currentBaseImageData = imgData;
        currentBaseImageKey = baseImageKey;
    } else {
        ctx2d.putImageData(currentBaseImageData, 0, 0);
    }

    // ---- 探针十字线 + 尖点标记 ----
    ctx2d.strokeStyle = 'rgb(255, 255, 255)';
    ctx2d.lineWidth = 3.5;
    ctx2d.beginPath();
    ctx2d.moveTo(crossX, 0);
    ctx2d.lineTo(crossX, H);
    ctx2d.moveTo(0, crossY);
    ctx2d.lineTo(W, crossY);
    ctx2d.stroke();

    ctx2d.fillStyle = 'red';
    ctx2d.beginPath();
    ctx2d.arc(crossX, crossY, 5, 0, Math.PI * 2);
    ctx2d.fill();

}

// =============================================================================
// 窗口大小自适应
// =============================================================================

window.addEventListener('resize', () => {
    resizeThreeView();
    if (currentMainView === '2d') draw2DFromCurrentCoords();
});
