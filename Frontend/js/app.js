// =============================================================================
// SAMCS 前端核心引擎 — 3D 轨迹导航 + 2D 切片覆盖
// 技术栈：Three.js (3D渲染) + Canvas 2D (切片叠加) + PapaParse (CSV解析)
// 数据来源：同源 FastAPI 服务（使用相对路径，无需关心端口）
//
// ╔══════════════════════════════════════════════════════════════╗
// ║  参数速查 — 搜索 "🔧可调" 快速定位                            ║
// ╠══════════════════════════════════════════════════════════════╣
// ║  🔧 脑模型精度   loadBrainModel('30um')    (L378)           ║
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
//   1. 导入 & 全局状态
// ═══════════════════════════════════════════════════════════

let brainDict = {};                    // 脑区字典：索引 → { acronym, name, color_hex_triplet, rgb }
const canvas2d = document.getElementById('sliceCanvas');
const ctx2d = canvas2d.getContext('2d');

let currentSliceData = null;           // 当前 AP 位置的灰度切片数据 (Uint16Array)
let currentAnnotationData = null;      // 当前 AP 位置的标注切片数据 (Uint32Array/Uint16Array/Uint8Array)
let lastVoxelAP = -1;                  // 上一次请求的切片坐标，用于减少不必要的网络请求
let currentPlane = 'coronal';          // 当前切面: coronal / sagittal / horizontal
let lastSliceCoord = -1;               // 当前切面上次请求的坐标值
let slice3dMesh = null;              // THREE.Mesh — 3D 正交切片平面
let slice3dTexture = null;           // THREE.CanvasTexture
let offscreen3d = null;              // OffscreenCanvas
let offscreen3dCtx = null;
let showSlice3D = true;              // 3D 切片显示开关
let sliceRequestId = 0;                // 切片请求序号，用于忽略过期响应
let voxelRequestId = 0;                // 单点脑区查询序号，用于忽略过期响应
let brainMesh = null;                  // Three.js 中大脑 3D 模型的引用
const brainCenter = new THREE.Vector3(0, -3.5, 0);  // 包围盒中心，模型加载后自动更新
let lastVoxelML = -1, lastVoxelDV = -1;  // 当前探针在 CCF 中的 ML/DV 体素坐标（替代 DOM 查询）

// 🔧可调: 切片图层默认开关
let showTemplate = true;                 // 是否显示灰度模板底图
let showOverlay = false;               // 是否显示彩色脑区覆盖层


const sliceStatusEl = document.getElementById('sliceStatus');
const regionAcronym3dEl = document.getElementById('regionAcronym3d');
const regionFullName3dEl = document.getElementById('regionFullName3d');
const workspaceEl = document.getElementById('workspace');
const threePane = document.getElementById('threePane');
const slicePane = document.getElementById('slicePane');

const SLICE_CACHE_LIMIT = 8;
const VOXEL_CACHE_LIMIT = 600;
const sliceCache = new Map();
const voxelCache = new Map();
let activeSliceAbortController = null;
let activeVoxelAbortController = null;
let currentSliceKey = "";
let currentVoxelKey = "";
let currentBaseImageKey = "";
let currentBaseImageData = null;
let pendingDrawFrame = 0;
let pendingDrawArgs = null;
let lastBregmaAP = 0, lastBregmaML = 0, lastBregmaDV = 0, lastBL = 4.1;
let currentMainView = '3d';

// -- 探针脑区条带状态 --
let probeAreaSegments = { segments: [], insertion_depth: 0 };
let activeProbeAreasAbortController = null;
let probeAreasRequestId = 0;
const PROBE_AREAS_CACHE_LIMIT = 10;
const probeAreasCache = new Map();
let currentProbeAreasKey = "";
const probeAreaStripCanvas = document.getElementById('probeAreaStrip');
const probeAreaStripCtx = probeAreaStripCanvas.getContext('2d');

// ═══════════════════════════════════════════════════════════
//   2. 坐标系基准常量
//   📐 BREGMA_CCF / CCF_SCALE_MM / STD_BL_DIST
// ═══════════════════════════════════════════════════════════

