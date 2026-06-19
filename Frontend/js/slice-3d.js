// =============================================================================
// slice-3d.js — 3D 正交切片平面
//
// 复用 2D Canvas 已算好的基底图，通过离屏 Canvas → Texture
// 映射到 Three.js 平面网格，零额外 API 请求。
//
// 🔧可调: 平面透明度 opacity
// =============================================================================

import * as THREE from 'three';
import { scene } from './three-scene.js';
import {
    getBregmaVolumeBounds, getProbeSliceAxes, getProbeSliceAxesForDirection,
    AP_SIZE_FULL, DV_SIZE_FULL, ML_SIZE_FULL,
} from './coords.js';

// ══════════════════════════════════════════════════════════
// 离屏 Canvas & 纹理
// ══════════════════════════════════════════════════════════

let offscreen3d = document.createElement('canvas');
offscreen3d.width = 1320;
offscreen3d.height = 1320;
let offscreen3dCtx = offscreen3d.getContext('2d', { willReadFrequently: true });

let slice3dTexture = new THREE.CanvasTexture(offscreen3d);
slice3dTexture.flipY = false;
slice3dTexture.minFilter = THREE.LinearFilter;
slice3dTexture.magFilter = THREE.LinearFilter;

// ══════════════════════════════════════════════════════════
// 3D 平面网格
// ══════════════════════════════════════════════════════════

const _sliceMat = new THREE.MeshBasicMaterial({
    map: slice3dTexture,
    transparent: true,
    opacity: 1.0,
    side: THREE.DoubleSide,
    depthWrite: false,
    depthTest: false,
});

export const slice3dMesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), _sliceMat);
slice3dMesh.renderOrder = 20;
slice3dMesh.visible = false;
slice3dMesh.name = 'slice3d';
scene.add(slice3dMesh);

/** 当前 3D 切片平面类型，null=关闭 */
export let slice3dPlane = null;

/** 便捷访问：3D 切片是否激活 */
export function isSlice3dActive() { return slice3dPlane !== null; }

export function setSlice3dPlane(plane) {
    slice3dPlane = plane;
}

// ══════════════════════════════════════════════════════════
// 位置更新
// ══════════════════════════════════════════════════════════

/**
 * 更新 3D 切片平面在 Bregma 空间中的位置。
 * 根据当前切面类型计算四个角的坐标。
 */
export function updateSlice3dMesh(ap, ml, dv, bl, currentPlane, options = {}) {
    const bounds = getBregmaVolumeBounds(bl);
    const apStart = bounds.apMax, apEnd = bounds.apMin;
    const dvStart = bounds.dvMin, dvEnd = bounds.dvMax;
    const mlStart = bounds.mlMin, mlEnd = bounds.mlMax;

    let corners;
    if (currentPlane === 'coronal')
        corners = [[ap, -dvStart, mlStart], [ap, -dvStart, mlEnd], [ap, -dvEnd, mlEnd], [ap, -dvEnd, mlStart]];
    else if (currentPlane === 'sagittal')
        corners = [[apStart, -dvStart, ml], [apEnd, -dvStart, ml], [apEnd, -dvEnd, ml], [apStart, -dvEnd, ml]];
    else if (currentPlane === 'probe') {
        const { pitch = 90, rot = 0, probeDirection = null } = options;
        const axes = probeDirection
            ? getProbeSliceAxesForDirection(bl, ap, ml, probeDirection.x, probeDirection.z)
            : getProbeSliceAxes(bl, pitch, rot, ap, ml);
        const cornerAt = (x, yDv) => [
            ap + x * axes.xAp,
            -yDv,
            ml + x * axes.xMl,
        ];
        corners = [
            cornerAt(axes.xStart, axes.dvStart),
            cornerAt(axes.xEnd, axes.dvStart),
            cornerAt(axes.xEnd, axes.dvEnd),
            cornerAt(axes.xStart, axes.dvEnd),
        ];
    } else
        corners = [[apStart, -dv, mlStart], [apStart, -dv, mlEnd], [apEnd, -dv, mlEnd], [apEnd, -dv, mlStart]];

    const verts = new Float32Array(corners.flat());
    const uvs = new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]);
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(verts, 3));
    geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geom.setIndex([0, 1, 2, 0, 2, 3]);
    geom.computeVertexNormals();
    slice3dMesh.geometry.dispose();
    slice3dMesh.geometry = geom;
}

// ══════════════════════════════════════════════════════════
// 纹理刷新
// ══════════════════════════════════════════════════════════

/**
 * 将 currentBaseImageData 刷到 3D 切片纹理上。
 *
 * 可见性由调用方管理（switchTo3D / switchToSlice / slice3dPlaneBtns），
 * 本函数只负责纹理更新，不再设置 slice3dMesh.visible。
 *
 * @param {number} ap, ml, dv, bl - Bregma 坐标
 * @param {string} currentPlane - 切面类型
 * @param {boolean} hasSliceData - currentSliceData 是否存在
 * @param {ImageData|null} baseImageData - 预渲染的 2D 基底图
 */
export function refreshSlice3D(ap, ml, dv, bl, currentPlane, hasSliceData, baseImageData, options = {}) {
    if (!slice3dPlane || !slice3dMesh || !hasSliceData) {
        if (slice3dMesh) slice3dMesh.visible = false;
        return;
    }

    // 3D 切片平面使用独立选择的切面方向
    updateSlice3dMesh(ap, ml, dv, bl, slice3dPlane, options);

    if (baseImageData) {
        const w = baseImageData.width, h = baseImageData.height;
        if (offscreen3d.width !== w || offscreen3d.height !== h) {
            offscreen3d.width = w;
            offscreen3d.height = h;
            slice3dTexture.dispose();
            slice3dTexture = new THREE.CanvasTexture(offscreen3d);
            slice3dTexture.flipY = false;
            slice3dTexture.minFilter = THREE.LinearFilter;
            slice3dTexture.magFilter = THREE.LinearFilter;
            slice3dMesh.material.map = slice3dTexture;
        }
        offscreen3dCtx.putImageData(baseImageData, 0, 0);
        slice3dTexture.needsUpdate = true;
    }

    // 纹理就绪，仅在 3D 面板激活时显示
    const threePane = document.getElementById('threePane');
    slice3dMesh.visible = threePane && threePane.classList.contains('active');
}
