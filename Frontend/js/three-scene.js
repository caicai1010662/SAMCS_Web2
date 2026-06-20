// =============================================================================
// three-scene.js — Three.js 场景基础设施
//
// 提供: 场景、透视相机、WebGL渲染器、OrbitControls、
//       环境光+方向光、坐标轴指示器、动画循环、响应式缩放。
//
// 🔧可调: camera.position / 光照强度 / 轴长
// =============================================================================

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

// ══════════════════════════════════════════════════════════
// 场景 & 渲染器
// ══════════════════════════════════════════════════════════

export const threeContainer = document.getElementById('threejs-container');

export const scene = new THREE.Scene();
scene.background = new THREE.Color(0xffffff);  // 🔧可调: 场景背景色

// 透视相机: 50° 视场角, 近裁面 0.1, 远裁面 1000
export const camera = new THREE.PerspectiveCamera(
    50,
    threeContainer.clientWidth / threeContainer.clientHeight,
    0.1,
    1000
);
camera.position.set(7, 7, 7);  // 🔧可调: 相机初始位置

// WebGL 渲染器: 开启抗锯齿
export const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setSize(threeContainer.clientWidth, threeContainer.clientHeight);
threeContainer.appendChild(renderer.domElement);

// OrbitControls: 鼠标旋转/缩放/平移
export const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(-1, -3, -1);  // 聚焦 Bregma 原点
controls.mouseButtons.RIGHT = -1;   // 禁用右键
controls.mouseButtons.MIDDLE = THREE.MOUSE.PAN;  // 中键拖动平移
controls.enableZoom = false;        // 禁用滚轮缩放
controls.update();

// ══════════════════════════════════════════════════════════
// 光照
// ══════════════════════════════════════════════════════════

scene.add(new THREE.AmbientLight(0xffffff, 0.5));       // 🔧可调: 环境光强度
export const headLight = new THREE.DirectionalLight(0xffffff, 0.75);  // 🔧可调: 方向光强度
scene.add(headLight);

// ══════════════════════════════════════════════════════════
// 坐标轴指示器
// 🔧可调: AXIS_LEN 轴长 / 颜色
// ══════════════════════════════════════════════════════════

export const axesGroup = new THREE.Group();

(function () {
    const AXIS_LEN = 1.0;  // 🔧可调: 轴长 (mm)

    const COL_AP = 0xc62828, COL_DV = 0x1565c0, COL_ML = 0x2e7d32;

    // AP 轴 (+X)
    axesGroup.add(new THREE.Line(
        new THREE.BufferGeometry().setFromPoints([
            new THREE.Vector3(0, 0, 0), new THREE.Vector3(AXIS_LEN, 0, 0)]),
        new THREE.LineBasicMaterial({ color: COL_AP })));
    // DV 轴 (-Y, 背侧→腹侧)
    axesGroup.add(new THREE.Line(
        new THREE.BufferGeometry().setFromPoints([
            new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, -AXIS_LEN, 0)]),
        new THREE.LineBasicMaterial({ color: COL_DV })));
    // ML 轴 (+Z)
    axesGroup.add(new THREE.Line(
        new THREE.BufferGeometry().setFromPoints([
            new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, AXIS_LEN)]),
        new THREE.LineBasicMaterial({ color: COL_ML })));

    scene.add(axesGroup);
})();

// ═══════════════════════════════════════════════════════════════════════════
// 动画循环
// ═══════════════════════════════════════════════════════════════════════════

/**
 * 启动渲染循环（requestAnimationFrame 递归）。
 *
 * 每帧执行：
 *   1. 方向光跟随相机位置（保证脑模型始终有高光面）
 *   2. WebGL 渲染器绘制当前场景
 */
export function animate() {
    requestAnimationFrame(animate);
    headLight.position.copy(camera.position);
    renderer.render(scene, camera);
}

// ═══════════════════════════════════════════════════════════════════════════
// 响应式缩放
// ═══════════════════════════════════════════════════════════════════════════

/**
 * 响应窗口 / 容器尺寸变化，更新相机宽高比和渲染器尺寸。
 * 在 window.resize 事件和视图切换时调用。
 */
export function resizeThreeView() {
    if (!threeContainer.clientWidth || !threeContainer.clientHeight) return;
    camera.aspect = threeContainer.clientWidth / threeContainer.clientHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(threeContainer.clientWidth, threeContainer.clientHeight);
}
