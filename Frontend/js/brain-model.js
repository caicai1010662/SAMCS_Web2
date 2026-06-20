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
export let brainRaycastProxy = null;  // 低精度代理模型，专用于射线检测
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
// ═══════════════════════════════════════════════════════════════════════════
// 射线检测代理模型 — 100μm 低精度，加载一次全局复用
// ═══════════════════════════════════════════════════════════════════════════

/**
 * 加载 100μm 低精度脑模型作为射线检测代理。
 *
 * 10μm 主模型有百万级三角面，逐面射线检测代价极高（每帧 >100ms）。
 * 100μm 代理模型仅数千面，射线检测 <1ms，视觉精度无差异。
 * 代理始终不可见，只暴露 isMesh 子节点供 collision-detect.js 使用。
 *
 * @param {number} bl - 初始 B-L 距离，用于同步缩放
 */
export function loadRaycastProxy(bl) {
    gltfLoader.load(
        '/models/brain_100um.glb',
        function (gltf) {
            if (brainRaycastProxy) {
                // 移除旧代理
                brainRaycastProxy.traverse(child => {
                    if (child.isMesh) {
                        child.geometry.dispose();
                        child.material.dispose();
                    }
                });
                scene.remove(brainRaycastProxy);
            }

            // 代理材质：DoubleSide 确保探针进入脑内后射线仍能命中
            const proxyMat = new THREE.MeshBasicMaterial({
                side: THREE.DoubleSide,
                visible: false,  // 不渲染，仅用于射线检测
            });

            gltf.scene.traverse(child => {
                if (child.isMesh) {
                    child.material = proxyMat;
                }
            });

            brainRaycastProxy = gltf.scene;
            brainRaycastProxy.position.set(0, 0, 0);
            brainRaycastProxy.renderOrder = 0;

            // 同步 B-L 缩放
            const scaleFactor = bl / STD_BL_DIST;
            brainRaycastProxy.scale.set(scaleFactor, scaleFactor, scaleFactor);

            scene.add(brainRaycastProxy);
            console.log('射线检测代理模型已就绪 (100μm)');
        },
        undefined,
        function (err) {
            console.warn('射线检测代理模型加载失败，回退到主模型:', err);
            brainRaycastProxy = null;
        }
    );
}

// ═══════════════════════════════════════════════════════════════════════════
// B-L 缩放
// ═══════════════════════════════════════════════════════════════════════════

/**
 * 按当前 B-L 距离均匀缩放脑模型（含射线检测代理）。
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
    // 射线检测代理同步缩放
    if (brainRaycastProxy) {
        brainRaycastProxy.scale.set(scaleFactor, scaleFactor, scaleFactor);
    }
}
