// =============================================================================
// SAMCS 前端核心引擎 - 3D 轨迹导航 + 2D 冠状面脑区覆盖
// 技术栈：Three.js (3D渲染) + Canvas 2D (切片叠加) + PapaParse (CSV解析)
// 数据来源：同源 FastAPI 服务（使用相对路径，无需关心端口）
// =============================================================================

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';

// =============================================================================
// 全局状态变量
// =============================================================================

let brainDict = {};                    // 脑区字典：索引 → { acronym, name, color_hex_triplet, rgb }
const canvas2d = document.getElementById('sliceCanvas');
const ctx2d = canvas2d.getContext('2d');

let currentSliceData = null;           // 当前 AP 位置的灰度切片数据 (Uint16Array)
let currentAnnotationData = null;      // 当前 AP 位置的标注切片数据 (Uint32Array/Uint16Array/Uint8Array)
let lastVoxelAP = -1;                  // 上一次请求的 AP 坐标，用于减少不必要的网络请求
let brainMesh = null;                  // Three.js 中大脑 3D 模型的引用
const brainCenter = new THREE.Vector3(0, -3.5, 0);  // 包围盒中心，模型加载后自动更新
let lastVoxelML = -1, lastVoxelDV = -1;  // 当前探针在 CCF 中的 ML/DV 体素坐标（替代 DOM 查询）

let showTemplate = true;                 // 是否显示灰度模板底图
let showOverlay = true;                // 是否显示彩色脑区覆盖层
let showGrid = true;                   // 是否显示 3D 坐标轴与栅格
let showOutline = false;               // 是否显示脑区边界轮廓描边
let showLabels = false;                // 是否显示脑区文字标注
let overlayAlpha = 0.750;              // 覆盖层透明度 (0=完全透明, 1=完全不透明)

// =============================================================================
// 坐标系基准常量 - Allen CCF v3 坐标系核心参数
// =============================================================================

// Bregma 点在 CCF 体素空间中的坐标
// CCF 坐标系：X=AP(前后), Y=DV(深度), Z=ML(左右)
// 体素分辨率：10 μm
const BREGMA_CCF = new THREE.Vector3(520, 44, 570.5);

// 标准 C57BL/6J 小鼠 Bregma-Lambda 距离 (mm)
// 用于个体差异缩放：用户实测距离 / 标准距离 = 缩放因子
const STD_BL_DIST = 4.1;

// =============================================================================
// 坐标变换矩阵 - CCF 体素空间 ↔ Bregma 立体定位空间
// =============================================================================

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
        (-0.885 / 100) * scaleFactor,  // Y 轴取反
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

// =============================================================================
// 脑区字典加载 - 从 CSV 解析 Allen CCF 结构树
// =============================================================================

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
                updateKinematics();
            }
        });
    } catch (e) {
        console.error('脑区字典加载失败:', e);
    }
}
autoLoadDictionary();

// =============================================================================
// Three.js 场景初始化 - 3D 视图
// =============================================================================

const threeContainer = document.getElementById('threejs-container');
const scene = new THREE.Scene();
scene.background = new THREE.Color(0xe5e5e5);

// 透视相机：50° 视场角，近裁面 0.1，远裁面 1000
const camera = new THREE.PerspectiveCamera(50, threeContainer.clientWidth / threeContainer.clientHeight, 0.1, 1000);
camera.position.set(-15, 10, 15);

// WebGL 渲染器：开启抗锯齿
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(threeContainer.clientWidth, threeContainer.clientHeight);
threeContainer.appendChild(renderer.domElement);

// OrbitControls：鼠标旋转/缩放/平移控制器
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.copy(brainCenter);
controls.update();

// 光照：环境光 + 相机跟随方向光（旋转时亮度不变）
scene.add(new THREE.AmbientLight(0xffffff, 0.5));
const headLight = new THREE.DirectionalLight(0xffffff, 0.75);
scene.add(headLight);