// Bregma 点在 CCF 体素空间中的坐标
// CCF 坐标系：X=AP(前后), Y=DV(深度), Z=ML(左右)
// 体素分辨率：10 μm
const BREGMA_CCF = new THREE.Vector3(520, 44, 570.5);
const CCF_SCALE_MM = new THREE.Vector3(-1.031 / 100, 0.885 / 100, 0.952 / 100);

// 标准 C57BL/6J 小鼠 Bregma-Lambda 距离 (mm)
// 用于个体差异缩放：用户实测距离 / 标准距离 = 缩放因子
const STD_BL_DIST = 4.1;

// ═══════════════════════════════════════════════════════════
//   3. 坐标变换矩阵 (CCF ↔ Bregma)
//   R × S × T — 与后端/OBJ烘焙完全一致
// ═══════════════════════════════════════════════════════════

/**
 * 构建两个 4×4 变换矩阵，实现 CCF 体素坐标与 Bregma 立体定位坐标的双向转换
 *
 * 变换链路：
 *   CCF 体素 → 平移到 Bregma 原点 → 物理缩放 (μm→mm, 含 xy 翻转)
 *   → Z 轴微旋转 (5°) → Bregma 空间
 *
 * @param {number} bl_distance - 用户实测的 Bregma-Lambda 距离 (mm)
 * @returns {{ ccfToBregma: Matrix4, bregmaToCcf: Matrix4 }}
 */
function getTransformMatrices(bl_distance) {
    const scaleFactor = bl_distance / STD_BL_DIST;

    // Step 1: 平移矩阵 - 将 Bregma 点移到原点
    const matTranslate = new THREE.Matrix4().makeTranslation(-BREGMA_CCF.x, -BREGMA_CCF.y, -BREGMA_CCF.z);

    // Step 2: 缩放矩阵 - 体素 → 毫米，并修正坐标轴方向
    // 三个轴的缩放系数不同（解剖学上的各向异性），并除以 100 将 μm 转为 mm
    const matScale = new THREE.Matrix4().makeScale(
        (-1.031 / 100) * scaleFactor,  // X 轴取反：CCF 前=正，Bregma 前=负
        (0.885 / 100) * scaleFactor,   // Y 轴: DV 正值=腹侧（与 MATLAB 一致）
        (0.952 / 100) * scaleFactor
    );

    // Step 3: 旋转矩阵 - Z 轴微调 5°（解剖学偏转角）
    const matRotate = new THREE.Matrix4().makeRotationZ(THREE.MathUtils.degToRad(5));

    // 组合变换：CCF → Bregma = R × S × T
    const ccfToBregma = new THREE.Matrix4().multiply(matRotate).multiply(matScale).multiply(matTranslate);

    // 逆变换：Bregma → CCF（用于从立体定位坐标反查体素坐标）
    const bregmaToCcf = new THREE.Matrix4().copy(ccfToBregma).invert();

    return { ccfToBregma, bregmaToCcf };
}

function setLruCache(map, key, value, limit) {
    if (map.has(key)) map.delete(key);
    map.set(key, value);
    while (map.size > limit) {
        map.delete(map.keys().next().value);
    }
}

function getLruCache(map, key) {
    if (!map.has(key)) return null;
    const value = map.get(key);
    map.delete(key);
    map.set(key, value);
    return value;
}

function getBregmaPlaneCoord(ap, ml, dv) {
    return currentPlane === 'coronal' ? ap : (currentPlane === 'sagittal' ? ml : dv);
}

function getSliceKey(ap, ml, dv, bl) {
    return `bregma:${currentPlane}:${getBregmaPlaneCoord(ap, ml, dv).toFixed(3)}:bl=${bl.toFixed(3)}`;
}

function getVoxelKey(vAP, vDV, vML) {
    return `${vAP}:${vDV}:${vML}`;
}

function getProbeAreasKey(ap, ml, dv, pitch, rot, bl) {
    return `probe:${ap.toFixed(3)}:${ml.toFixed(3)}:${dv.toFixed(3)}:${pitch.toFixed(3)}:${rot.toFixed(3)}:bl=${bl.toFixed(3)}`;
}

