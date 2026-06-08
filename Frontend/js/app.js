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

let showOverlay = true;                // 是否显示彩色脑区覆盖层
let overlayAlpha = 0.35;               // 覆盖层透明度 (0=完全透明, 1=完全不透明)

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
    const statusEl = document.getElementById('dictStatus');
    try {
        const response = await fetch('/models/structure_tree_safe_2017.csv');
        Papa.parse(await response.text(), {
            header: true,          // 首行为列名
            skipEmptyLines: true,
            complete: function(results) {
                results.data.forEach((row, index) => {
                    // 解析十六进制颜色码 → RGB 数组
                    if (row.color_hex_triplet) {
                        row.rgb = [
                            parseInt(row.color_hex_triplet.substring(0, 2), 16) || 0,
                            parseInt(row.color_hex_triplet.substring(2, 4), 16) || 0,
                            parseInt(row.color_hex_triplet.substring(4, 6), 16) || 0
                        ];
                    }
                    // 关键：用 CSV 物理行号 index 作为键，与 annotation 体素值一一对应
                    brainDict[index] = row;
                });
                statusEl.innerText = "解剖字典与坐标系已就绪";
                statusEl.className = "dict-status dict-success";
                document.getElementById('sliceStatus').innerText = "字典就绪，正在请求切片数据...";
                updateKinematics();   // 字典就绪后立即刷新一次运动学
            }
        });
    } catch (e) {
        statusEl.innerText = "字典加载失败，请检查后端";
        statusEl.className = "dict-status dict-error";
    }
}
autoLoadDictionary();

// =============================================================================
// Three.js 场景初始化 - 3D 视图
// =============================================================================

const threeContainer = document.getElementById('threejs-container');
const scene = new THREE.Scene();
scene.background = new THREE.Color(0xffffff);

// 透视相机：50° 视场角，近裁面 0.1，远裁面 1000
const camera = new THREE.PerspectiveCamera(50, threeContainer.clientWidth / threeContainer.clientHeight, 0.1, 1000);
camera.position.set(-15, 10, 15);

// WebGL 渲染器：开启抗锯齿
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(threeContainer.clientWidth, threeContainer.clientHeight);
threeContainer.appendChild(renderer.domElement);

// OrbitControls：鼠标旋转/缩放/平移控制器
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, -4, 0);    // 默认注视点在脑中心偏下
controls.update();

// 光照系统
scene.add(new THREE.AmbientLight(0xffffff, 0.4));                    // 环境光：整体提亮
const dirLight = new THREE.DirectionalLight(0xffffff, 1.0);          // 平行光：模拟主光源
dirLight.position.set(20, 20, 20);
scene.add(dirLight);

// 坐标轴辅助线 (红=X, 绿=Y, 蓝=Z)，长度 10mm
scene.add(new THREE.AxesHelper(10));

// =============================================================================
// 大脑 3D 模型加载 - OBJ 格式
// =============================================================================

/**
 * 从后端静态文件服务加载大脑 .obj 模型
 * 模型由 make_3d_model.py 使用 Marching Cubes 算法从 annotation 矩阵生成
 */
new OBJLoader().load('/models/brain.obj', function (object) {
    // 半透明材质：浅蓝色，透明度 0.15，双面渲染，禁用深度写入
    const material = new THREE.MeshStandardMaterial({
        color: 0x4fc3f7,
        transparent: true,
        opacity: 0.1,
        depthWrite: false,          // 半透明物体禁用深度写入，避免遮挡排序问题
        side: THREE.DoubleSide       // 双面渲染，防止从内部看模型消失
    });
    object.traverse(child => { if (child.isMesh) child.material = material; });
    brainMesh = object;
    applyBrainTransform();           // 加载完成后立即应用 CCF→Bregma 变换
    scene.add(brainMesh);
});

/**
 * 将大脑模型按当前 B-L 距离缩放因子应用 CCF→Bregma 坐标变换
 */
function applyBrainTransform() {
    if (!brainMesh) return;
    const bl = parseFloat(document.getElementById('sliderBL').value);
    const { ccfToBregma } = getTransformMatrices(bl);
    brainMesh.matrixAutoUpdate = false;       // 禁用自动更新，手动设置变换矩阵
    brainMesh.matrix.copy(ccfToBregma);
    document.getElementById('scaleRatio').innerText = ((bl / STD_BL_DIST) * 100).toFixed(1) + '%';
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
    renderer.render(scene, camera);
}
animate();

// =============================================================================
// UI 事件绑定 - 滑块同步与运动学更新
// =============================================================================

/**
 * 为所有控制滑块绑定 input 事件
 * 当用户拖动滑块时：①同步更新显示的数字 ②触发运动学重算
 */
