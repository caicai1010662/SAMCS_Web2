import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';

let brainDict = {};
const canvas2d = document.getElementById('sliceCanvas');
const ctx2d = canvas2d.getContext('2d');

let currentSliceData = null; 
let currentAnnotationData = null; 
let lastVoxelAP = -1;
let brainMesh = null;

let showOverlay = true; 
let overlayAlpha = 0.35; 

const BREGMA_CCF = new THREE.Vector3(520, 44, 570.5); 
const STD_BL_DIST = 4.1; 

function getTransformMatrices(bl_distance) {
    const scaleFactor = bl_distance / STD_BL_DIST;
    const matTranslate = new THREE.Matrix4().makeTranslation(-BREGMA_CCF.x, -BREGMA_CCF.y, -BREGMA_CCF.z);
    
    // 移除标定变量，直接硬编码正确的物理缩放比例
    const matScale = new THREE.Matrix4().makeScale(
        (-1.031 / 100) * scaleFactor, 
        (-0.885 / 100) * scaleFactor,  
        (0.952 / 100) * scaleFactor
    );
    
    const matRotate = new THREE.Matrix4().makeRotationZ(THREE.MathUtils.degToRad(5));
    const ccfToBregma = new THREE.Matrix4().multiply(matRotate).multiply(matScale).multiply(matTranslate);
    const bregmaToCcf = new THREE.Matrix4().copy(ccfToBregma).invert();
    
    return { ccfToBregma, bregmaToCcf };
}

async function autoLoadDictionary() {
    const statusEl = document.getElementById('dictStatus');
    try {
        const response = await fetch('http://127.0.0.1:8000/models/structure_tree_safe_2017.csv');
        Papa.parse(await response.text(), {
            header: true,
            skipEmptyLines: true,
            complete: function(results) {
                // 【绝杀修复】：摒弃 row.id，使用 CSV 的物理行号（index）作为主键绑定！
                results.data.forEach((row, index) => { 
                    if(row.color_hex_triplet) {
                        row.rgb = [
                            parseInt(row.color_hex_triplet.substring(0, 2), 16) || 0,
                            parseInt(row.color_hex_triplet.substring(2, 4), 16) || 0,
                            parseInt(row.color_hex_triplet.substring(4, 6), 16) || 0
                        ];
                    }
                    // 因为 Matlab 接口通常将 0 视为背景，且从 1 开始索引
                    // 我们为了容错，把纯数组索引 index 绑定上去
                    brainDict[index] = row; 
                });
                statusEl.innerText = "✅ 解剖字典与坐标系已就绪";
                statusEl.className = "dict-status dict-success";
                updateKinematics(); 
            }
        });
    } catch(e) {
        statusEl.innerText = "❌ 字典加载失败，请检查后端";
        statusEl.className = "dict-status dict-error";
    }
}
autoLoadDictionary();

const threeContainer = document.getElementById('threejs-container');
const scene = new THREE.Scene();
scene.background = new THREE.Color(0xffffff);

const camera = new THREE.PerspectiveCamera(50, threeContainer.clientWidth / threeContainer.clientHeight, 0.1, 1000);
camera.position.set(-15, 10, 15);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(threeContainer.clientWidth, threeContainer.clientHeight);
threeContainer.appendChild(renderer.domElement);

const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, -4, 0); 
controls.update();

scene.add(new THREE.AmbientLight(0xffffff, 0.4));
const dirLight = new THREE.DirectionalLight(0xffffff, 1.0);
dirLight.position.set(20, 20, 20);
scene.add(dirLight);
scene.add(new THREE.AxesHelper(10));

new OBJLoader().load('http://127.0.0.1:8000/models/brain.obj', function (object) {
    const material = new THREE.MeshStandardMaterial({ 
        color: 0x4fc3f7, transparent: true, opacity: 0.15, depthWrite: false, side: THREE.DoubleSide 
    });
    object.traverse(child => { if (child.isMesh) child.material = material; });
    brainMesh = object;
    applyBrainTransform();
    scene.add(brainMesh);
});

function applyBrainTransform() {
    if(!brainMesh) return;
    const bl = parseFloat(document.getElementById('sliderBL').value);
    const { ccfToBregma } = getTransformMatrices(bl);
    brainMesh.matrixAutoUpdate = false;
    brainMesh.matrix.copy(ccfToBregma);
    document.getElementById('scaleRatio').innerText = ((bl/STD_BL_DIST)*100).toFixed(1) + '%';
}

const probeGroup = new THREE.Group();
const tipMesh = new THREE.Mesh(
    new THREE.ConeGeometry(0.09, 0.3, 16),
    new THREE.MeshStandardMaterial({ color: 0xff0000, emissive: 0x550000 })
);
tipMesh.rotation.x = Math.PI; 
tipMesh.position.y = 0.15;    
probeGroup.add(tipMesh);

