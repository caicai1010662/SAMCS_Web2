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
//   1. 导入 & 全局状态
// ═══════════════════════════════════════════════════════════

let brainDict = {};                    // 脑区字典：索引 → { acronym, name, color_hex_triplet, rgb }
const canvas2d = document.getElementById('sliceCanvas');
const ctx2d = canvas2d.getContext('2d');

let currentSliceData = null;           // 当前 AP 位置的灰度切片数据 (Uint16Array)
let currentAnnotationData = null;      // 当前 AP 位置的标注切片数据 (Uint32Array/Uint16Array/Uint8Array)
let lastVoxelAP = -1;                  // 上一次请求的切片坐标，用于减少不必要的网络请求
let currentPlane = 'coronal';          // 当前切面: coronal / sagittal / horizontal / oblique
let lastSliceCoord = -1;               // 当前切面上次请求的坐标值
let obliqueSliceW = 1140;              // 斜切面画布宽度（从后端响应头动态读取）
let obliqueSliceH = 800;               // 斜切面画布高度
let obliqueTipX = 570;                 // 斜切面针尖 X 像素坐标
let obliqueTipY = 44;                  // 斜切面针尖 Y 像素坐标
// 3D 斜切面：脑内半透明纹理平面
let oblique3dMesh = null;              // THREE.Mesh
let oblique3dTexture = null;           // THREE.CanvasTexture
let offscreenCanvas3d = null;          // OffscreenCanvas 用于生成纹理
let offscreenCtx3d = null;
let showOblique3D = true;              // 3D 斜切面显示开关
let oblique3dSliceData = null;         // 3D 斜切面专用灰度数据，独立于 2D 当前切片
let oblique3dAnnotationData = null;    // 3D 斜切面专用标注数据
let oblique3dRequestId = 0;            // 3D 斜切面请求序号，用于忽略过期响应
let obliqueHMin = -6, obliqueHMax = 6; // Bregma mm 水平轴范围
let obliqueDvMin = -1, obliqueDvMax = 7; // Bregma mm DV 轴范围
let obliqueHdirAp = 0, obliqueHdirMl = 1; // 水平轴方向（Bregma AP/ML 分量）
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
const oblique3dCache = new Map();
const voxelCache = new Map();
let activeSliceAbortController = null;
let activeOblique3dAbortController = null;
let activeVoxelAbortController = null;
let currentSliceKey = "";
let currentVoxelKey = "";
let currentBaseImageKey = "";
let currentBaseImageData = null;
let pendingDrawFrame = 0;
let pendingDrawArgs = null;
let lastBregmaAP = 0, lastBregmaML = 0, lastBregmaDV = 0, lastBL = 4.1;
let currentMainView = '3d';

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
    if (currentPlane === 'oblique') return 0;
    return currentPlane === 'coronal' ? ap : (currentPlane === 'sagittal' ? ml : dv);
}

function getObliqueSliceKey(ap, ml, dv, bl, pitch, yaw) {
    return `bregma:oblique:p=${pitch.toFixed(1)}:y=${yaw.toFixed(1)}:ap=${ap.toFixed(2)}:ml=${ml.toFixed(2)}:dv=${dv.toFixed(2)}:bl=${bl.toFixed(3)}`;
}

function getSliceKey(ap, ml, dv, bl, pitch, yaw) {
    if (currentPlane === 'oblique') {
        return getObliqueSliceKey(ap, ml, dv, bl, pitch, yaw);
    }
    return `bregma:${currentPlane}:${getBregmaPlaneCoord(ap, ml, dv).toFixed(3)}:bl=${bl.toFixed(3)}`;
}

function getVoxelKey(vAP, vDV, vML) {
    return `${vAP}:${vDV}:${vML}`;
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
    // 斜切面：从缓存条目恢复动态尺寸，避免画布与数据不匹配
    if (sliceEntry.obliqueW !== undefined) {
        obliqueSliceW = sliceEntry.obliqueW;
        obliqueSliceH = sliceEntry.obliqueH;
        obliqueTipX = sliceEntry.obliqueTX;
        obliqueTipY = sliceEntry.obliqueTY;
        obliqueHMin = sliceEntry.obliqueHMin;
        obliqueHMax = sliceEntry.obliqueHMax;
        obliqueDvMin = sliceEntry.obliqueDvMin;
        obliqueDvMax = sliceEntry.obliqueDvMax;
        obliqueHdirAp = sliceEntry.obliqueHdirAp;
        obliqueHdirMl = sliceEntry.obliqueHdirMl;
        oblique3dSliceData = sliceEntry.gray;
        oblique3dAnnotationData = sliceEntry.annotation;
    }
    invalidateBaseLayer();
}