// ================================================================
// 自定义坐标轴 + 1mm 网格（统一放入 gridGroup 便于显隐切换）
// 坐标系：X=AP(前后), Y=-DV(背腹反向), Z=ML(左右)，单位 mm
// ================================================================
const gridGroup = new THREE.Group();
(function () {
    const AXIS_RANGE = 10;
    const TICK_SPACING = 1.0;
    const TICK_HALF = 0.15;
    const GRID_COLOR = 0xcccccc;

    // 轴颜色：AP=红, DV=蓝, ML=绿
    const COL_AP = 0xc62828, COL_DV = 0x1565c0, COL_ML = 0x2e7d32;

    const axesGroup = new THREE.Group();

    // 主轴 + 刻度（每条轴独立颜色）
    function makeAxis(a, b, color) {
        const g = new THREE.BufferGeometry().setFromPoints([a, b]);
        axesGroup.add(new THREE.Line(g, new THREE.LineBasicMaterial({ color })));
    }
    function makeTicks(verts, color) {
        const arr = new Float32Array(verts);
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(arr, 3));
        axesGroup.add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color })));
    }

    makeAxis(new THREE.Vector3(-AXIS_RANGE, 0, 0), new THREE.Vector3(AXIS_RANGE, 0, 0), COL_AP);
    makeAxis(new THREE.Vector3(0, -AXIS_RANGE, 0), new THREE.Vector3(0, AXIS_RANGE, 0), COL_DV);
    makeAxis(new THREE.Vector3(0, 0, -AXIS_RANGE), new THREE.Vector3(0, 0, AXIS_RANGE), COL_ML);

    const ticksAP = [], ticksDV = [], ticksML = [];
    for (let p = -AXIS_RANGE; p <= AXIS_RANGE + 1e-6; p += TICK_SPACING) {
        if (Math.abs(p) < 1e-6) continue;
        ticksAP.push(p, -TICK_HALF, 0, p, TICK_HALF, 0);        // X 轴刻度沿 Y
        ticksDV.push(-TICK_HALF, p, 0, TICK_HALF, p, 0);        // Y 轴刻度沿 X
        ticksML.push(-TICK_HALF, 0, p, TICK_HALF, 0, p);        // Z 轴刻度沿 X
    }
    makeTicks(ticksAP, COL_AP);
    makeTicks(ticksDV, COL_DV);
    makeTicks(ticksML, COL_ML);

    gridGroup.add(axesGroup);

    // 3D 网格面（冠状 XY + 水平 XZ + 矢状 YZ）
    const gridMat = new THREE.LineBasicMaterial({ color: GRID_COLOR, transparent: true, opacity: 0.5 });
    const GRID_SIZE = AXIS_RANGE * 2;
    const GRID_DIV = GRID_SIZE / TICK_SPACING;

    function makeGrid(flatSize, divs, rotateFunc) {
        const g = new THREE.Group();
        const step = flatSize / divs;
        for (let i = -flatSize/2; i <= flatSize/2 + 1e-6; i += step) {
            const pts = [new THREE.Vector3(i, -flatSize/2, 0), new THREE.Vector3(i, flatSize/2, 0)];
            g.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), gridMat.clone()));
            const pts2 = [new THREE.Vector3(-flatSize/2, i, 0), new THREE.Vector3(flatSize/2, i, 0)];
            g.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts2), gridMat.clone()));
        }
        rotateFunc(g);
        return g;
    }

    gridGroup.add(makeGrid(GRID_SIZE, GRID_DIV, g => {}));                         // XY 冠状面
    gridGroup.add(makeGrid(GRID_SIZE, GRID_DIV, g => { g.rotation.x = -Math.PI/2; })); // XZ 水平面
    gridGroup.add(makeGrid(GRID_SIZE, GRID_DIV, g => { g.rotation.y =  Math.PI/2; })); // YZ 矢状面

    scene.add(gridGroup);
})();

// =============================================================================
// 大脑 3D 模型加载 - OBJ 格式
// =============================================================================

/**
 * 从后端静态文件服务加载大脑 .obj 模型
 * 模型由 make_3d_model.py 使用 Marching Cubes 算法从 annotation 矩阵生成
 */
/**
 * 加载指定精度的脑模型 OBJ 文件
 * 切换精度时先移除旧模型，再加载新模型
 */