const shaftLength = 3;
const shaftMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(0.09, 0.09, shaftLength, 16),
    new THREE.MeshStandardMaterial({ color: 0xff0000, roughness: 0.3, metalness: 0.5 }) 
);
shaftMesh.position.y = 0.3 + (shaftLength / 2); 
probeGroup.add(shaftMesh);
scene.add(probeGroup);

function animate() {
    requestAnimationFrame(animate);
    renderer.render(scene, camera);
}
animate();

// 【优化 3】：修复滑块 UI 同步 Bug，确保所有数字立刻更新
['sliderBL', 'sliderAP', 'sliderML', 'sliderDV', 'sliderPitch', 'sliderYaw'].forEach(id => {
    document.getElementById(id).addEventListener('input', (e) => {
        // 同步修改显示的数字
        const valId = id.replace('slider', 'val');
        if(document.getElementById(valId)) {
            document.getElementById(valId).innerText = parseFloat(e.target.value).toFixed(2);
        }
        updateKinematics();
    });
});

document.getElementById('showOverlay').addEventListener('change', (e) => {
    showOverlay = e.target.checked;
    draw2DFromCurrentCoords();
});

document.getElementById('sliderAlpha').addEventListener('input', (e) => {
    overlayAlpha = parseFloat(e.target.value);
    document.getElementById('valAlpha').innerText = overlayAlpha.toFixed(2);
    draw2DFromCurrentCoords();
});

function draw2DFromCurrentCoords() {
    const text = document.getElementById('voxelCoord').innerText;
    if(text === "-") return;
    const parts = text.split(', ');
    draw2DCanvas(parseInt(parts[2]), parseInt(parts[1]));
}

// 【优化 4】：新增弹簧摇杆逻辑
let lastTrajectoryVal = 0;
const sliderTrajectory = document.getElementById('sliderTrajectory');

sliderTrajectory.addEventListener('input', (e) => {
    const currentVal = parseFloat(e.target.value);
    const diff = currentVal - lastTrajectoryVal; 
    stepProbe(diff);
    lastTrajectoryVal = currentVal;
});

// 鼠标松开后自动回弹归零
sliderTrajectory.addEventListener('change', (e) => {
    e.target.value = 0;
    lastTrajectoryVal = 0;
});

function stepProbe(distanceMm) {
    const pitch = parseFloat(document.getElementById('sliderPitch').value);
    const yaw = parseFloat(document.getElementById('sliderYaw').value);

    const direction = new THREE.Vector3(0, -1, 0); 
    direction.applyAxisAngle(new THREE.Vector3(0, 0, 1), THREE.MathUtils.degToRad(pitch));
    direction.applyAxisAngle(new THREE.Vector3(0, 1, 0), THREE.MathUtils.degToRad(yaw));

    let ap = parseFloat(document.getElementById('sliderAP').value);
    let ml = parseFloat(document.getElementById('sliderML').value);
    let dv = parseFloat(document.getElementById('sliderDV').value);

    const currentTip = new THREE.Vector3(ap, -dv, ml);
    currentTip.add(direction.multiplyScalar(distanceMm));

    // 更新滑块
    document.getElementById('sliderAP').value = currentTip.x.toFixed(2);
    document.getElementById('sliderDV').value = (-currentTip.y).toFixed(2); 
    document.getElementById('sliderML').value = currentTip.z.toFixed(2);

    // 强行同步文字
    document.getElementById('valAP').innerText = currentTip.x.toFixed(2);
    document.getElementById('valDV').innerText = (-currentTip.y).toFixed(2);
    document.getElementById('valML').innerText = currentTip.z.toFixed(2);

    updateKinematics();
}