['sliderBL', 'sliderAP', 'sliderML', 'sliderDV', 'sliderPitch', 'sliderYaw'].forEach(id => {
    document.getElementById(id).addEventListener('input', (e) => {
        // 将滑块 id 中的 'slider' 替换为 'val'，找到对应的数值显示 span
        const valId = id.replace('slider', 'val');
        if (document.getElementById(valId)) {
            document.getElementById(valId).innerText = parseFloat(e.target.value).toFixed(2);
        }
        updateKinematics();
    });
});

// 图层覆盖开关
document.getElementById('showOverlay').addEventListener('change', (e) => {
    showOverlay = e.target.checked;
    draw2DFromCurrentCoords();
});

// 图层透明度滑块
document.getElementById('sliderAlpha').addEventListener('input', (e) => {
    overlayAlpha = parseFloat(e.target.value);
    document.getElementById('valAlpha').innerText = overlayAlpha.toFixed(2);
    draw2DFromCurrentCoords();
});

/**
 * 根据当前体素坐标重绘 2D 切片
 */
function draw2DFromCurrentCoords() {
    const text = document.getElementById('voxelCoord').innerText;
    if (text === "-") return;
    const parts = text.split(', ');
    draw2DCanvas(parseInt(parts[2]), parseInt(parts[1]));
}

// =============================================================================
// 轨迹步进控制器 - 弹簧摇杆逻辑
//
// 用法：用户拖动滑块改变探针沿进针方向的位移
// 松开鼠标后滑块自动回弹到中心（0 位置），实现类似操纵杆的手感
// =============================================================================

let lastTrajectoryVal = 0;
const sliderTrajectory = document.getElementById('sliderTrajectory');

sliderTrajectory.addEventListener('input', (e) => {
    const currentVal = parseFloat(e.target.value);
    const diff = currentVal - lastTrajectoryVal;       // 计算增量
    stepProbe(diff);                                    // 沿进针方向步进
    lastTrajectoryVal = currentVal;
});

// 鼠标松开后自动回弹归零
sliderTrajectory.addEventListener('change', (e) => {
    e.target.value = 0;
    lastTrajectoryVal = 0;
});

/**
 * 沿当前进针方向移动探针
 *
 * 进针方向 = (0, -1, 0) 绕 Z 轴旋转 pitch 度，再绕 Y 轴旋转 yaw 度
 * 即：默认朝 DV 负方向（从背侧向腹侧），然后根据角度偏转
 *
 * @param {number} distanceMm - 沿进针方向移动的距离 (mm)，正=进针，负=退针
 */
function stepProbe(distanceMm) {
    const pitch = parseFloat(document.getElementById('sliderPitch').value);
    const yaw = parseFloat(document.getElementById('sliderYaw').value);

    // 计算进针方向向量
    const direction = new THREE.Vector3(0, -1, 0);                         // 默认朝下 (DV-)
    direction.applyAxisAngle(new THREE.Vector3(0, 0, 1), THREE.MathUtils.degToRad(pitch));  // 俯仰旋转
    direction.applyAxisAngle(new THREE.Vector3(0, 1, 0), THREE.MathUtils.degToRad(yaw));    // 方位旋转

    // 读取当前靶点坐标
    let ap = parseFloat(document.getElementById('sliderAP').value);
    let ml = parseFloat(document.getElementById('sliderML').value);
    let dv = parseFloat(document.getElementById('sliderDV').value);

    // 在 Bregma 空间中：AP=x, DV=-y, ML=z
    const currentTip = new THREE.Vector3(ap, -dv, ml);
    currentTip.add(direction.multiplyScalar(distanceMm));

    // 回写滑块值
    document.getElementById('sliderAP').value = currentTip.x.toFixed(2);
    document.getElementById('sliderDV').value = (-currentTip.y).toFixed(2);  // Y 取反还原为 DV
    document.getElementById('sliderML').value = currentTip.z.toFixed(2);

    // 同步文字显示
    document.getElementById('valAP').innerText = currentTip.x.toFixed(2);
    document.getElementById('valDV').innerText = (-currentTip.y).toFixed(2);
    document.getElementById('valML').innerText = currentTip.z.toFixed(2);

    updateKinematics();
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

    // ---- Step 2: 更新大脑 3D 模型的缩放 ----
    applyBrainTransform();

    // ---- Step 3: 探针尖位置（Bregma 空间：AP=x, ML=z, DV=-y）----
    const tipPoint = new THREE.Vector3(ap, -dv, ml);

    // ---- Step 4: 计算进针方向与进针点 ----
    // 默认方向朝 DV 负方向，经 pitch(绕Z) + yaw(绕Y) 旋转
    const direction = new THREE.Vector3(0, -1, 0);
    direction.applyAxisAngle(new THREE.Vector3(0, 0, 1), THREE.MathUtils.degToRad(pitch));
    direction.applyAxisAngle(new THREE.Vector3(0, 1, 0), THREE.MathUtils.degToRad(yaw));
    const entryPoint = tipPoint.clone().add(direction.clone().multiplyScalar(-10));  // 沿反方向回溯 10mm

    // ---- Step 5: 更新探针 3D 模型的位置和姿态 ----
    probeGroup.position.copy(tipPoint);
    const quaternion = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, -1, 0), direction);
    probeGroup.setRotationFromQuaternion(quaternion);

    // ---- Step 6: 更新 UI 遥测数据 ----
    document.getElementById('tipCoord').innerText = `[${ap.toFixed(2)}, ${ml.toFixed(2)}, ${dv.toFixed(2)}]`;
    document.getElementById('entryCoord').innerText = `[${entryPoint.x.toFixed(2)}, ${entryPoint.z.toFixed(2)}, ${(-entryPoint.y).toFixed(2)}]`;

    // ---- Step 7: Bregma → CCF 体素坐标反算 ----
    const { bregmaToCcf } = getTransformMatrices(bl);
    const tipVoxel = tipPoint.clone().applyMatrix4(bregmaToCcf);

    const vAP = Math.round(tipVoxel.x);
    const vDV = Math.round(tipVoxel.y);
    const vML = Math.round(tipVoxel.z);

    document.getElementById('voxelCoord').innerText = `${vAP}, ${vDV}, ${vML}`;
    const nameDisp = document.getElementById('regionName');

    // 越界检查：CCF 矩阵维度为 1320×800×1140
    if (vAP < 0 || vAP > 1319 || vDV < 0 || vDV > 799 || vML < 0 || vML > 1139) {
        nameDisp.innerText = "❌ 探针位于脑外";
        nameDisp.style.color = "#f44336";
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
            document.getElementById('regionId').innerText = queryIndex;

            const info = brainDict[queryIndex];

            if (info) {
                nameDisp.innerText = `${info.acronym} - ${info.name}`;
                nameDisp.style.color = `#${info.color_hex_triplet}`;
            } else {
                nameDisp.innerText = "背景区域 / 未标注";
                nameDisp.style.color = "#777";
            }
        } catch (err) { /* 静默处理 */ }
    }
}

