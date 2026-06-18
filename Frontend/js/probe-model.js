// =============================================================================
// probe-model.js — 探针 3D 模型
//
// 组件: 蓝色探针杆 + 脑区分段着色容器 + 红色轨迹引导虚线
//
// 🔧可调: shaftLength / shaftRadius / 颜色
// =============================================================================

import * as THREE from 'three';
import { scene } from './three-scene.js';

// ══════════════════════════════════════════════════════════
// 参数
// ══════════════════════════════════════════════════════════

const shaftLength = 2.0;      // 🔧可调: 探针轴长 (mm)
const shaftRadius = 0.03;     // 🔧可调: 探针轴半径 (mm)
export const SHAFT_SEG_RADIUS = 0.035;
const PROBE_RENDER_ORDER = 100;
const LOCAL_SHAFT_DIRECTION = new THREE.Vector3(0, 1, 0);

// ══════════════════════════════════════════════════════════
// 模型构建
// ══════════════════════════════════════════════════════════

export const probeGroup = new THREE.Group();

// 基础蓝色探针杆
export const probeShaftCylinder = new THREE.Mesh(
    new THREE.CylinderGeometry(shaftRadius, shaftRadius, shaftLength, 8),
    new THREE.MeshStandardMaterial({
        color: 0x2266cc,       // 🔧可调: 探针蓝色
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
probeShaftCylinder.position.y = shaftLength / 2;  // 圆柱中心上移，尖在 y=0
probeGroup.add(probeShaftCylinder);

// 脑区分段着色容器 (挂在 probeGroup 下，跟随探针移动旋转)
export const probeAreaGroup = new THREE.Group();
probeGroup.add(probeAreaGroup);

// 轨迹引导虚线: 红色, 从尖端向前延伸
const guideHalf = 1.0;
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
scene.add(probeGroup);

probeGroup.renderOrder = PROBE_RENDER_ORDER;
probeGroup.traverse(child => {
    child.renderOrder = PROBE_RENDER_ORDER;
});

// ══════════════════════════════════════════════════════════
// 位姿更新
// ══════════════════════════════════════════════════════════

/**
 * 更新探针 3D 模型的位置和姿态。
 *
 * @param {THREE.Vector3} tipPoint - 针尖在 Three.js 世界空间中的位置 (Y-up)
 * @param {THREE.Vector3} direction - 进针方向单位向量
 */
export function updateProbePose(tipPoint, direction) {
    probeGroup.position.copy(tipPoint);

    // The dashed line points along insertion direction (tip -> brain).
    // The blue shaft points opposite it (tip -> probe body).
    const shaftDirection = direction.clone().negate();
    const quaternion = new THREE.Quaternion().setFromUnitVectors(
        LOCAL_SHAFT_DIRECTION,
        shaftDirection
    );
    probeGroup.setRotationFromQuaternion(quaternion);
}