function getBregmaVolumeBounds(bl) {
    const { ccfToBregma } = getTransformMatrices(bl);
    const corners = [
        [0, 0, 0], [AP_SIZE_FULL - 1, 0, 0], [0, DV_SIZE_FULL - 1, 0], [AP_SIZE_FULL - 1, DV_SIZE_FULL - 1, 0],
        [0, 0, ML_SIZE_FULL - 1], [AP_SIZE_FULL - 1, 0, ML_SIZE_FULL - 1],
        [0, DV_SIZE_FULL - 1, ML_SIZE_FULL - 1], [AP_SIZE_FULL - 1, DV_SIZE_FULL - 1, ML_SIZE_FULL - 1],
    ].map(([x, y, z]) => new THREE.Vector3(x, y, z).applyMatrix4(ccfToBregma));

    return corners.reduce((bounds, p) => ({
        apMin: Math.min(bounds.apMin, p.x),
        apMax: Math.max(bounds.apMax, p.x),
        dvMin: Math.min(bounds.dvMin, p.y),
        dvMax: Math.max(bounds.dvMax, p.y),
        mlMin: Math.min(bounds.mlMin, p.z),
        mlMax: Math.max(bounds.mlMax, p.z),
    }), {
        apMin: Infinity, apMax: -Infinity,
        dvMin: Infinity, dvMax: -Infinity,
        mlMin: Infinity, mlMax: -Infinity,
    });
}

function invalidateBaseLayer() {
    currentBaseImageKey = "";
    currentBaseImageData = null;
}

function useSliceData(cacheKey, sliceEntry) {
    currentSliceKey = cacheKey;
    lastSliceCoord = sliceEntry.planeCoord;
    currentSliceData = sliceEntry.gray;
    currentAnnotationData = sliceEntry.annotation;
    invalidateBaseLayer();
}

function requestDrawSlice(ap, ml, dv, bl) {
    pendingDrawArgs = { ap, ml, dv, bl };
    if (pendingDrawFrame) return;
    pendingDrawFrame = requestAnimationFrame(() => {
        pendingDrawFrame = 0;
        const args = pendingDrawArgs;
        pendingDrawArgs = null;
        if (args) drawSliceForPlane(args.ap, args.ml, args.dv, args.bl);
    });
}

function abortActiveRequests() {
    if (activeSliceAbortController) activeSliceAbortController.abort();
    if (activeVoxelAbortController) activeVoxelAbortController.abort();
    if (activeProbeAreasAbortController) activeProbeAreasAbortController.abort();
    activeSliceAbortController = null;
    activeVoxelAbortController = null;
    activeProbeAreasAbortController = null;
    sliceRequestId++;
    voxelRequestId++;
    probeAreasRequestId++;
}

// =============================================================================
// GLTF + Draco 加载器初始化
// =============================================================================
const dracoLoader = new DRACOLoader();
dracoLoader.setDecoderPath('https://unpkg.com/three@0.160.0/examples/jsm/libs/draco/');
const gltfLoader = new GLTFLoader();
gltfLoader.setDRACOLoader(dracoLoader);

// ═══════════════════════════════════════════════════════════
//   4. 脑区字典加载 (CSV → brainDict)
// ═══════════════════════════════════════════════════════════

/**
 * 自动加载脑区结构字典 (structure_tree_safe_2017.csv)
 *
 * CSV 格式字段：id, atlas_id, name, acronym, color_hex_triplet, ...
 *
 * 关键设计：使用数组物理索引（而非 CSV 中的 id 字段）作为字典键
 * 这是因为 annotation 矩阵中存储的标签值对应的是排列序号而非原始 id
 */
async function autoLoadDictionary() {
    try {
        const response = await fetch('/models/structure_tree_safe_2017.csv');
        // 404/500 等响应不能交给 PapaParse，否则会把错误页当成 CSV 解析。
        if (!response.ok) {
            throw new Error(`Dictionary request failed: ${response.status}`);
        }
        Papa.parse(await response.text(), {
            header: true,
            skipEmptyLines: true,
            complete: function(results) {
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
                console.log('脑区字典加载完成，共', Object.keys(brainDict).length, '条记录');
                invalidateBaseLayer();
                updateKinematics();
            }
        });
    } catch (e) {
        console.error('脑区字典加载失败:', e);
        // 字典只影响脑区名称和颜色，失败时仍然先渲染切片与模型，避免首页空白。
        updateKinematics();
    }
}
autoLoadDictionary();

