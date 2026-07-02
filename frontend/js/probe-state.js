// =============================================================================
// probe-state.js  -  探针状态读取与派生计算（纯函数模块）
//
// 本模块从 app.js 的 updateKinematics 中提取出纯计算逻辑：
//   - 计算进针方向单位向量
//   - 计算 EntryPoint / TargetPoint 的 Bregma 毫米坐标
//   - 将 TargetPoint 反算为 CCF 体素坐标
//
// 所有函数均为纯计算，不修改 DOM、不触发网络请求、不更新 3D 模型。
// 数学公式与 app.js 中的原始实现逐字一致，不得修改。
//
// 依赖: three (Three.js), coords.js (getTransformMatrices)
// =============================================================================

import * as THREE from 'three';
import { getTransformMatrices } from './coords.js';

// 1. 进针方向计算

/**
 * 根据 pitch（俯仰角）和 rotation（旋转角）计算探针进针方向单位向量。
 *
 * 公式（与 probe-model.js 的 updateProbePose + 后端 probe_sampling.py 一致）：
 *   - 初始方向 = (0, -1, 0)，即垂直向下（Three.js Y 轴向上，-Y = 腹侧）
 *   - 绕 Z 轴旋转 (90 - pitch)  -> 调整俯仰
 *   - 绕 Y 轴旋转 -rotation     -> 调整水平面上的旋转
 *
 *   pitch = 90° -> direction = (0, -1, 0)  垂直向下
 *   pitch = 0°, rotation = 0° -> (1, 0, 0)     水平指向前方 (AP+)
 *
 * @param {number} pitch - 进针俯仰角 (度), 90=垂直向下, 0=水平
 * @param {number} rotation - 进针旋转角 (度), 0=水平分量指向 AP
 * @returns {THREE.Vector3} 进针方向单位向量
 */
export function computeProbeDirection(pitch, rotation) {
    const direction = new THREE.Vector3(0, -1, 0);
    const actualPitch = 90 - pitch;
    direction.applyAxisAngle(
        new THREE.Vector3(0, 0, 1), THREE.MathUtils.degToRad(actualPitch),
    );
    direction.applyAxisAngle(
        new THREE.Vector3(0, 1, 0), THREE.MathUtils.degToRad(-rotation),
    );
    return direction;
}

// 2. TargetPoint 计算

/**
 * 从 EntryPoint 和进针方向计算 TargetPoint 的 Bregma 坐标。
 *
 * 公式：
 *   EntryPoint = (ap, -dv, ml)           <- Three.js 世界坐标 (Y=-DV)
 *   TargetPoint = EntryPoint + direction × depth
 *   Bregma 坐标：tpAP = targetPoint.x, tpDV = -targetPoint.y, tpML = targetPoint.z
 *
 * @param {number} ap - EntryPoint Bregma AP 坐标 (mm)
 * @param {number} dv - EntryPoint Bregma DV 坐标 (mm)
 * @param {number} ml - EntryPoint Bregma ML 坐标 (mm)
 * @param {THREE.Vector3} direction - 进针方向单位向量
 * @param {number} depth - 进针深度 (mm)
 * @returns {{ entryPoint: THREE.Vector3, targetPoint: THREE.Vector3, tpAP: number, tpDV: number, tpML: number }}
 */
export function computeTargetPoint(ap, dv, ml, direction, depth) {
    const entryPoint = new THREE.Vector3(ap, -dv, ml);
    const targetPoint = entryPoint.clone().addScaledVector(direction, depth);
    return {
        entryPoint,
        targetPoint,
        tpAP: targetPoint.x,
        tpDV: -targetPoint.y,   // Three.js Y -> Bregma DV（翻转符号）
        tpML: targetPoint.z,
    };
}

// 3. Bregma -> CCF 体素反算

/**
 * 将 TargetPoint 的 Bregma 毫米坐标反算为 CCF 体素索引。
 *
 * 通过 coords.js 的 getTransformMatrices(bregmaLambdaDistance) 获取 bregmaToCcf 矩阵，
 * 将 Bregma 点变换到 CCF 空间后四舍五入为整数体素坐标。
 *
 * @param {number} tpAP - TargetPoint Bregma AP 坐标 (mm)
 * @param {number} tpDV - TargetPoint Bregma DV 坐标 (mm)
 * @param {number} tpML - TargetPoint Bregma ML 坐标 (mm)
 * @param {number} bregmaLambdaDistance - Bregma-Lambda distance (mm)
 * @returns {{ vAP: number, vDV: number, vML: number, tipBregma: THREE.Vector3 }}
 *          CCF 体素坐标（四舍五入后的整数）
 */
export function computeTargetVoxel(tpAP, tpDV, tpML, bregmaLambdaDistance) {
    const { bregmaToCcf } = getTransformMatrices(bregmaLambdaDistance);
    const tipBregma = new THREE.Vector3(tpAP, tpDV, tpML);
    const tipVoxel = tipBregma.clone().applyMatrix4(bregmaToCcf);
    return {
        vAP: Math.round(tipVoxel.x),
        vDV: Math.round(tipVoxel.y),
        vML: Math.round(tipVoxel.z),
        tipBregma,  // 保留原始向量引用，供调用方复用
    };
}

// 4. 一体化计算（便捷封装）

/**
 * 一站式计算：从滑块值到完整探针派生状态。
 *
 * 将输入状态 -> computeProbeDirection -> computeTargetPoint ->
 * computeTargetVoxel 串联为单次调用，是 updateKinematics 前半段的纯计算等价物。
 *
 * @param {{ bregmaLambdaDistance, ap, ml, dv, pitch, rotation, depth }} sliders - readProbeInputState() 的返回值
 * @returns {{
 *   bregmaLambdaDistance: number, ap: number, ml: number, dv: number,
 *   pitch: number, rotation: number, depth: number,
 *   direction: THREE.Vector3,
 *   entryPoint: THREE.Vector3,
 *   targetPoint: THREE.Vector3,
 *   tpAP: number, tpDV: number, tpML: number,
 *   vAP: number, vDV: number, vML: number,
 * }}
 */
export function computeProbeState(sliders) {
    const { bregmaLambdaDistance, ap, ml, dv, pitch, rotation, depth } = sliders;
    const direction = computeProbeDirection(pitch, rotation);
    const { entryPoint, targetPoint, tpAP, tpDV, tpML } =
        computeTargetPoint(ap, dv, ml, direction, depth);
    const { vAP, vDV, vML } = computeTargetVoxel(tpAP, tpDV, tpML, bregmaLambdaDistance);
    return {
        bregmaLambdaDistance, ap, ml, dv, pitch, rotation, depth,
        direction,
        entryPoint,
        targetPoint,
        tpAP, tpDV, tpML,
        vAP, vDV, vML,
    };
}
