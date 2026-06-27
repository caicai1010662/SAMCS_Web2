// =============================================================================
// coords.js — Bregma ↔ CCF 坐标变换核心
//
// 变换链 (与后端 core/coord.py 完全一致):
//   CCF体素 → 平移(-Bregma原点) → 各向异性缩放 → Z轴旋转(+5°) → Bregma mm
//
// 关键参数:
//   BREGMA_CCF  = (520, 44, 570.5)   (10μm分辨率)
//   CCF_SCALE_MM = (-1.031/100, 0.885/100, 0.952/100)
//   STD_BL_DIST  = 4.1               (C57BL/6J 标准 B-L 距离)
// =============================================================================

import * as THREE from 'three';

// ══════════════════════════════════════════════════════════
// 基准常量
// ══════════════════════════════════════════════════════════

// Bregma 点在 CCF 体素空间中的坐标 (10μm 分辨率)
export const BREGMA_CCF = new THREE.Vector3(520, 44, 570.5);

// 各向异性缩放系数 (体素 → mm)，DV 正值=腹侧
export const CCF_SCALE_MM = new THREE.Vector3(-1.031 / 100, 0.885 / 100, 0.952 / 100);

// 标准 C57BL/6J 小鼠 Bregma-Lambda 距离 (mm)
export const STD_BL_DIST = 4.1;

// Allen CCF v3 体素矩阵尺寸
export const AP_SIZE_FULL = 1320;
export const DV_SIZE_FULL = 800;
export const ML_SIZE_FULL = 1140;

export const PROBE_SHAFT_LENGTH_MM = 3.840;
export const PROBE_GUIDE_LENGTH_MM = 1.160;
export const PROBE_AXIS_START_MM = -PROBE_SHAFT_LENGTH_MM;
export const PROBE_AXIS_END_MM = PROBE_GUIDE_LENGTH_MM;

// ══════════════════════════════════════════════════════════
// 坐标变换矩阵
// ══════════════════════════════════════════════════════════

/**
 * 构建两个 4×4 变换矩阵，实现 CCF 体素 ↔ Bregma 立体定位坐标的双向转换。
 *
 * 变换链路:
 *   CCF体素 → 平移(-Bregma原点) → 各向异性缩放(μm→mm, xy翻转) → Z轴微旋转(5°) → Bregma空间
 *
 * @param {number} bl_distance - 用户实测 Bregma-Lambda 距离 (mm)
 * @returns {{ ccfToBregma: Matrix4, bregmaToCcf: Matrix4 }}
 */
export function getTransformMatrices(bl_distance) {
    const scaleFactor = bl_distance / STD_BL_DIST;

    // Step 1: 平移矩阵 — 将 Bregma 点移到原点
    const matTranslate = new THREE.Matrix4().makeTranslation(
        -BREGMA_CCF.x, -BREGMA_CCF.y, -BREGMA_CCF.z
    );

    // Step 2: 缩放矩阵 — 体素→毫米，修正坐标轴方向
    const matScale = new THREE.Matrix4().makeScale(
        (-1.031 / 100) * scaleFactor,
        (0.885 / 100) * scaleFactor,
        (0.952 / 100) * scaleFactor
    );

    // Step 3: 旋转矩阵 — Z 轴微调 5°（解剖学偏转角）
    const matRotate = new THREE.Matrix4().makeRotationZ(THREE.MathUtils.degToRad(5));

    // 组合: CCF→Bregma = R × S × T
    const ccfToBregma = new THREE.Matrix4()
        .multiply(matRotate)
        .multiply(matScale)
        .multiply(matTranslate);

    // 逆变换: Bregma→CCF
    const bregmaToCcf = new THREE.Matrix4().copy(ccfToBregma).invert();

    return { ccfToBregma, bregmaToCcf };
}

// ══════════════════════════════════════════════════════════
// 切面辅助 & Cache Key 生成
// ══════════════════════════════════════════════════════════

/**
 * 根据当前切面类型返回对应的 Bregma 坐标分量。
 */
export function getBregmaPlaneCoord(ap, ml, dv, currentPlane) {
    return currentPlane === 'coronal' ? ap
        : (currentPlane === 'sagittal' ? ml : dv);
}

export function getSliceKey(ap, ml, dv, bl, currentPlane, pitch = 90, rot = 0) {
    if (currentPlane === 'probe') {
        return [
            'bregma:probe',
            ap.toFixed(3),
            ml.toFixed(3),
            dv.toFixed(3),
            `pitch=${pitch.toFixed(3)}`,
            `rot=${rot.toFixed(3)}`,
            `bl=${bl.toFixed(3)}`,
        ].join(':');
    }
    return `bregma:${currentPlane}:${getBregmaPlaneCoord(ap, ml, dv, currentPlane).toFixed(3)}:bl=${bl.toFixed(3)}`;
}

export function getVoxelKey(vAP, vDV, vML) {
    return `${vAP}:${vDV}:${vML}`;
}

export function getProbeAreasKey(ap, ml, dv, pitch, rot, bl, axisStart, axisEnd) {
    return [
        'probe',
        ap.toFixed(3),
        ml.toFixed(3),
        dv.toFixed(3),
        pitch.toFixed(3),
        rot.toFixed(3),
        `bl=${bl.toFixed(3)}`,
        `start=${axisStart.toFixed(3)}`,
        `end=${axisEnd.toFixed(3)}`,
    ].join(':');
}

// ══════════════════════════════════════════════════════════
// Bregma 体积边界
// ══════════════════════════════════════════════════════════

/**
 * 计算整个 CCF 体积在 Bregma 空间中的包围盒。
 */
