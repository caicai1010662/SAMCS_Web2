// =============================================================================
// collision-detect.js — 探针-脑表面碰撞检测
//
// 本模块负责：
//   - 从探针尖端沿进针方向发射射线，检测与脑模型表面的交点
//   - 在交点处显示可视化标记（发光小球）
//   - 暴露 contactPoint 状态供 app.js 渲染坐标
//
// 依赖: three-scene.js (scene), brain-model.js (brainMesh), coords.js (变换矩阵)
// =============================================================================

import * as THREE from 'three';
import { scene } from './three-scene.js';
import { brainMesh } from './brain-model.js';
import { getTransformMatrices } from './coords.js';

// ═══════════════════════════════════════════════════════════════════════════
// 接触点状态（对外暴露）
// ═══════════════════════════════════════════════════════════════════════════

/** 接触点完整状态 */
export const contactPoint = {
    position: new THREE.Vector3(),    // 世界空间交点坐标
    bregma: { ap: 0, dv: 0, ml: 0 }, // Bregma 毫米坐标
    ccf: { vAP: 0, vDV: 0, vML: 0 }, // CCF 体素坐标（四舍五入）
    distanceFromTip: 0,              // 从探针尖端到交点的距离 (mm)
    hasContact: false,               // 是否有有效接触
};

// ═══════════════════════════════════════════════════════════════════════════
// 可视化标记 — 绿色发光小球
// ═══════════════════════════════════════════════════════════════════════════

const markerGeom = new THREE.SphereGeometry(0.04, 16, 16);
const markerMat = new THREE.MeshStandardMaterial({
    color: 0x00ff88,
    roughness: 0.2,
    metalness: 0.1,
    emissive: 0x00ff88,
    emissiveIntensity: 0.8,
    depthTest: false,     // 始终渲染在脑表面之上
    depthWrite: false,
    transparent: true,
    opacity: 0.9,
});
const contactMarker = new THREE.Mesh(markerGeom, markerMat);
contactMarker.renderOrder = 200; // 高于探针 (100)，确保可见
contactMarker.visible = false;
scene.add(contactMarker);

// ═══════════════════════════════════════════════════════════════════════════
// 射线检测器（复用，避免每帧新建）
// ═══════════════════════════════════════════════════════════════════════════

const raycaster = new THREE.Raycaster();
raycaster.far = 10; // 最大检测距离 10mm（远超探针可达范围）

/**
 * 收集脑模型的所有 isMesh 子节点。
 * 每次查询时实时遍历，以便自动适配模型分辨率切换。
 *
 * @returns {THREE.Mesh[]} 当前脑模型的 mesh 子节点数组
 */
function _collectBrainMeshes() {
    const targets = [];
    if (!brainMesh) return targets;
    brainMesh.traverse(child => {
        if (child.isMesh) targets.push(child);
    });
    return targets;
}

// ═══════════════════════════════════════════════════════════════════════════
// 核心检测函数
// ═══════════════════════════════════════════════════════════════════════════

/**
 * 执行探针-脑表面碰撞检测。
 *
 * 从探针尖端沿进针方向发射射线，查找与脑模型表面的第一个交点。
 * 为正确处理探针尖端已进入脑内的情况，临时将脑模型材质设为
 * DoubleSide（射线可击中背面的三角形）。所有子节点共享同一个
 * material 实例，改一处即全局生效。切换在同一同步块内完成，
 * 中间无 await，因此不会产生可见的闪烁。
 *
 * @param {THREE.Vector3} tipPoint - 探针尖端世界坐标 (targetPoint)
 * @param {THREE.Vector3} direction - 进针方向单位向量
 * @param {number} bl - 当前 B-L 距离 (mm)，用于 CCF 坐标反算
 */
export function updateCollisionDetection(tipPoint, direction, bl) {
    // ── 收集当前脑模型的 mesh 子节点 ──
    const targets = _collectBrainMeshes();
    if (targets.length === 0) {
        _setNoContact();
        return;
    }

    // ── 设置射线 ──
    raycaster.set(tipPoint, direction.clone().normalize());

    // ── 临时切换 DoubleSide → 射线可击中背面三角形 ──
    targets.forEach(m => { m.material.side = THREE.DoubleSide; });

    const hits = raycaster.intersectObjects(targets, false);

    // ── 恢复 FrontSide ──
    targets.forEach(m => { m.material.side = THREE.FrontSide; });

    // ── 无交点：探针未接触脑表面 ──
    if (hits.length === 0) {
        _setNoContact();
        return;
    }

    // ── 取第一个交点（距尖端最近）──
    const hit = hits[0];
    contactPoint.position.copy(hit.point);
    contactPoint.distanceFromTip = hit.distance;
    contactPoint.hasContact = true;

    // 世界坐标 → Bregma 毫米坐标（scene X=AP, Y=-DV, Z=ML）
    contactPoint.bregma.ap = hit.point.x;
    contactPoint.bregma.dv = -hit.point.y;
    contactPoint.bregma.ml = hit.point.z;

    // Bregma 毫米 → CCF 体素
    const { bregmaToCcf } = getTransformMatrices(bl);
    const bregmaVec = new THREE.Vector3(
        contactPoint.bregma.ap,
        contactPoint.bregma.dv,
        contactPoint.bregma.ml,
    );
    bregmaVec.applyMatrix4(bregmaToCcf);
    contactPoint.ccf.vAP = Math.round(bregmaVec.x);
    contactPoint.ccf.vDV = Math.round(bregmaVec.y);
    contactPoint.ccf.vML = Math.round(bregmaVec.z);

    // ── 更新可视化标记 ──
    contactMarker.position.copy(hit.point);
    contactMarker.visible = true;
}

/**
 * 设置"无接触"状态并隐藏标记。
 */
function _setNoContact() {
    contactPoint.hasContact = false;
    contactPoint.distanceFromTip = 0;
    contactMarker.visible = false;
}

/**
 * 隐藏接触标记（越界或视图切换时调用）。
 */
export function hideContactMarker() {
    contactMarker.visible = false;
    contactPoint.hasContact = false;
}