// ═══════════════════════════════════════════════════════════
//   5. Three.js 场景 & 相机 & 光照
//   🔧可调: camera.position / 光照强度
// ═══════════════════════════════════════════════════════════

const threeContainer = document.getElementById('threejs-container');
const scene = new THREE.Scene();
scene.background = new THREE.Color(0xffffff);

// 透视相机：50° 视场角，近裁面 0.1，远裁面 1000
const camera = new THREE.PerspectiveCamera(50, threeContainer.clientWidth / threeContainer.clientHeight, 0.1, 1000);
camera.position.set(9, 9, 9);

// WebGL 渲染器：开启抗锯齿
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setSize(threeContainer.clientWidth, threeContainer.clientHeight);
threeContainer.appendChild(renderer.domElement);

// OrbitControls：鼠标旋转/缩放/平移控制器
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 0, 0);  // 聚焦 Bregma 原点
controls.update();

// 光照：环境光 + 相机跟随方向光（旋转时亮度不变）
scene.add(new THREE.AmbientLight(0xffffff, 0.5));
const headLight = new THREE.DirectionalLight(0xffffff, 0.75);
scene.add(headLight);

		// --- 6a. 坐标轴指示器 ---
		// 🔧可调: AXIS_LEN 轴长 / COL_AP,COL_DV,COL_ML 颜色
		// 坐标系: X=AP(前后), Y=-DV(背腹反向), Z=ML(左右)
	const gridGroup = new THREE.Group();
	(function () {
	    const AXIS_LEN = 1.0;           // 🔧可调: 轴长 (mm)，仅正方向

	    // 轴颜色：AP=红, DV=蓝, ML=绿
	    const COL_AP = 0xc62828, COL_DV = 0x1565c0, COL_ML = 0x2e7d32;

	    const axesGroup = new THREE.Group();

	    // 主轴（原点 → +1）
	    axesGroup.add(new THREE.Line(
	        new THREE.BufferGeometry().setFromPoints([
	            new THREE.Vector3(0, 0, 0), new THREE.Vector3(AXIS_LEN, 0, 0)]),
	        new THREE.LineBasicMaterial({ color: COL_AP })));
	    axesGroup.add(new THREE.Line(
	        new THREE.BufferGeometry().setFromPoints([
	            new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, -AXIS_LEN, 0)]),
	        new THREE.LineBasicMaterial({ color: COL_DV })));
	    axesGroup.add(new THREE.Line(
	        new THREE.BufferGeometry().setFromPoints([
	            new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, AXIS_LEN)]),
	        new THREE.LineBasicMaterial({ color: COL_ML })));
	    gridGroup.add(axesGroup);
	    scene.add(gridGroup);
	})();

// ═══════════════════════════════════════════════════════════
//   6. 脑模型加载 (GLTF + Draco)
//   🔧可调: material 参数 (opacity/roughness/metalness/color)
//   🔧可调: loadBrainModel('30um') 精度选择
// ═══════════════════════════════════════════════════════════

/**
 * 加载指定精度的脑模型 GLB 文件（由 make_3d_model.py 生成，Draco 压缩）
 * 切换精度时先移除旧模型，再加载新模型。
 */
function loadBrainModel(resolution) {
    gltfLoader.load(
        `/models/brain_${resolution}.glb`,
        function (gltf) {
            if (brainMesh) scene.remove(brainMesh);
            const material = new THREE.MeshStandardMaterial({
                color: 0x808080,
                roughness: 0.7,    // 🔧可调: 表面粗糙度
                metalness: 0.05,
                transparent: true,
                opacity: 0.25,     // 🔧可调: 脑模型透明度 (0~1)
                depthWrite: false,
                side: THREE.FrontSide,
            });
            gltf.scene.traverse(child => {
                if (child.isMesh) {
                    child.material = material;
                }
            });
            brainMesh = gltf.scene;
            brainMesh.renderOrder = 1;
            brainMesh.position.set(0, 0, 0);

            // 计算模型包围盒中心，用于 OrbitControls 注视点
            const box = new THREE.Box3().setFromObject(brainMesh);
            brainCenter.copy(box.getCenter(new THREE.Vector3()));
            applyBrainScale();
            scene.add(brainMesh);
        },
        undefined,
        function (err) {
            console.error(`脑模型加载失败 [${resolution}]:`, err);
        }
    );
}