// =============================================================================
// 2D Canvas 渲染 - 冠状面切片绘制
// =============================================================================

/**
 * 在 Canvas 上绘制当前冠状面切片
 *
 * 绘制内容：
 *  1. 灰度底图（Nissl 模板，亮度×0.15）
 *  2. 彩色脑区覆盖层（与灰度混合，透明度可调）
 *  3. 青色十字线定位（标示当前 ML/DV 坐标）
 *  4. 红色圆点标记（精确探针位置）
 *
 * @param {number} vML - 当前探针的 ML 体素坐标
 * @param {number} vDV - 当前探针的 DV 体素坐标
 */
function draw2DCanvas(vML, vDV) {
    if (!currentSliceData) return;

    document.getElementById('sliceStatus').innerText = "";

    const imgData = ctx2d.createImageData(1140, 800);

    for (let i = 0; i < currentSliceData.length; i++) {
        // 灰度值：原始强度 × 0.15（降低亮度以获得更好的对比度）
        let gray = currentSliceData[i] * 0.15;
        if (gray > 255) gray = 255;

        let r = gray, g = gray, b = gray;

        // 彩色脑区覆盖：将灰度值与脑区 RGB 颜色按透明度混合
        if (showOverlay && currentAnnotationData) {
            const regionIndex = currentAnnotationData[i];
            if (regionIndex > 1) {                      // 0 和 1 是背景/无效区域，跳过
                const info = brainDict[regionIndex];    // 用体素值直接作为字典键
                if (info && info.rgb) {
                    // Alpha 混合：output = gray × (1-α) + color × α
                    r = gray * (1 - overlayAlpha) + info.rgb[0] * overlayAlpha;
                    g = gray * (1 - overlayAlpha) + info.rgb[1] * overlayAlpha;
                    b = gray * (1 - overlayAlpha) + info.rgb[2] * overlayAlpha;
                }
            }
        }

        // 写入 ImageData（RGBA 格式）
        const idx = i * 4;
        imgData.data[idx] = r;
        imgData.data[idx + 1] = g;
        imgData.data[idx + 2] = b;
        imgData.data[idx + 3] = 255;    // Alpha = 完全不透明
    }
    ctx2d.putImageData(imgData, 0, 0);

    // 绘制青色十字线（标示当前探针的 ML 和 DV 位置）
    ctx2d.strokeStyle = 'rgba(0, 255, 255, 0.8)';
    ctx2d.lineWidth = 3;
    ctx2d.beginPath();
    ctx2d.moveTo(vML, 0);
    ctx2d.lineTo(vML, 800);            // 竖线：ML 位置
    ctx2d.moveTo(0, vDV);
    ctx2d.lineTo(1140, vDV);           // 横线：DV 位置
    ctx2d.stroke();

    // 绘制红色圆点（精确标记探针尖位置）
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