async function updateKinematics() {
    const bl = parseFloat(document.getElementById('sliderBL').value);
    const ap = parseFloat(document.getElementById('sliderAP').value);
    const ml = parseFloat(document.getElementById('sliderML').value);
    const dv = parseFloat(document.getElementById('sliderDV').value);
    const pitch = parseFloat(document.getElementById('sliderPitch').value);
    const yaw = parseFloat(document.getElementById('sliderYaw').value);
    
    applyBrainTransform();

    const tipPoint = new THREE.Vector3(ap, -dv, ml); 
    
    const direction = new THREE.Vector3(0, -1, 0); 
    direction.applyAxisAngle(new THREE.Vector3(0, 0, 1), THREE.MathUtils.degToRad(pitch));
    direction.applyAxisAngle(new THREE.Vector3(0, 1, 0), THREE.MathUtils.degToRad(yaw));
    const entryPoint = tipPoint.clone().add(direction.clone().multiplyScalar(-10)); 

    probeGroup.position.copy(tipPoint);
    const quaternion = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, -1, 0), direction);
    probeGroup.setRotationFromQuaternion(quaternion);

    document.getElementById('tipCoord').innerText = `[${ap.toFixed(2)}, ${ml.toFixed(2)}, ${dv.toFixed(2)}]`;
    document.getElementById('entryCoord').innerText = `[${entryPoint.x.toFixed(2)}, ${entryPoint.z.toFixed(2)}, ${(-entryPoint.y).toFixed(2)}]`;

    const { bregmaToCcf } = getTransformMatrices(bl);
    const tipVoxel = tipPoint.clone().applyMatrix4(bregmaToCcf);
    
    const vAP = Math.round(tipVoxel.x);
    const vDV = Math.round(tipVoxel.y);
    const vML = Math.round(tipVoxel.z);

    document.getElementById('voxelCoord').innerText = `${vAP}, ${vDV}, ${vML}`;
    const nameDisp = document.getElementById('regionName');

    if(vAP < 0 || vAP > 1319 || vDV < 0 || vDV > 799 || vML < 0 || vML > 1139) {
        nameDisp.innerText = "❌ 探针位于脑外";
        nameDisp.style.color = "#f44336";
        ctx2d.clearRect(0, 0, canvas2d.width, canvas2d.height);
        return;
    }

    if (vAP !== lastVoxelAP) {
        lastVoxelAP = vAP;
        try {
            const [resGray, resAnno] = await Promise.all([
                fetch(`http://127.0.0.1:8000/get_slice?ap=${vAP}`),
                fetch(`http://127.0.0.1:8000/get_annotation_slice?ap=${vAP}`)
            ]);
            
            currentSliceData = new Uint16Array(await resGray.arrayBuffer()); 
            
            const annoBuffer = await resAnno.arrayBuffer();
            const numPixels = 1140 * 800;
            if (annoBuffer.byteLength === numPixels * 4) currentAnnotationData = new Uint32Array(annoBuffer);
            else if (annoBuffer.byteLength === numPixels * 2) currentAnnotationData = new Uint16Array(annoBuffer);
            else currentAnnotationData = new Uint8Array(annoBuffer);

        } catch(e) { console.error("网络请求失败", e); }
    }
    
    draw2DCanvas(vML, vDV);

    if(Object.keys(brainDict).length > 0) {
        try {
            const response = await fetch(`http://127.0.0.1:8000/get_voxel?x=${vAP}&y=${vDV}&z=${vML}`);
            const data = await response.json();
            
            // 注意：由于后端还是返回 region_id，而它实际上是索引，我们用它去查字典
            const queryIndex = data.region_id; 
            document.getElementById('regionId').innerText = queryIndex;
            const info = brainDict[queryIndex - 1]; // 因为字典是从 0 开始索引的，而 region_id 从 1 开始
            
            if (info) {
                nameDisp.innerText = `${info.acronym} - ${info.name}`;
                nameDisp.style.color = `#${info.color_hex_triplet}`;
            } else {
                nameDisp.innerText = "背景区域 / 未标注";
                nameDisp.style.color = "#777";
            }
        } catch (err) {}
    }
}

function draw2DCanvas(vML, vDV) {
    if (!currentSliceData) return;
    const imgData = ctx2d.createImageData(1140, 800);
    
    for(let i = 0; i < currentSliceData.length; i++) {
        let gray = currentSliceData[i] * 0.15; 
        if(gray > 255) gray = 255;
        
        let r = gray, g = gray, b = gray;

        if (showOverlay && currentAnnotationData) {
            const regionIndex = currentAnnotationData[i];
            if (regionIndex > 1) { 
                const info = brainDict[regionIndex]; // 关键修复：用索引查字典！
                if (info && info.rgb) {
                    r = gray * (1 - overlayAlpha) + info.rgb[0] * overlayAlpha;
                    g = gray * (1 - overlayAlpha) + info.rgb[1] * overlayAlpha;
                    b = gray * (1 - overlayAlpha) + info.rgb[2] * overlayAlpha;
                }
            }
        }

        const idx = i * 4;
        imgData.data[idx] = r; 
        imgData.data[idx+1] = g; 
        imgData.data[idx+2] = b; 
        imgData.data[idx+3] = 255;    
    }
    ctx2d.putImageData(imgData, 0, 0);

    ctx2d.strokeStyle = 'rgba(0, 255, 255, 0.8)'; 
    ctx2d.lineWidth = 3;
    ctx2d.beginPath();
    ctx2d.moveTo(vML, 0); ctx2d.lineTo(vML, 800);
    ctx2d.moveTo(0, vDV); ctx2d.lineTo(1140, vDV);
    ctx2d.stroke();
    
    ctx2d.fillStyle = 'red';
    ctx2d.beginPath();
    ctx2d.arc(vML, vDV, 5, 0, Math.PI * 2);
    ctx2d.fill();
}

window.addEventListener('resize', () => {
    camera.aspect = threeContainer.clientWidth / threeContainer.clientHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(threeContainer.clientWidth, threeContainer.clientHeight);
});