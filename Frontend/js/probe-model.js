// =============================================================================
// probe-model.js — 探针 3D 模型
//
// 本模块在 Three.js 场景中构建虚拟电极的 3D 可视化组件：
//   - 蓝色探针杆 (probeShaftCylinder) — 圆柱体，长度 2.0 mm
//   - 脑区分段着色容器 (probeAreaGroup) — 挂在 probeGroup 下的空 Group
//   - 红色轨迹引导虚线 (guideLine) — 针尖→脑内进针方向，条带采样区域
//
// 所有组件挂在 probeGroup 下，通过 updateProbePose() 统一移动和旋转。
//
// 🔧可调: shaftLength / shaftRadius / 颜色 / 引导线长度
//
// 依赖: three-scene.js (scene)
// =============================================================================

import * as THREE from 'three';
import { scene } from './three-scene.js';
import { PROBE_SHAFT_LENGTH_MM, PROBE_GUIDE_LENGTH_MM } from './coords.js';

// ═══════════════════════════════════════════════════════════════════════════
// 参数
// ═══════════════════════════════════════════════════════════════════════════

const shaftLength = PROBE_SHAFT_LENGTH_MM;      // 🔧可调: 探针轴长 (mm)
const shaftRadius = 0.03;     // 🔧可调: 探针轴半径 (mm)

/** 分段着色环的半径（略大于探针杆，避免 z-fighting） */
export const SHAFT_SEG_RADIUS = 0.035;

/** 探针组件的渲染顺序（高于脑模型，确保可见） */
export const PROBE_RENDER_ORDER = 100;

/** 探针杆的本地坐标系方向：+Y = 针尖 → 针尾 */
const LOCAL_SHAFT_DIRECTION = new THREE.Vector3(0, 1, 0);

// ═══════════════════════════════════════════════════════════════════════════
// 模型构建
// ═══════════════════════════════════════════════════════════════════════════

/** 探针总成 — 包含杆、分段容器、引导线 */
export const probeGroup = new THREE.Group();

// ── 蓝色探针杆 ──
export const probeShaftCylinder = new THREE.Mesh(
    new THREE.CylinderGeometry(shaftRadius, shaftRadius, shaftLength, 8),
    new THREE.MeshStandardMaterial({
        color: 0x0052FF,       // 探针蓝色
        roughness: 0.3,
        metalness: 0.5,
        emissive: 0x001133,
        emissiveIntensity: 0.3,
        transparent: true,
        opacity: 1.0,
        depthTest: false,      // 始终渲染在脑模型之上
        depthWrite: false,
    }),
);
probeShaftCylinder.position.y = shaftLength / 2;  // 圆柱中心上移，尖端在 y=0
probeGroup.add(probeShaftCylinder);

// ── 脑区分段着色容器（挂在 probeGroup 下，跟随探针移动旋转）──
export const probeAreaGroup = new THREE.Group();
probeGroup.add(probeAreaGroup);

// ── 轨迹引导虚线：红色，从针尖沿进针方向向前 ──
const guideHalf = PROBE_GUIDE_LENGTH_MM;   // 🔧可调: 引导线长度 (mm)，红虚线从针尖向前
const guideGeom = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(0, -guideHalf, 0),
    new THREE.Vector3(0, 0, 0),
]);
const guideMat = new THREE.LineDashedMaterial({
    color: 0xff3333,       // 🔧可调: 引导线红色
    dashSize: 0.05,
    gapSize: 0.05,
    transparent: true,
    opacity: 1.0,
    depthTest: false,
    depthWrite: false,
});
const guideLine = new THREE.Line(guideGeom, guideMat);
guideLine.computeLineDistances();
probeGroup.add(guideLine);

// 将探针总成添加到场景
scene.add(probeGroup);

// 统一设置渲染顺序
probeGroup.renderOrder = PROBE_RENDER_ORDER;
probeGroup.traverse(child => {
    child.renderOrder = PROBE_RENDER_ORDER;
});

// ═══════════════════════════════════════════════════════════════════════════
// 位姿更新
// ═══════════════════════════════════════════════════════════════════════════

/**
 * 更新探针 3D 模型的空间位姿。
 *
 * 针尖定位到 tipPoint，蓝色杆沿 direction 的反方向延伸
 * （即杆体在针尖后方，引导线在针尖前方沿进针方向）。
 *
 * @param {THREE.Vector3} tipPoint - 针尖在 Three.js 世界空间中的位置 (Y-up)
 * @param {THREE.Vector3} direction - 进针方向单位向量（针尖 → 脑内）
 */
export function updateProbePose(tipPoint, direction) {
    probeGroup.position.copy(tipPoint);

    // 蓝色杆沿进针反方向（针尖 → 针尾）
    const shaftDirection = direction.clone().negate();
    const quaternion = new THREE.Quaternion().setFromUnitVectors(
        LOCAL_SHAFT_DIRECTION,
        shaftDirection,
    );
    probeGroup.setRotationFromQuaternion(quaternion);
}