// 默认加载 10 μm 模型
loadBrainModel('30um');


/**
 * 按当前 B-L 距离均匀缩放大脑模型。
 * 模型坐标已在 Python 端烘焙为 Bregma mm（标准 B-L=4.1mm），
 * 前端只需对个体差异做围绕 Bregma 原点的均匀缩放。
 */
function applyBrainScale() {
    if (!brainMesh) return;
    const bl = parseFloat(document.getElementById('sliderBL').value);
    // B-L 调整系数为均匀缩放——各向异性已烘焙在 OBJ 导出坐标中
    // (AP=-1.031/100, DV=0.885/100, ML=0.952/100 已在 CCF→Bregma 变换中处理)
    const scaleFactor = bl / STD_BL_DIST;
    brainMesh.scale.set(scaleFactor, scaleFactor, scaleFactor);
}

// ═══════════════════════════════════════════════════════════
//   8. 探针 3D 模型
//   🔧可调: shaftLength/shaftRadius/颜色
//   🔧可调: 引导线 dashSize/gapSize/颜色
// ═══════════════════════════════════════════════════════════

const probeGroup = new THREE.Group();

const shaftLength = 2.0;  // 🔧可调: 探针轴长 (mm)
const shaftRadius = 0.03; // 🔧可调: 探针轴半径 (mm)
const SHAFT_SEG_RADIUS = 0.035; // 🔧可调: 分段着色圆柱半径（略宽于基础杆）
const PROBE_RENDER_ORDER = 100;

// 基础蓝色探针杆（脑区数据未到达时显示）
const probeShaftCylinder = new THREE.Mesh(
    new THREE.CylinderGeometry(shaftRadius, shaftRadius, shaftLength, 8),
    new THREE.MeshStandardMaterial({
        color: 0x2266cc,
        roughness: 0.4,
        metalness: 0.3,
        emissive: 0x001133,
        emissiveIntensity: 0.3,
        transparent: true,
        opacity: 1.0,
        depthTest: false,
        depthWrite: false,
    })
);
// 圆柱默认中心在原点，向上移到 y=0 为尖端
probeShaftCylinder.position.y = shaftLength / 2;
probeGroup.add(probeShaftCylinder);

// 脑区分段着色容器（挂在 probeGroup 下，跟随探针移动旋转）
const probeAreaGroup = new THREE.Group();
probeGroup.add(probeAreaGroup);

// ---- 轨迹引导虚线：红色虚线从尖端(y=0)向前延伸 ----
const guideHalf = 1.0;  // 虚线长度的一半 (mm)
const guideGeom = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(0, -guideHalf, 0),
    new THREE.Vector3(0, 0, 0),
]);
const guideMat = new THREE.LineDashedMaterial({
    color: 0xff3333,
    dashSize: 0.15,
    gapSize: 0.08,
    transparent: true,
    opacity: 1.0,
    depthTest: false,
    depthWrite: false,
});
const guideLine = new THREE.Line(guideGeom, guideMat);
guideLine.computeLineDistances();
probeGroup.add(guideLine);
probeGroup.renderOrder = PROBE_RENDER_ORDER;
probeGroup.traverse(child => {
    child.renderOrder = PROBE_RENDER_ORDER;
});

scene.add(probeGroup);

// ═══════════════════════════════════════════════════════════
//   9. 正交切面 3D 显示
//   复用 2D Canvas 已算好的基底图，0 额外 API 请求
//   🔧可调: 平面透明度 opacity
// ═══════════════════════════════════════════════════════════

const AP_SIZE_FULL = 1320, DV_SIZE_FULL = 800, ML_SIZE_FULL = 1140;

// 离屏 Canvas — 初始化为最大切片尺寸，避免后续 resize
offscreen3d = document.createElement('canvas');
offscreen3d.width = 1320;
offscreen3d.height = 1320;
offscreen3dCtx = offscreen3d.getContext('2d', { willReadFrequently: true });

// 纹理
slice3dTexture = new THREE.CanvasTexture(offscreen3d);
slice3dTexture.flipY = false;
slice3dTexture.minFilter = THREE.LinearFilter;
slice3dTexture.magFilter = THREE.LinearFilter;