function applyOblique3dEntry(sliceEntry) {
    obliqueSliceW = sliceEntry.obliqueW;
    obliqueSliceH = sliceEntry.obliqueH;
    obliqueTipX = sliceEntry.obliqueTX;
    obliqueTipY = sliceEntry.obliqueTY;
    obliqueHMin = sliceEntry.obliqueHMin;
    obliqueHMax = sliceEntry.obliqueHMax;
    obliqueDvMin = sliceEntry.obliqueDvMin;
    obliqueDvMax = sliceEntry.obliqueDvMax;
    obliqueHdirAp = sliceEntry.obliqueHdirAp;
    obliqueHdirMl = sliceEntry.obliqueHdirMl;
    oblique3dSliceData = sliceEntry.gray;
    oblique3dAnnotationData = sliceEntry.annotation;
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
    if (activeOblique3dAbortController) activeOblique3dAbortController.abort();
    if (activeVoxelAbortController) activeVoxelAbortController.abort();
    activeSliceAbortController = null;
    activeOblique3dAbortController = null;
    activeVoxelAbortController = null;
    sliceRequestId++;
    oblique3dRequestId++;
    voxelRequestId++;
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
//   🔧可调: loadBrainModel('10um') 精度选择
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

// 默认加载 40μm 模型
loadBrainModel('10um');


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
probeGroup.add(new THREE.Mesh(
    new THREE.CylinderGeometry(shaftRadius, shaftRadius, shaftLength, 8),
    new THREE.MeshStandardMaterial({
        color: 0x2266cc,
        roughness: 0.4,
        metalness: 0.3,
        emissive: 0x001133,
        emissiveIntensity: 0.3,
    })
));
// 圆柱默认中心在原点，向上移到 y=0 为尖端
probeGroup.children[0].position.y = shaftLength / 2;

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
});
const guideLine = new THREE.Line(guideGeom, guideMat);
guideLine.computeLineDistances();
probeGroup.add(guideLine);
probeGroup.renderOrder = 0;

scene.add(probeGroup);

// ═══════════════════════════════════════════════════════════
//   9. 3D 斜切面
//   🔧可调: 纹理 opacity 0.82
// ═══════════════════════════════════════════════════════════

// 离屏 Canvas 用于生成 3D 纹理
offscreenCanvas3d = document.createElement('canvas');
offscreenCtx3d = offscreenCanvas3d.getContext('2d', { willReadFrequently: true });

// 纹理
oblique3dTexture = new THREE.CanvasTexture(offscreenCanvas3d);
oblique3dTexture.flipY = false;  // Canvas 原点在左上，保持与离屏一致
oblique3dTexture.minFilter = THREE.LinearFilter;
oblique3dTexture.magFilter = THREE.LinearFilter;

// 网格初始几何体（4 顶点矩形，等数据到达后更新位置）
const _dummyGeom = new THREE.PlaneGeometry(1, 1);
const _obliqueMat = new THREE.MeshBasicMaterial({
    map: oblique3dTexture,
    transparent: true,
    opacity: 0.82,
    side: THREE.DoubleSide,
    depthWrite: false,
    depthTest: false,
});
oblique3dMesh = new THREE.Mesh(_dummyGeom, _obliqueMat);
oblique3dMesh.renderOrder = 20;
oblique3dMesh.visible = false;
oblique3dMesh.name = 'oblique3dSlice';
scene.add(oblique3dMesh);

/**
 * 更新 3D 斜切面网格的空间位置与尺寸。
 * 使用自定义 BufferGeometry 直接设置世界坐标顶点，避免复杂的旋转计算。
 *
 * @param {number} ap - 探针尖 AP (Bregma mm)
 * @param {number} ml - 探针尖 ML (Bregma mm)
 */