export function getBregmaVolumeBounds(bl) {
    const { ccfToBregma } = getTransformMatrices(bl);
    const corners = [
        [0, 0, 0], [AP_SIZE_FULL - 1, 0, 0],
        [0, DV_SIZE_FULL - 1, 0], [AP_SIZE_FULL - 1, DV_SIZE_FULL - 1, 0],
        [0, 0, ML_SIZE_FULL - 1], [AP_SIZE_FULL - 1, 0, ML_SIZE_FULL - 1],
        [0, DV_SIZE_FULL - 1, ML_SIZE_FULL - 1],
        [AP_SIZE_FULL - 1, DV_SIZE_FULL - 1, ML_SIZE_FULL - 1],
    ].map(([x, y, z]) => new THREE.Vector3(x, y, z).applyMatrix4(ccfToBregma));

    return corners.reduce((bounds, p) => ({
        apMin: Math.min(bounds.apMin, p.x),
        apMax: Math.max(bounds.apMax, p.x),
        dvMin: Math.min(bounds.dvMin, p.y),
        dvMax: Math.max(bounds.dvMax, p.y),
        mlMin: Math.min(bounds.mlMin, p.z),
        mlMax: Math.max(bounds.mlMax, p.z),
    }), {
        apMin: Infinity, apMax: -Infinity,
        dvMin: Infinity, dvMax: -Infinity,
        mlMin: Infinity, mlMax: -Infinity,
    });
}

// ══════════════════════════════════════════════════════════
// 切片几何计算
// ══════════════════════════════════════════════════════════

/**
 * 将 Bregma 坐标值映射到切片像素坐标。
 */
export function axisPixel(value, start, end, size) {
    if (Math.abs(end - start) < 1e-12) return 0;
    return (value - start) * (size - 1) / (end - start);
}

export function getProbeSliceAxesForDirection(bl, centerAp, centerMl, xAp, xMl) {
    const horizontalLen = Math.hypot(xAp, xMl);
    if (horizontalLen < 1e-6) {
        xAp = 0;
        xMl = 1;
    } else {
        xAp /= horizontalLen;
        xMl /= horizontalLen;
    }

    const bounds = getBregmaVolumeBounds(bl);
    const corners = [
        [bounds.apMin, bounds.mlMin],
        [bounds.apMin, bounds.mlMax],
        [bounds.apMax, bounds.mlMin],
        [bounds.apMax, bounds.mlMax],
    ];
    const projections = corners.map(([cornerAp, cornerMl]) => (
        (cornerAp - centerAp) * xAp + (cornerMl - centerMl) * xMl
    ));

    return {
        xAp,
        xMl,
        width: Math.ceil(Math.abs(xAp) * (AP_SIZE_FULL - 1) + Math.abs(xMl) * (ML_SIZE_FULL - 1)) + 1,
        xStart: Math.min(...projections),
        xEnd: Math.max(...projections),
        dvStart: bounds.dvMin,
        dvEnd: bounds.dvMax,
    };
}

export function getProbeSliceAxes(bl, pitch, rot, centerAp, centerMl) {
    const pitchRad = THREE.MathUtils.degToRad(pitch);
    const rotRad = THREE.MathUtils.degToRad(rot);
    return getProbeSliceAxesForDirection(
        bl,
        centerAp,
        centerMl,
        Math.cos(pitchRad) * Math.cos(rotRad),
        Math.cos(pitchRad) * Math.sin(rotRad),
    );
}

export function projectProbeSlicePoint(point, center, bl, pitch, rot) {
    const axes = getProbeSliceAxes(bl, pitch, rot, center.ap, center.ml);
    const projectedX = (point.ap - center.ap) * axes.xAp + (point.ml - center.ml) * axes.xMl;
    return {
        x: axisPixel(projectedX, axes.xStart, axes.xEnd, axes.width),
        y: axisPixel(point.dv, axes.dvStart, axes.dvEnd, DV_SIZE_FULL),
    };
}

/**
 * 计算切片的几何参数: 宽度、高度、十字线位置。
 */
export function getSliceGeometry(ap, ml, dv, bl, currentPlane, pitch = 90, rot = 0) {
    const bounds = getBregmaVolumeBounds(bl);
    const apStart = bounds.apMax, apEnd = bounds.apMin;
    const dvStart = bounds.dvMin, dvEnd = bounds.dvMax;
    const mlStart = bounds.mlMin, mlEnd = bounds.mlMax;

    const apPixel = axisPixel(ap, apStart, apEnd, AP_SIZE_FULL);
    const dvPixel = axisPixel(dv, dvStart, dvEnd, DV_SIZE_FULL);
    const mlPixel = axisPixel(ml, mlStart, mlEnd, ML_SIZE_FULL);

    switch (currentPlane) {
        case 'coronal':
        default:
            return { W: ML_SIZE_FULL, H: DV_SIZE_FULL, crossX: mlPixel, crossY: dvPixel };
        case 'sagittal':
            return { W: AP_SIZE_FULL, H: DV_SIZE_FULL, crossX: apPixel, crossY: dvPixel };
        case 'horizontal':
            return { W: ML_SIZE_FULL, H: AP_SIZE_FULL, crossX: mlPixel, crossY: apPixel };
        case 'probe': {
            const center = { ap, ml, dv };
            const axes = getProbeSliceAxes(bl, pitch, rot, ap, ml);
            const targetPixel = projectProbeSlicePoint(center, center, bl, pitch, rot);
            return { W: axes.width, H: DV_SIZE_FULL, crossX: targetPixel.x, crossY: targetPixel.y };
        }
    }
}
