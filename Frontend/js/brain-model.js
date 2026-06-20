// =============================================================================
// brain-model.js — 脑模型加载与管理
//
// 功能: GLB 文件加载 (Draco 压缩)、材质设置、精度切换、
//       B-L 个体差异缩放。
//
// 🔧可调: opacity / roughness / metalness / 初始精度
// =============================================================================

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { scene } from './three-scene.js';
import { STD_BL_DIST } from './coords.js';

// ══════════════════════════════════════════════════════════
// GLTF + Draco 加载器
// ══════════════════════════════════════════════════════════

const dracoLoader = new DRACOLoader();
dracoLoader.setDecoderPath('https://unpkg.com/three@0.160.0/examples/jsm/libs/draco/');
const gltfLoader = new GLTFLoader();
gltfLoader.setDRACOLoader(dracoLoader);

// ══════════════════════════════════════════════════════════
// 模型状态
// ══════════════════════════════════════════════════════════

export let brainMesh = null;
export const brainCenter = new THREE.Vector3(0, -3.5, 0);  // 加载后自动更新

// ══════════════════════════════════════════════════════════
// 加载 & 材质
// ══════════════════════════════════════════════════════════

/**
 * 加载指定精度的脑模型 GLB 文件。
 * 切换精度时自动移除旧模型。
 *
 * @param {string} resolution - 精度标签: '10um' ~ '100um'
 * @param {Function} [onLoaded] - 加载完成回调
 */
export function loadBrainModel(resolution, onLoaded) {
    gltfLoader.load(
        `/models/brain_${resolution}.glb`,
        function (gltf) {
            if (brainMesh) scene.remove(brainMesh);

            const material = new THREE.MeshStandardMaterial({
                color: 0x808080,
                roughness: 0.7,
                metalness: 0.05,
                transparent: true,
                opacity: 0.25,        // 🔧可调: 脑模型透明度 (0~1)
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

            // 计算包围盒中心
            const box = new THREE.Box3().setFromObject(brainMesh);
            brainCenter.copy(box.getCenter(new THREE.Vector3()));

            // 初始加载时从 DOM 读取当前 B-L 值进行缩放
            const initialBL = parseFloat(document.getElementById('sliderBL').value) || 4.1;
            applyBrainScale(initialBL);
            scene.add(brainMesh);

            if (onLoaded) onLoaded();
        },
        undefined,
        function (err) {
            console.error(`脑模型加载失败 [${resolution}]:`, err);
        }
    );
}

// ═══════════════════════════════════════════════════════════════════════════
// B-L 缩放
// ═══════════════════════════════════════════════════════════════════════════

/**
 * 按当前 B-L 距离均匀缩放脑模型。
 *
 * 脑模型顶点已在 Python 端烘焙为标准 B-L=4.1mm 下的 Bregma 毫米坐标。
 * 前端仅需对个体差异做围绕原点的均匀缩放，无需重新计算顶点位置。
 *
 * @param {number} bl - 当前 B-L 距离 (mm)，从滑块读取
 */
export function applyBrainScale(bl) {
    if (!brainMesh) return;
    const scaleFactor = bl / STD_BL_DIST;
    brainMesh.scale.set(scaleFactor, scaleFactor, scaleFactor);
}