function updateOblique3dMesh(ap, ml) {
    const hMin = obliqueHMin, hMax = obliqueHMax;
    const dvMin = obliqueDvMin, dvMax = obliqueDvMax;
    const hAp = obliqueHdirAp, hMl = obliqueHdirMl;

    // 四个角在 Bregma 空间 (AP, DV, ML)
    // Three.js: X=AP, Y=-DV, Z=ML
    const bl = new THREE.Vector3(ap + hMin * hAp, -dvMin, ml + hMin * hMl);
    const br = new THREE.Vector3(ap + hMax * hAp, -dvMin, ml + hMax * hMl);
    const tr = new THREE.Vector3(ap + hMax * hAp, -dvMax, ml + hMax * hMl);
    const tl = new THREE.Vector3(ap + hMin * hAp, -dvMax, ml + hMin * hMl);

    const vertices = new Float32Array([
        bl.x, bl.y, bl.z,   // 0: BL
        br.x, br.y, br.z,   // 1: BR
        tr.x, tr.y, tr.z,   // 2: TR
        tl.x, tl.y, tl.z,   // 3: TL
    ]);

    // UV: BL→(0,0) dv_min, TR→(1,1) dv_max（配合 flipY=false）
    const uvs = new Float32Array([0, 0,  1, 0,  1, 1,  0, 1]);
    const indices = [0, 1, 2, 0, 2, 3];

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(vertices, 3));
    geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geom.setIndex(indices);
    geom.computeVertexNormals();

    oblique3dMesh.geometry.dispose();
    oblique3dMesh.geometry = geom;
}

/**
 * 将当前 2D 基底图像（无标签/十字线）渲染到离屏 Canvas 并刷新 3D 纹理。
 */