function loadBrainModel(resolution) {
    new OBJLoader().load(
        `/models/brain_${resolution}.obj`,
        function (object) {
            if (brainMesh) scene.remove(brainMesh);
            const material = new THREE.MeshStandardMaterial({
                color: 0x808080,
                transparent: true,
                opacity: 0.1,
                depthWrite: true,
                side: THREE.FrontSide
            });
            object.traverse(child => {
                if (child.isMesh) {
                    child.material = material;
                }
            });
            brainMesh = object;
            brainMesh.position.set(0, 0, 0);

            // 计算模型包围盒中心，用于 OrbitControls 注视点
            const box = new THREE.Box3().setFromObject(brainMesh);
            brainCenter.copy(box.getCenter(new THREE.Vector3()));
            controls.target.copy(brainCenter);

            applyBrainScale();
            scene.add(brainMesh);
        },
        undefined,
        function (err) {
            console.error(`脑模型加载失败 [${resolution}]:`, err);
        }
    );
}

// 默认加载 100μm 模型
loadBrainModel('100um');

// 精度按钮组事件
document.getElementById('resoGroup').addEventListener('click', (e) => {
    if (e.target.tagName !== 'BUTTON') return;
    document.querySelectorAll('#resoGroup button').forEach(b => b.classList.remove('active'));
    e.target.classList.add('active');
    loadBrainModel(e.target.dataset.reso);
});

/**
 * 按当前 B-L 距离均匀缩放大脑模型。
 * 模型坐标已在 Python 端烘焙为 Bregma mm（标准 B-L=4.1mm），
 * 前端只需对个体差异做围绕 Bregma 原点的均匀缩放。
 */
function applyBrainScale() {
    if (!brainMesh) return;
    const bl = parseFloat(document.getElementById('sliderBL').value);
    // B-L 调整系数为均匀缩放——各向异性已烘焙在 OBJ 导出坐标中
    // (AP=-1.031/100, DV=-0.885/100, ML=0.952/100 已在 CCF→Bregma 变换中处理)
    const scaleFactor = bl / STD_BL_DIST;
    brainMesh.scale.set(scaleFactor, scaleFactor, scaleFactor);
    document.getElementById('scaleRatio').innerText = (scaleFactor * 100).toFixed(1) + '%';
}

// =============================================================================
// 探针 3D 模型 - 红色圆锥(尖端) + 圆柱(针体)
// =============================================================================

const probeGroup = new THREE.Group();

// 尖端：红色圆锥，高 0.3mm，半径 0.09mm
const tipMesh = new THREE.Mesh(
    new THREE.ConeGeometry(0.09, 0.3, 16),
    new THREE.MeshStandardMaterial({ color: 0xff0000, emissive: 0x550000 })
);
tipMesh.rotation.x = Math.PI;       // 锥尖默认朝上，旋转 180° 使其朝下
tipMesh.position.y = 0.15;          // 将锥尖对齐到探针组件的原点
probeGroup.add(tipMesh);

// 针体：红色金属质感圆柱，长 3mm
const shaftLength = 3;
const shaftMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(0.09, 0.09, shaftLength, 16),
    new THREE.MeshStandardMaterial({ color: 0xff0000, roughness: 0.3, metalness: 0.5 })
);
shaftMesh.position.y = 0.3 + (shaftLength / 2);   // 放在锥尖上方
probeGroup.add(shaftMesh);
scene.add(probeGroup);

// =============================================================================
// 渲染循环
// =============================================================================

function animate() {
    requestAnimationFrame(animate);
    headLight.position.copy(camera.position);
    renderer.render(scene, camera);
}
animate();

// 预设视角按钮
document.getElementById('viewBtns').addEventListener('click', (e) => {
    if (e.target.tagName !== 'BUTTON') return;
    document.querySelectorAll('#viewBtns button').forEach(b => b.classList.remove('active'));
    e.target.classList.add('active');

    const cy = brainCenter.y;
    camera.up.set(0, 1, 0);
    switch (e.target.dataset.view) {
        case 'coronal':     camera.position.set(-15, cy, 0); break;
        case 'sagittal':    camera.position.set(0, cy, 15); break;
        case 'horizontal':  camera.position.set(0, -15, 0); camera.up.set(1, 0, 0); break;
        default:            camera.position.set(-15, 10, 15); break;
    }
    controls.target.copy(brainCenter);
    controls.update();
});