// 网格
const _sliceMat = new THREE.MeshBasicMaterial({
    map: slice3dTexture,
    transparent: true,
    opacity: 1.0,   // 🔧可调: 3D 切片透明度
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
 * 更新正交切面 3D 平面的空间位置。
 * 根据当前切面类型（冠状/矢状/水平）计算四个角在 Bregma 空间的坐标。
 */
function updateSlice3dMesh(ap, ml, dv, bl) {
    const bounds = getBregmaVolumeBounds(bl);
    const apStart = bounds.apMax, apEnd = bounds.apMin;
    const dvStart = bounds.dvMin, dvEnd = bounds.dvMax;
    const mlStart = bounds.mlMin, mlEnd = bounds.mlMax;

    // UV 顶点顺序为 [左上, 右上, 右下, 左下]。
    // 必须与后端切片像素布局一致：coronal W=ML/H=DV, sagittal W=AP/H=DV, horizontal W=ML/H=AP。
    let corners;
    if (currentPlane === 'coronal')
        corners = [[ap, -dvStart, mlStart], [ap, -dvStart, mlEnd], [ap, -dvEnd, mlEnd], [ap, -dvEnd, mlStart]];
    else if (currentPlane === 'sagittal')
        corners = [[apStart, -dvStart, ml], [apEnd, -dvStart, ml], [apEnd, -dvEnd, ml], [apStart, -dvEnd, ml]];
    else
        corners = [[apStart, -dv, mlStart], [apStart, -dv, mlEnd], [apEnd, -dv, mlEnd], [apEnd, -dv, mlStart]];

    const verts = new Float32Array(corners.flat());
    const uvs = new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]);
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(verts, 3));
    geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geom.setIndex([0, 1, 2, 0, 2, 3]);
    geom.computeVertexNormals();
    slice3dMesh.geometry.dispose();
    slice3dMesh.geometry = geom;
}

/**
 * 刷新 3D 切片：复用 currentBaseImageData → 离屏 Canvas → 纹理。
 */
function refreshSlice3D(ap, ml, dv, bl) {
    if (!showSlice3D || !slice3dMesh || !currentSliceData) {
        if (slice3dMesh) slice3dMesh.visible = false;
        return;
    }
    updateSlice3dMesh(ap, ml, dv, bl);
    if (currentBaseImageData) {
        const w = currentBaseImageData.width, h = currentBaseImageData.height;
        if (offscreen3d.width !== w || offscreen3d.height !== h) {
            offscreen3d.width = w;
            offscreen3d.height = h;
            // Canvas 尺寸变了 → 重建纹理
            slice3dTexture.dispose();
            slice3dTexture = new THREE.CanvasTexture(offscreen3d);
            slice3dTexture.flipY = false;
            slice3dTexture.minFilter = THREE.LinearFilter;
            slice3dTexture.magFilter = THREE.LinearFilter;
            slice3dMesh.material.map = slice3dTexture;
        }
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
        requestAnimationFrame(() => {
            resizeThreeView();
            updateProbeAreaStripSize();
        });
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
    draw2DFromCurrentCoords();
});

// 彩色覆盖开关
document.getElementById('showOverlay').addEventListener('change', (e) => {
    showOverlay = e.target.checked;
    draw2DFromCurrentCoords();
});