function updateOblique3dTexture() {
    if (!oblique3dSliceData || !offscreenCtx3d) return;
    const W = obliqueSliceW, H = obliqueSliceH;
    if (W <= 0 || H <= 0) return;

    if (offscreenCanvas3d.width !== W) offscreenCanvas3d.width = W;
    if (offscreenCanvas3d.height !== H) offscreenCanvas3d.height = H;

    // 复用 2D 渲染管线生成 ImageData
    const imgData = offscreenCtx3d.createImageData(W, H);

    for (let i = 0; i < oblique3dSliceData.length; i++) {
        let r = 0, g = 0, b = 0;

        if (showTemplate) {
            let gray = oblique3dSliceData[i] * 0.5;
            if (gray > 255) gray = 255;
            r = gray; g = gray; b = gray;
        }

        if (showOverlay && oblique3dAnnotationData) {
            const regionIndex = oblique3dAnnotationData[i];
            if (regionIndex > 1) {
                const info = brainDict[regionIndex];
                if (info && info.rgb) {
                    if (showTemplate) {
                        // 🔧可调: 覆盖层透明度 — 0.1=底图保留 0.9=覆盖层混合
                        r = r * 0.1 + info.rgb[0] * 0.9;
                        g = g * 0.1 + info.rgb[1] * 0.9;
                        b = b * 0.1 + info.rgb[2] * 0.9;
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

    // 轮廓描边
    if (oblique3dAnnotationData) {
        const boundaryMask = buildBoundaryMask8(oblique3dAnnotationData, W, H);
        drawDilatedBoundary(imgData, boundaryMask, W, H, 1, [255, 255, 255], 0.5);
        drawDilatedBoundary(imgData, boundaryMask, W, H, 1, [32, 32, 32], 0.6);
    }

    offscreenCtx3d.putImageData(imgData, 0, 0);
    oblique3dTexture.needsUpdate = true;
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
        if (oblique3dMesh) oblique3dMesh.visible = showOblique3D && !!oblique3dSliceData;
        requestAnimationFrame(resizeThreeView);
        updateKinematics();
    } else {
        if (oblique3dMesh) oblique3dMesh.visible = false;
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
['sliderBL', 'sliderAP', 'sliderML', 'sliderDV', 'sliderPitch', 'sliderYaw'].forEach(id => {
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
    updateOblique3dTexture();
    draw2DFromCurrentCoords();
});

// 彩色覆盖开关
document.getElementById('showOverlay').addEventListener('change', (e) => {
    showOverlay = e.target.checked;
    updateOblique3dTexture();
    draw2DFromCurrentCoords();
});

// 3D 斜切面显示开关
document.getElementById('showOblique3D').addEventListener('change', (e) => {
    showOblique3D = e.target.checked;
    if (oblique3dMesh) {
        oblique3dMesh.visible = (currentMainView === '3d' && showOblique3D && !!oblique3dSliceData);
    }
    if (showOblique3D) {
        updateKinematics();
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

async function loadOblique3dSliceData(ap, ml, dv, bl, pitch, yaw) {
    if (!showOblique3D) {
        if (oblique3dMesh) oblique3dMesh.visible = false;
        return;
    }

    const cacheKey = getObliqueSliceKey(ap, ml, dv, bl, pitch, yaw);
    const cached = getLruCache(oblique3dCache, cacheKey);
    if (cached) {
        applyOblique3dEntry(cached);
        updateOblique3dMesh(ap, ml);
        updateOblique3dTexture();
        if (oblique3dMesh) oblique3dMesh.visible = currentMainView === '3d';
        return;
    }

    if (activeOblique3dAbortController) activeOblique3dAbortController.abort();
    const controller = new AbortController();
    activeOblique3dAbortController = controller;
    const requestId = ++oblique3dRequestId;

    try {
        const params = new URLSearchParams({ ap, ml, dv, pitch, yaw, bl });
        const [resGray, resAnno] = await Promise.all([
            fetch(`/get_oblique_slice?${params}`, { signal: controller.signal }),
            fetch(`/get_oblique_annotation_slice?${params}`, { signal: controller.signal })
        ]);
        if (!resGray.ok || !resAnno.ok) {
            throw new Error(`3D斜切面请求失败: gray=${resGray.status}, anno=${resAnno.status}`);
        }

        const W = parseInt(resGray.headers.get('X-Slice-Width'));
        const H = parseInt(resGray.headers.get('X-Slice-Height'));
        const grayBuffer = await resGray.arrayBuffer();
        const annoBuffer = await resAnno.arrayBuffer();
        if (requestId !== oblique3dRequestId || controller.signal.aborted) return;

        const numPixels = W * H;
        const sliceEntry = {
            planeCoord: 0,
            gray: new Uint16Array(grayBuffer),
            annotation: annoBuffer.byteLength === numPixels * 4
                ? new Uint32Array(annoBuffer)
                : (annoBuffer.byteLength === numPixels * 2 ? new Uint16Array(annoBuffer) : new Uint8Array(annoBuffer)),
            obliqueW: W,
            obliqueH: H,
            obliqueTX: parseFloat(resGray.headers.get('X-Slice-TipX')),
            obliqueTY: parseFloat(resGray.headers.get('X-Slice-TipY')),
            obliqueHMin: parseFloat(resGray.headers.get('X-Slice-HMin')),
            obliqueHMax: parseFloat(resGray.headers.get('X-Slice-HMax')),
            obliqueDvMin: parseFloat(resGray.headers.get('X-Slice-DvMin')),
            obliqueDvMax: parseFloat(resGray.headers.get('X-Slice-DvMax')),
        };

        const pRad = THREE.MathUtils.degToRad(90 - pitch);
        const yRad = THREE.MathUtils.degToRad(-yaw);
        const dx = Math.sin(yRad);
        const dz = Math.sin(pRad) * Math.cos(yRad);
        const hMag = Math.sqrt(dx * dx + dz * dz);
        if (hMag < 1e-10) {
            sliceEntry.obliqueHdirAp = 0;
            sliceEntry.obliqueHdirMl = 1;
        } else {
            sliceEntry.obliqueHdirAp = dx / hMag;
            sliceEntry.obliqueHdirMl = dz / hMag;
        }

        setLruCache(oblique3dCache, cacheKey, sliceEntry, SLICE_CACHE_LIMIT);
        applyOblique3dEntry(sliceEntry);
        updateOblique3dMesh(ap, ml);
        updateOblique3dTexture();
        if (oblique3dMesh) oblique3dMesh.visible = currentMainView === '3d';
    } catch (e) {
        if (e.name !== 'AbortError') console.error("3D斜切面加载失败", e);
    } finally {
        if (activeOblique3dAbortController === controller) activeOblique3dAbortController = null;
    }
}

// ═══════════════════════════════════════════════════════════
//  13. 运动学更新 (核心)
//   坐标变换 → 探针定位 → 切片请求 → 脑区查询 → 渲染
// ═══════════════════════════════════════════════════════════

async function loadSliceData(ap, ml, dv, bl, pitch, yaw) {
    const isOblique = currentPlane === 'oblique';
    const cacheKey = getSliceKey(ap, ml, dv, bl, pitch, yaw);
    const planeCoord = isOblique ? 0 : getBregmaPlaneCoord(ap, ml, dv);
    if (currentSliceKey !== cacheKey && activeSliceAbortController) {
        activeSliceAbortController.abort();
        activeSliceAbortController = null;
        sliceRequestId++;
    }

    const cached = getLruCache(sliceCache, cacheKey);
    if (cached) {
        if (currentSliceKey !== cacheKey) useSliceData(cacheKey, cached);
        if (isOblique) {
            updateOblique3dMesh(ap, ml);
            updateOblique3dTexture();
            oblique3dMesh.visible = currentMainView === '3d' && showOblique3D;
        }
        return true;
    }

    if (activeSliceAbortController) activeSliceAbortController.abort();
    const controller = new AbortController();
    activeSliceAbortController = controller;
    const requestId = ++sliceRequestId;
    sliceStatusEl.innerText = "切片数据加载中...";

    try {
        let resGray, resAnno;

        if (isOblique) {
            // 斜切面：调用 oblique 专用端点
            const params = new URLSearchParams({ ap, ml, dv, pitch, yaw, bl });
            [resGray, resAnno] = await Promise.all([
                fetch(`/get_oblique_slice?${params}`, { signal: controller.signal }),
                fetch(`/get_oblique_annotation_slice?${params}`, { signal: controller.signal })
            ]);
        } else {
            // 正交面：原有逻辑
            const params = new URLSearchParams({ plane: currentPlane, ap, ml, dv, bl });
            [resGray, resAnno] = await Promise.all([
                fetch(`/get_bregma_slice?${params}`, { signal: controller.signal }),
                fetch(`/get_bregma_annotation_slice?${params}`, { signal: controller.signal })
            ]);
        }

        if (!resGray.ok || !resAnno.ok) {
            throw new Error(`切片请求失败: gray=${resGray.status}, anno=${resAnno.status}`);
        }

        // 斜切面从响应头读取动态尺寸，正交面用固定尺寸
        let W, H;
        if (isOblique) {
            W = parseInt(resGray.headers.get('X-Slice-Width'));
            H = parseInt(resGray.headers.get('X-Slice-Height'));
            obliqueSliceW = W;
            obliqueSliceH = H;
            obliqueTipX = parseFloat(resGray.headers.get('X-Slice-TipX'));
            obliqueTipY = parseFloat(resGray.headers.get('X-Slice-TipY'));
            // 3D 斜切面空间范围
            obliqueHMin = parseFloat(resGray.headers.get('X-Slice-HMin'));
            obliqueHMax = parseFloat(resGray.headers.get('X-Slice-HMax'));
            obliqueDvMin = parseFloat(resGray.headers.get('X-Slice-DvMin'));
            obliqueDvMax = parseFloat(resGray.headers.get('X-Slice-DvMax'));
            // 水平轴方向（与后端 _oblique_slice_grid 一致）
            const pRad = THREE.MathUtils.degToRad(90 - pitch);
            const yRad = THREE.MathUtils.degToRad(-yaw);
            const dx = Math.sin(yRad);
            const dz = Math.sin(pRad) * Math.cos(yRad);
            const hMag = Math.sqrt(dx * dx + dz * dz);
            if (hMag < 1e-10) { obliqueHdirAp = 0; obliqueHdirMl = 1; }
            else { obliqueHdirAp = dx / hMag; obliqueHdirMl = dz / hMag; }
        } else {
            const geom = getSliceGeometry(ap, ml, dv, bl);
            W = geom.W;
            H = geom.H;
        }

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
            obliqueW: isOblique ? W : undefined,
            obliqueH: isOblique ? H : undefined,
            obliqueTX: isOblique ? obliqueTipX : undefined,
            obliqueTY: isOblique ? obliqueTipY : undefined,
            obliqueHMin: isOblique ? obliqueHMin : undefined,
            obliqueHMax: isOblique ? obliqueHMax : undefined,
            obliqueDvMin: isOblique ? obliqueDvMin : undefined,
            obliqueDvMax: isOblique ? obliqueDvMax : undefined,
            obliqueHdirAp: isOblique ? obliqueHdirAp : undefined,
            obliqueHdirMl: isOblique ? obliqueHdirMl : undefined,
        };
        setLruCache(sliceCache, cacheKey, sliceEntry, SLICE_CACHE_LIMIT);
        useSliceData(cacheKey, sliceEntry);

        // 更新 3D 斜切面
        if (isOblique) {
            updateOblique3dMesh(ap, ml);
            updateOblique3dTexture();
            oblique3dMesh.visible = currentMainView === '3d' && showOblique3D;
        }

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
    const yaw = parseFloat(document.getElementById('sliderYaw').value);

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
    direction.applyAxisAngle(new THREE.Vector3(0, 1, 0), THREE.MathUtils.degToRad(-yaw));  // 负号颠倒方向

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
        if (oblique3dMesh) oblique3dMesh.visible = false;
        ctx2d.clearRect(0, 0, canvas2d.width, canvas2d.height);
        return;
    }

    // 3D 斜切面是 NTE-style 的空间 surface，默认独立于 2D 当前切面选择。
    if (currentMainView === '3d' && currentPlane !== 'oblique') {
        loadOblique3dSliceData(ap, ml, dv, bl, pitch, yaw);
    }

    // ---- Step 7: 根据切面类型请求切片数据 ----
    const sliceReady = await loadSliceData(ap, ml, dv, bl, pitch, yaw);
    if (!sliceReady) return;

    // ---- Step 8: 渲染 2D 切片（灰度底图 + 彩色脑区覆盖 + 十字线）----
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
        case 'oblique':
            return { W: obliqueSliceW, H: obliqueSliceH, crossX: obliqueTipX, crossY: obliqueTipY };
    }
}

function drawSliceForPlane(ap, ml, dv, bl) {
    if (!currentSliceData) return;

    const { W, H, crossX, crossY } = getSliceGeometry(ap, ml, dv, bl);
    if (canvas2d.width !== W) canvas2d.width = W;
    if (canvas2d.height !== H) canvas2d.height = H;
    canvas2d.style.transform = '';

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

        // 同步更新 3D 斜切面纹理（含基底+轮廓，不含标签和十字线）
        if (currentPlane === 'oblique' && showOblique3D && offscreenCtx3d) {
            if (offscreenCanvas3d.width !== W) offscreenCanvas3d.width = W;
            if (offscreenCanvas3d.height !== H) offscreenCanvas3d.height = H;
            offscreenCtx3d.putImageData(imgData, 0, 0);
            oblique3dTexture.needsUpdate = true;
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

    // ---- 斜切面探针轨迹线 ----
    if (currentPlane === 'oblique') {
        const blVal = parseFloat(document.getElementById('sliderBL').value);
        const pitchVal = parseFloat(document.getElementById('sliderPitch').value);
        const yawVal = parseFloat(document.getElementById('sliderYaw').value);
        const pitchRad = THREE.MathUtils.degToRad(90 - pitchVal);
        const yawRad = THREE.MathUtils.degToRad(-yawVal);
        const dx = Math.sin(yawRad);
        const dy = Math.cos(pitchRad) * Math.cos(yawRad);
        const dz = Math.sin(pitchRad) * Math.cos(yawRad);

        // 水平方向像素比例：斜切面分辨率 0.01 mm/px
        const horizPxPerMm = 1 / 0.01;  // 100 px/mm
        // DV 方向像素比例：与后端 dv_axis 步长一致
        const scaleFactor = blVal / STD_BL_DIST;
        const dvScaleMM = Math.abs(CCF_SCALE_MM.y) * scaleFactor;  // mm/px
        const dvPxPerMm = 1 / dvScaleMM;

        // 探针在水平方向的投影分量
        const hMag = Math.sqrt(dx * dx + dz * dz);
        const dxPx = hMag * horizPxPerMm;   // 水平像素 / mm 深度
        const dyPx = dy * dvPxPerMm;         // 垂直像素 / mm 深度

        const maxDepth = 3.0;  // 显示 3mm 轨迹
        const endX = crossX + dxPx * maxDepth;
        const endY = crossY + dyPx * maxDepth;

        ctx2d.strokeStyle = 'rgba(255, 50, 50, 0.85)';
        ctx2d.lineWidth = 2;
        ctx2d.setLineDash([6, 3]);
        ctx2d.beginPath();
        ctx2d.moveTo(crossX, crossY);
        ctx2d.lineTo(endX, endY);
        ctx2d.stroke();
        ctx2d.setLineDash([]);
    }
}

// =============================================================================
// 窗口大小自适应
// =============================================================================

window.addEventListener('resize', () => {
    resizeThreeView();
    if (currentMainView === '2d') draw2DFromCurrentCoords();
});