// =============================================================================
// UI 事件绑定 - 滑块同步与运动学更新
// =============================================================================

/**
 * 为所有控制滑块绑定 input 事件
 * 当用户拖动滑块时：①同步更新显示的数字 ②触发运动学重算
 */
['sliderBL', 'sliderAP', 'sliderML', 'sliderDV', 'sliderPitch', 'sliderYaw'].forEach(id => {
    document.getElementById(id).addEventListener('input', (e) => {
        const valId = id.replace('slider', 'val');
        if (document.getElementById(valId)) {
            const digits = (id === 'sliderBL') ? 3 : 2;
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

// 栅格开关
document.getElementById('showGrid').addEventListener('change', (e) => {
    showGrid = e.target.checked;
    gridGroup.visible = showGrid;
});

// 轮廓描边开关
document.getElementById('showOutline').addEventListener('change', (e) => {
    showOutline = e.target.checked;
    draw2DFromCurrentCoords();
});

// 文字标注开关
document.getElementById('showLabels').addEventListener('change', (e) => {
    showLabels = e.target.checked;
    draw2DFromCurrentCoords();
});

// 图层透明度滑块
document.getElementById('sliderAlpha').addEventListener('input', (e) => {
    overlayAlpha = parseFloat(e.target.value);
    document.getElementById('valAlpha').innerText = overlayAlpha.toFixed(3);
    draw2DFromCurrentCoords();
});

/**
 * 根据当前体素坐标重绘 2D 切片
 */
function draw2DFromCurrentCoords() {
    if (lastVoxelML < 0 || lastVoxelDV < 0) return;
    draw2DCanvas(lastVoxelML, lastVoxelDV);
}

// =============================================================================
// 运动学计算 - 核心功能：坐标变换 + 脑区查询 + 2D 渲染
// =============================================================================

/**
 * 主运动学更新函数
 * 每次滑块变化时调用，执行以下步骤：
 *  1. 更新大脑模型的个体差异缩放
 *  2. 计算探针位置和姿态（Bregma 空间）
 *  3. 将探针尖位置反算为 CCF 体素坐标
 *  4. 向后端请求切片数据（仅在 AP 坐标变化时）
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

    // ---- Step 3: 探针尖位置（Bregma 空间：AP=x, ML=z, DV=-y）----
    const tipPoint = new THREE.Vector3(ap, -dv, ml);

    // ---- Step 4: 计算进针方向 ----
    // 默认方向朝 DV 负方向，经 pitch(绕Z) + yaw(绕Y) 旋转
    const direction = new THREE.Vector3(0, -1, 0);
    direction.applyAxisAngle(new THREE.Vector3(0, 0, 1), THREE.MathUtils.degToRad(pitch));
    direction.applyAxisAngle(new THREE.Vector3(0, 1, 0), THREE.MathUtils.degToRad(yaw));

    // ---- Step 5: 更新探针 3D 模型的位置和姿态 ----
    probeGroup.position.copy(tipPoint);
    const quaternion = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, -1, 0), direction);
    probeGroup.setRotationFromQuaternion(quaternion);

    // ---- Step 6: 更新 UI 遥测数据 ----
    document.getElementById('tipCoord').innerText = `[${ap.toFixed(2)}, ${ml.toFixed(2)}, ${dv.toFixed(2)}]`;

    // ---- Step 7: Bregma → CCF 体素坐标反算 ----
    const { bregmaToCcf } = getTransformMatrices(bl);
    const tipVoxel = tipPoint.clone().applyMatrix4(bregmaToCcf);

    const vAP = Math.round(tipVoxel.x);
    const vDV = Math.round(tipVoxel.y);
    const vML = Math.round(tipVoxel.z);

    lastVoxelML = vML; lastVoxelDV = vDV;
    const acronymEl = document.getElementById('regionAcronym');
    const fullNameEl = document.getElementById('regionFullName');

    // 越界检查：CCF 矩阵维度为 1320×800×1140
    if (vAP < 0 || vAP > 1319 || vDV < 0 || vDV > 799 || vML < 0 || vML > 1139) {
        acronymEl.innerText = "❌ 探针位于脑外";
        acronymEl.style.color = "#f44336";
        fullNameEl.innerText = "";
        ctx2d.clearRect(0, 0, canvas2d.width, canvas2d.height);
        return;
    }

    // ---- Step 8: 仅在 AP 坐标变化时请求新的切片数据（减少网络开销）----
    if (vAP !== lastVoxelAP) {
        lastVoxelAP = vAP;
        try {
            // 并发请求灰度切片和标注切片
            const [resGray, resAnno] = await Promise.all([
                fetch(`/get_slice?ap=${vAP}`),
                fetch(`/get_annotation_slice?ap=${vAP}`)
            ]);

            // 灰度数据：1140×800 的 uint16 矩阵
            currentSliceData = new Uint16Array(await resGray.arrayBuffer());

            // 标注数据：根据字节长度自动推断数据类型
            const annoBuffer = await resAnno.arrayBuffer();
            const numPixels = 1140 * 800;
            if (annoBuffer.byteLength === numPixels * 4)
                currentAnnotationData = new Uint32Array(annoBuffer);
            else if (annoBuffer.byteLength === numPixels * 2)
                currentAnnotationData = new Uint16Array(annoBuffer);
            else
                currentAnnotationData = new Uint8Array(annoBuffer);

            document.getElementById('sliceStatus').innerText = "切片数据加载成功";
        } catch (e) {
            console.error("网络请求失败", e);
            document.getElementById('sliceStatus').innerText = "切片请求失败: " + e.message;
        }
    }

    // ---- Step 9: 渲染 2D 冠状面切片（灰度底图 + 彩色脑区覆盖 + 十字线）----
    draw2DCanvas(vML, vDV);

    // ---- Step 10: 查询体素所属脑区 ----
    if (Object.keys(brainDict).length > 0) {
        try {
            const response = await fetch(`/get_voxel?x=${vAP}&y=${vDV}&z=${vML}`);
            const data = await response.json();

            const queryIndex = data.region_id;
            const info = brainDict[queryIndex];

            if (info) {
                acronymEl.innerText = info.acronym;
                acronymEl.style.color = `#${info.color_hex_triplet}`;
                fullNameEl.innerText = info.name || '';
            } else {
                acronymEl.innerText = "背景区域 / 未标注";
                acronymEl.style.color = "#777";
                fullNameEl.innerText = "";
            }
        } catch (err) { /* 静默处理 */ }
    }

    // ---- Step 11: 更新探针路径脑区色带 ----
    updateProbeAreas();
}

// =============================================================================
// 探针路径脑区色带
// =============================================================================

async function updateProbeAreas() {
    const canvas = document.getElementById('probeAreasCanvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');

    const ap  = parseFloat(document.getElementById('sliderAP').value);
    const ml  = parseFloat(document.getElementById('sliderML').value);
    const dv  = parseFloat(document.getElementById('sliderDV').value);
    const pitch = parseFloat(document.getElementById('sliderPitch').value);
    const yaw   = parseFloat(document.getElementById('sliderYaw').value);
    const bl    = parseFloat(document.getElementById('sliderBL').value);

    try {
        const params = new URLSearchParams({ ap, ml, dv, pitch, yaw, bl });
        const rsp = await fetch(`/get_probe_areas?${params}`);
        const data = await rsp.json();
        const segments = data.segments || [];

        const W = canvas.width, H = canvas.height;
        ctx.clearRect(0, 0, W, H);

        const maxDepth = 6.0;
        const scaleL = 22, barL = 24, barW = 10, padT = 4, padB = 4;
        const plotH = H - padT - padB;

        // 深度标尺
        ctx.fillStyle = '#999';
        ctx.font = '8px "Consolas", monospace';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        for (let d = 0; d <= maxDepth; d += 1) {
            const y = padT + (d / maxDepth) * plotH;
            ctx.fillText(d.toFixed(1), scaleL - 2, y);
        }

        // 脑区色带
        for (const seg of segments) {
            const y1 = padT + (seg.depth_start / maxDepth) * plotH;
            const y2 = padT + (seg.depth_end   / maxDepth) * plotH;
            const h = Math.max(y2 - y1, 1);

            const info = brainDict[seg.region_id];
            const hex = info ? info.color_hex_triplet : '888888';
            ctx.fillStyle = `#${hex}`;
            ctx.fillRect(barL, y1, barW, h);
        }

        // 针尖标记（红色横线 + 三角）
        const tipY = padT + (dv / maxDepth) * plotH;
        const tipYC = Math.max(padT, Math.min(padT + plotH, tipY));
        ctx.strokeStyle = '#a1260d';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(barL - 2, tipYC);
        ctx.lineTo(barL + barW + 2, tipYC);
        ctx.stroke();
        // 三角箭头
        ctx.fillStyle = '#a1260d';
        ctx.beginPath();
        ctx.moveTo(barL + barW + 4, tipYC - 4);
        ctx.lineTo(barL + barW + 4, tipYC + 4);
        ctx.lineTo(barL + barW - 1, tipYC);
        ctx.closePath();
        ctx.fill();

    } catch (err) {
        // 后端未就绪，静默
    }
}

// =============================================================================
// 2D Canvas 渲染 - 冠状面切片绘制
// =============================================================================

/**
 * 在 Canvas 上绘制当前冠状面切片
 *
 * 绘制内容（按图层顺序）：
 *  1. 灰度底图（Nissl 模板，亮度×0.15）
 *  2. 彩色脑区填充 + 轮廓描边（四邻域边界，柔和深灰线框）
 *  3. 脑区文字标注（像素统计真实质心 + 碰撞检测 + 面积优先排序）
 *  4. 青色十字线定位（标示当前 ML/DV 坐标）
 *  5. 红色圆点标记（精确探针位置）
 *
 * @param {number} vML - 当前探针的 ML 体素坐标
 * @param {number} vDV - 当前探针的 DV 体素坐标
 */
function draw2DCanvas(vML, vDV) {
    if (!currentSliceData) return;

    const W = 1140, H = 800;
    document.getElementById('sliceStatus').innerText = "";

    const imgData = ctx2d.createImageData(W, H);

    // ---- Pass 1: 渲染模板底图 + 彩色脑区填充 ----
    for (let i = 0; i < currentSliceData.length; i++) {
        let r = 0, g = 0, b = 0;

        // 灰度模板底图
        if (showTemplate) {
            let gray = currentSliceData[i] * 0.15;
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
                        r = r * (1 - overlayAlpha) + info.rgb[0] * overlayAlpha;
                        g = g * (1 - overlayAlpha) + info.rgb[1] * overlayAlpha;
                        b = b * (1 - overlayAlpha) + info.rgb[2] * overlayAlpha;
                    } else {
                        r = info.rgb[0] * overlayAlpha;
                        g = info.rgb[1] * overlayAlpha;
                        b = info.rgb[2] * overlayAlpha;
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

    // ---- Pass 2: 轮廓描边 — 四邻域边界检测 ----
    if (showOutline && currentAnnotationData) {
        const total = currentAnnotationData.length;
        for (let i = 0; i < total; i++) {
            const ri = currentAnnotationData[i];
            if (ri <= 1) continue;

            const col = i % W;
            const left  = col > 0       && currentAnnotationData[i - 1] !== ri;
            const right = col + 1 < W   && currentAnnotationData[i + 1] !== ri;
            const up    = i - W >= 0    && currentAnnotationData[i - W] !== ri;
            const down  = i + W < total && currentAnnotationData[i + W] !== ri;

            if (left || right || up || down) {
                const idx = i * 4;
                imgData.data[idx]     = 45;
                imgData.data[idx + 1] = 45;
                imgData.data[idx + 2] = 45;
            }
        }
    }

    ctx2d.putImageData(imgData, 0, 0);

    // ---- Pass 3: 文字标注 — 像素统计质心 + 碰撞检测 + 面积优先 ----
    if (showLabels && currentAnnotationData) {
        const MIN_AREA = 500;           // 最小像素面积（太小不标注）
        const FONT_SIZE = 10;           // px
        const STROKE_W = 2;             // 描边宽度

        // Step A: 遍历全图，统计每个脑区的真实面积、质心、边界框
        const stats = {};   // ri → { area, sumX, sumY, minX, maxX, minY, maxY }
        const total = currentAnnotationData.length;
        for (let i = 0; i < total; i++) {
            const ri = currentAnnotationData[i];
            if (ri <= 1) continue;

            const x = i % W;
            const y = (i / W) | 0;

            let s = stats[ri];
            if (!s) {
                s = stats[ri] = { area: 0, sumX: 0, sumY: 0,
                                  minX: W, maxX: 0, minY: H, maxY: 0 };
            }
            s.area++;
            s.sumX += x;
            s.sumY += y;
            if (x < s.minX) s.minX = x;
            if (x > s.maxX) s.maxX = x;
            if (y < s.minY) s.minY = y;
            if (y > s.maxY) s.maxY = y;
        }

        // Step B: 过滤 + 按面积降序排序（大脑区优先放置）
        const candidates = [];
        for (const [ri, s] of Object.entries(stats)) {
            if (s.area < MIN_AREA) continue;
            const info = brainDict[ri];
            if (!info || !info.acronym || info.acronym.length === 0) continue;
            const bw = s.maxX - s.minX;
            const bh = s.maxY - s.minY;
            if (bw < 8 || bh < 8) continue;   // bbox 太小，文字放不下
            candidates.push({
                cx: s.sumX / s.area,
                cy: s.sumY / s.area,
                area: s.area,
                acronym: info.acronym,
                bw, bh
            });
        }
        candidates.sort((a, b) => b.area - a.area);

        // Step C: 准备绘制
        ctx2d.font = `bold ${FONT_SIZE}px "Segoe UI", -apple-system, sans-serif`;
        ctx2d.textAlign = 'center';
        ctx2d.textBaseline = 'middle';

        const placed = [];   // 已放置标签的包围盒 [{ x1, y1, x2, y2 }]
        const PAD = 4;       // 包围盒额外边距

        for (const c of candidates) {
            const tw = ctx2d.measureText(c.acronym).width;
            const th = FONT_SIZE;
            const x1 = c.cx - tw / 2 - PAD;
            const y1 = c.cy - th / 2 - PAD;
            const x2 = c.cx + tw / 2 + PAD;
            const y2 = c.cy + th / 2 + PAD;

            // 碰撞检测：与已放置标签的包围盒逐一比对
            let overlap = false;
            for (const p of placed) {
                if (x1 < p.x2 && x2 > p.x1 && y1 < p.y2 && y2 > p.y1) {
                    overlap = true;
                    break;
                }
            }
            if (overlap) continue;

            placed.push({ x1, y1, x2, y2 });

            // 白色描边
            ctx2d.strokeStyle = '#ffffff';
            ctx2d.lineWidth = STROKE_W;
            ctx2d.strokeText(c.acronym, c.cx, c.cy);
            // 深色填充
            ctx2d.fillStyle = '#1e1e1e';
            ctx2d.fillText(c.acronym, c.cx, c.cy);
        }
    }

    // ---- 探针十字线 + 尖点标记 ----
    ctx2d.strokeStyle = 'rgba(0, 255, 255, 0.8)';
    ctx2d.lineWidth = 3;
    ctx2d.beginPath();
    ctx2d.moveTo(vML, 0);
    ctx2d.lineTo(vML, H);
    ctx2d.moveTo(0, vDV);
    ctx2d.lineTo(W, vDV);
    ctx2d.stroke();

    ctx2d.fillStyle = 'red';
    ctx2d.beginPath();
    ctx2d.arc(vML, vDV, 5, 0, Math.PI * 2);
    ctx2d.fill();
}

// =============================================================================
// 窗口大小自适应
// =============================================================================

window.addEventListener('resize', () => {
    camera.aspect = threeContainer.clientWidth / threeContainer.clientHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(threeContainer.clientWidth, threeContainer.clientHeight);
});