// 3D 切片显示开关
document.getElementById('showSlice3D').addEventListener('change', (e) => {
    showSlice3D = e.target.checked;
    if (showSlice3D) refreshSlice3D(lastBregmaAP, lastBregmaML, lastBregmaDV, lastBL);
    if (slice3dMesh) slice3dMesh.visible = (currentMainView === '3d' && showSlice3D && !!currentSliceData);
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
                : (annoBuffer.byteLength === numPixels * 2 ? new Uint16Array(annoBuffer) : new Uint8Array(annoBuffer)),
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

// ═══════════════════════════════════════════════════════════
//  12.5 探针脑区条带 — 数据获取 + 3D 着色 + 2D 面板
// ═══════════════════════════════════════════════════════════

/**
 * 请求后端 /get_probe_areas 获取探针轨迹上的脑区分段数据。
 * 复用 LRU 缓存 + AbortController + requestId 去重模式。
 */
async function fetchProbeAreas(ap, ml, dv, pitch, rot, bl) {
    const cacheKey = getProbeAreasKey(ap, ml, dv, pitch, rot, bl);

    // 缓存命中
    const cached = getLruCache(probeAreasCache, cacheKey);
    if (cached !== null) {
        currentProbeAreasKey = cacheKey;
        probeAreaSegments = cached;
        update3DProbeShaftColors();
        drawProbeAreaStrip();
        return;
    }

    // 去重：abort 旧请求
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
        drawProbeAreaStrip();
    } catch (err) {
        if (err.name !== 'AbortError') console.error("探针脑区查询失败", err);
    } finally {
        if (activeProbeAreasAbortController === controller)
            activeProbeAreasAbortController = null;
    }
}

/**
 * 将探针杆按脑区分段着色。
 * 每段生成一个短圆柱，颜色从 brainDict 查找。
 */
function update3DProbeShaftColors() {
    // 清理旧分段
    while (probeAreaGroup.children.length > 0) {
        const child = probeAreaGroup.children[0];
        if (child.geometry) child.geometry.dispose();
        if (child.material) child.material.dispose();
        probeAreaGroup.remove(child);
    }

    const segs = probeAreaSegments.segments;
    const insDepth = probeAreaSegments.insertion_depth || 0;

    if (!segs || segs.length === 0) {
        probeShaftCylinder.visible = true;
        return;
    }

    probeShaftCylinder.visible = false;

    segs.forEach(seg => {
        const h = seg.depth_end - seg.depth_start;
        if (h <= 0) return;

        const centerY = insDepth + seg.depth_start + h / 2;

        // 颜色：从 brainDict 查脑区 hex 色值
        let hexColor = 0x808080;
        const info = brainDict[seg.region_id];
        if (info && info.color_hex_triplet) {
            hexColor = parseInt(info.color_hex_triplet, 16);
        }

        const geom = new THREE.CylinderGeometry(SHAFT_SEG_RADIUS, SHAFT_SEG_RADIUS, h, 8);
        const mat = new THREE.MeshStandardMaterial({
            color: hexColor,
            roughness: 0.3,
            metalness: 0.1,
            transparent: true,
            opacity: 0.95,
            depthTest: false,
            depthWrite: false,
        });
        const mesh = new THREE.Mesh(geom, mat);
        mesh.position.y = centerY;
        mesh.renderOrder = PROBE_RENDER_ORDER;
        probeAreaGroup.add(mesh);
    });
}

/**
 * 绘制 2D 脑区条带面板（参考 NTE 右侧面板风格）。
 * 深度轴：0=入脑点（顶部），最大值=最深点（底部）。
 */
function drawProbeAreaStrip() {
    const canvas = probeAreaStripCanvas;
    const ctx = probeAreaStripCtx;
    const segs = probeAreaSegments.segments;

    ctx.clearRect(0, 0, canvas.width, canvas.height);

    if (!segs || segs.length === 0) return;

    const pad = 12;
    const usableH = canvas.height - pad * 2;
    const stripW = canvas.width - pad * 2;   // 条带区域宽度
    const stripX = pad;
    const maxDepth = segs[segs.length - 1].depth_end;
    if (maxDepth <= 0) return;

    // ---- 逐段填色 ----
    segs.forEach(seg => {
        const y0 = pad + (seg.depth_start / maxDepth) * usableH;
        const y1 = pad + (seg.depth_end / maxDepth) * usableH;

        const info = brainDict[seg.region_id];
        let fillStyle = '#808080';
        if (info && info.rgb) {
            fillStyle = `rgb(${info.rgb[0]},${info.rgb[1]},${info.rgb[2]})`;
        }

        ctx.fillStyle = fillStyle;
        ctx.fillRect(stripX, y0, stripW, y1 - y0);

        // 段边界白线（非第一段）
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
    ctx.moveTo(stripX, pad);
    ctx.lineTo(stripX + stripW, pad);
    ctx.stroke();

    // ---- 深度刻度（左侧短横线 + 标签）----
    ctx.fillStyle = '#555';
    ctx.font = '9px "Consolas", monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    const tickInterval = maxDepth > 0.6 ? 0.2 : 0.1;
    for (let d = 0; d <= maxDepth + tickInterval / 2; d += tickInterval) {
        const y = pad + (d / maxDepth) * usableH;
        if (y > pad + usableH + 1) continue;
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

    // ---- 脑区缩写标签（仅高度 > 12px 的段）----
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 10px "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    segs.forEach(seg => {
        const y0 = pad + (seg.depth_start / maxDepth) * usableH;
        const y1 = pad + (seg.depth_end / maxDepth) * usableH;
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

/**
 * 响应式缩放条带 Canvas：按 CSS 实际尺寸 × devicePixelRatio 重设像素尺寸。
 */
function updateProbeAreaStripSize() {
    const rect = probeAreaStripCanvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.floor(rect.width * dpr);
    const h = Math.floor(rect.height * dpr);
    if (probeAreaStripCanvas.width !== w || probeAreaStripCanvas.height !== h) {
        probeAreaStripCanvas.width = w;
        probeAreaStripCanvas.height = h;
        // 缩放上下文，使绘制坐标仍以 CSS 像素为单位
        probeAreaStripCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
        drawProbeAreaStrip();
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
        probeAreaSegments = { segments: [], insertion_depth: 0 };
        update3DProbeShaftColors();
        drawProbeAreaStrip();
        regionAcronym3dEl.innerText = "❌ 探针位于脑外";
        regionAcronym3dEl.style.color = "#f44336";
        regionFullName3dEl.innerText = "";
        if (slice3dMesh) slice3dMesh.visible = false;
        ctx2d.clearRect(0, 0, canvas2d.width, canvas2d.height);
        return;
    }

    // ---- Step 6.5: 并行请求探针脑区条带数据（非阻塞）----
    fetchProbeAreas(ap, ml, dv, pitch, rot, bl);

    // ---- Step 7: 请求切片数据 ----
    const sliceReady = await loadSliceData(ap, ml, dv, bl);
    if (!sliceReady) return;

    // ---- Step 8: 刷新 3D 切片平面 ----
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
function axisPixel(value, start, end, size) {
    if (Math.abs(end - start) < 1e-12) return 0;
    return (value - start) * (size - 1) / (end - start);
}

function getSliceGeometry(ap, ml, dv, bl) {
    const bounds = getBregmaVolumeBounds(bl);
    const apStart = bounds.apMax, apEnd = bounds.apMin;
    const dvStart = bounds.dvMin, dvEnd = bounds.dvMax;
    const mlStart = bounds.mlMin, mlEnd = bounds.mlMax;

    const apPixel = axisPixel(ap, apStart, apEnd, AP_SIZE_FULL);
    const dvPixel = axisPixel(dv, dvStart, dvEnd, DV_SIZE_FULL);
    const mlPixel = axisPixel(ml, mlStart, mlEnd, ML_SIZE_FULL);

    switch (currentPlane) {
        case 'coronal':
        default:
            return { W: ML_SIZE_FULL, H: DV_SIZE_FULL, crossX: mlPixel, crossY: dvPixel };
        case 'sagittal':
            return { W: AP_SIZE_FULL, H: DV_SIZE_FULL, crossX: apPixel, crossY: dvPixel };
        case 'horizontal':
            return { W: ML_SIZE_FULL, H: AP_SIZE_FULL, crossX: mlPixel, crossY: apPixel };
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

        // 同步更新 3D 切片纹理（复用 2D 基底图）
        if (slice3dMesh && showSlice3D) {
            if (offscreen3d.width !== W || offscreen3d.height !== H) {
                offscreen3d.width = W;
                offscreen3d.height = H;
                // Canvas 尺寸变了 → 重建纹理
                slice3dTexture.dispose();
                slice3dTexture = new THREE.CanvasTexture(offscreen3d);
                slice3dTexture.flipY = false;
                slice3dTexture.minFilter = THREE.LinearFilter;
                slice3dTexture.magFilter = THREE.LinearFilter;
                slice3dMesh.material.map = slice3dTexture;
            }
            offscreen3dCtx.putImageData(imgData, 0, 0);
            slice3dTexture.needsUpdate = true;
        }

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
    if (currentMainView === '3d') updateProbeAreaStripSize();
    if (currentMainView === '2d') draw2DFromCurrentCoords();
});
