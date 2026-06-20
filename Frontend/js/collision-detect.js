// =============================================================================
// collision-detect.js — 探针-脑表面碰撞检测（体数据直查法）
//
// 本模块负责：
//   - 通过后端 API 沿进针方向在标注矩阵中查找脑表面接触点
//   - 在交点处显示可视化标记（发光小球）
//   - 暴露 contactPoint 状态供 app.js 渲染坐标
//
// 与方案 A（Three.js Raycaster + 代理模型）的区别：
//   - 直接在原始 10μm 标注矩阵中查找，精度达到数据原生分辨率
//   - 不依赖 3D 网格，无 GPU 开销
//   - 使用 createCachedFetcher 模式，与项目其他数据获取层一致
//
// 依赖: three-scene.js (scene), cache.js (createCachedFetcher), coords.js
// =============================================================================

import * as THREE from 'three';
import { scene } from './three-scene.js';
import { setLruCache, getLruCache } from './cache.js';
import { PROBE_RENDER_ORDER } from './probe-model.js';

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

const markerGeom = new THREE.SphereGeometry(0.08, 12, 12);
const markerMat = new THREE.MeshStandardMaterial({
    color: 0xFF0000,
    roughness: 0.2,
    metalness: 0.1,
    emissive: 0xFF0000,
    emissiveIntensity: 0.8,
    depthTest: false,
    depthWrite: false,
    transparent: true,
    opacity: 1.0,
});
const contactMarker = new THREE.Mesh(markerGeom, markerMat);
contactMarker.renderOrder = PROBE_RENDER_ORDER;
contactMarker.visible = false;
scene.add(contactMarker);

const contactLineGeom = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(),
    new THREE.Vector3(),
]);
const contactLineMat = new THREE.LineDashedMaterial({
    color: 0xFF0000,
    dashSize: 0.08,
    gapSize: 0.05,
    linewidth: 1,
    depthTest: false,
    depthWrite: false,
    transparent: true,
    opacity: 1.0,
});
const contactLine = new THREE.Line(contactLineGeom, contactLineMat);
contactLine.renderOrder = PROBE_RENDER_ORDER;
contactLine.visible = false;
scene.add(contactLine);

// ═══════════════════════════════════════════════════════════════════════════
// LRU 缓存 — 接触点查询结果
// ═══════════════════════════════════════════════════════════════════════════

const contactCache = new Map();
const CONTACT_CACHE_LIMIT = 50;
const CONTACT_REQUEST_DELAY_MS = 120;

/** ContactPoint 搜索最大深度 (mm) — 覆盖整个脑体积，确保不会遗漏脑表面接触点 */
const CONTACT_SEARCH_DEPTH_MM = 20;

/**
 * 生成接触点查询的缓存键。
 * 精确到 0.01 mm，覆盖相邻滑块位置的查询。
 */
function _contactKey(ap, ml, dv, pitch, rot, bl) {
    if (![ap, ml, dv, pitch, rot, bl].every(Number.isFinite)) return null;
    return [
        ap.toFixed(2), ml.toFixed(2), dv.toFixed(2),
        pitch.toFixed(1), rot.toFixed(1), bl.toFixed(3),
    ].join('|');
}

// ═══════════════════════════════════════════════════════════════════════════
// 状态变更回调（由 app.js 注册，数据到达后刷新 UI）
// ═══════════════════════════════════════════════════════════════════════════

let _onChangeCallback = null;

/**
 * 注册接触点状态变更回调。
 * app.js 在初始化时调用，传入 updateContactPointDisplay 函数。
 *
 * @param {Function} callback - 状态变更时调用的回调函数
 */
export function setContactPointChangeCallback(callback) {
    _onChangeCallback = callback;
}

function _notifyChange() {
    if (_onChangeCallback) _onChangeCallback();
}

// ═══════════════════════════════════════════════════════════════════════════
// 核心入口
// ═══════════════════════════════════════════════════════════════════════════

/** 保存当前请求参数，供 buildRequest 使用 */
let _pendingRequest = null;
let _pendingTimer = 0;
const _latestTipPoint = new THREE.Vector3();
const _latestSearchOrigin = new THREE.Vector3();
const _latestDirection = new THREE.Vector3();
const _rawContactBregma = { ap: 0, dv: 0, ml: 0 };
let _hasLatestTipPoint = false;
let _latestCacheKey = null;

/**
 * 执行探针-脑表面碰撞检测（体数据直查法）。
 *
 * 沿探针模型自身的轴线方向查找脑表面接触点：
 *   1. 以 entryPoint 作为轴线的基准参考点（定义轴线的空间位置）
 *   2. 将搜索起点从 tipPoint 后退 10 mm，确保搜索一定从脑外开始
 *   3. 沿进针方向推进，查找首个脑组织体素 → 即轴线与脑表面的交点
 *
 * 这样无论探针尖端在脑内还是脑外，找到的都是轴线第一次
 * 接触脑表面的位置——这是轴线和脑表面的几何属性。
 *
 * 内置 LRU 缓存 + AbortController 去重。
 * 缓存键基于轴线的空间参数（entryPoint + pitch/rot + bl），
 * 与 Depth 无关 —— 同一条轴线上的接触点始终相同。
 *
 * @param {THREE.Vector3} tipPoint - 探针尖端世界坐标，仅用于计算搜索起点
 * @param {THREE.Vector3} entryPoint - 轴线基准点世界坐标 (ap, -dv, ml)
 * @param {THREE.Vector3} direction - 进针方向单位向量
 * @param {number} bl - 当前 B-L 距离 (mm)
 * @param {number} pitch - 进针俯仰角 (度)
 * @param {number} rot - 进针旋转角 (度)
 */
export function updateCollisionDetection(tipPoint, entryPoint, direction, bl, pitch, rot) {
    if (!tipPoint || !entryPoint || !direction ||
        ![bl, pitch, rot].every(Number.isFinite)) {
        _latestCacheKey = null;
        _setNoContact();
        return;
    }

    // 搜索起点 = 从尖端沿轴线后退 10 mm（确保在脑外）
    const searchOrigin = tipPoint.clone().addScaledVector(direction, -10);
    const searchAP = searchOrigin.x;
    const searchDV = -searchOrigin.y;
    const searchML = searchOrigin.z;

    // 缓存键基于轴线参数（与深度无关）
    const axisAP = entryPoint.x;
    const axisDV = -entryPoint.y;
    const axisML = entryPoint.z;
    const cacheKey = _contactKey(axisAP, axisML, axisDV, pitch, rot, bl);
    if (!cacheKey) {
        _latestCacheKey = null;
        _setNoContact();
        return;
    }

    // ── LRU 缓存命中 ──
    const axisChanged = cacheKey !== _latestCacheKey;
    _latestCacheKey = cacheKey;
    _latestTipPoint.copy(tipPoint);
    _latestSearchOrigin.copy(searchOrigin);
    _latestDirection.copy(direction).normalize();
    _hasLatestTipPoint = true;
    if (contactPoint.hasContact) {
        _updateContactVisualsFromAxis();
        if (axisChanged) _notifyChange();
    }

    const cached = getLruCache(contactCache, cacheKey);
    if (cached !== null) {
        _applyContactData(cached, cacheKey);
        return;
    }

    // ── 发起网络请求 ──
    const url = `/get_surface_contact?ap=${searchAP.toFixed(4)}&ml=${searchML.toFixed(4)}&dv=${searchDV.toFixed(4)}&pitch=${pitch}&rot=${rot}&bl=${bl}&depth=${CONTACT_SEARCH_DEPTH_MM}`;

    _scheduleFetch(url, cacheKey);
}

function _scheduleFetch(url, cacheKey) {
    if (_pendingTimer) {
        clearTimeout(_pendingTimer);
        _pendingTimer = 0;
    }
    if (_pendingRequest) {
        _pendingRequest.controller.abort();
        _pendingRequest = null;
    }

    _pendingTimer = window.setTimeout(() => {
        _pendingTimer = 0;
        _doFetch(url, cacheKey);
    }, CONTACT_REQUEST_DELAY_MS);
}

/**
 * 实际发起 HTTP 请求并写入 LRU 缓存。
 */
async function _doFetch(url, cacheKey) {
    try {
        // 取消前一个未完成的请求
        if (_pendingRequest) {
            _pendingRequest.controller.abort();
        }
        const controller = new AbortController();
        _pendingRequest = { url, controller };

        const resp = await fetch(url, { signal: controller.signal });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);

        const data = await resp.json();

        // 检查是否仍是最新请求
        if (_pendingRequest && _pendingRequest.controller !== controller) return;

        setLruCache(contactCache, cacheKey, data, CONTACT_CACHE_LIMIT);
        _applyContactData(data, cacheKey);
        _pendingRequest = null;
    } catch (err) {
        if (err.name === 'AbortError') return;
        console.warn('接触点查询失败:', err);
        _setNoContact();
        _pendingRequest = null;
    }
}

/**
 * 将 API 返回数据应用到 contactPoint 状态和可视化标记。
 */
function _applyContactData(data, cacheKey) {
    if (cacheKey !== _latestCacheKey) return;

    // 防御：校验响应数据完整性
    if (!data.has_contact || !data.bregma || !data.ccf) {
        _setNoContact();
        return;
    }

    contactPoint.hasContact = true;
    _rawContactBregma.ap = data.bregma.ap;
    _rawContactBregma.dv = data.bregma.dv;
    _rawContactBregma.ml = data.bregma.ml;
    contactPoint.bregma.ap = data.bregma.ap;
    contactPoint.bregma.dv = data.bregma.dv;
    contactPoint.bregma.ml = data.bregma.ml;
    contactPoint.ccf.vAP = data.ccf.ap;
    contactPoint.ccf.vDV = data.ccf.dv;
    contactPoint.ccf.vML = data.ccf.ml;
    contactPoint.distanceFromTip = data.distance_from_tip;

    // 更新世界空间标记位置（scene X=AP, Y=-DV, Z=ML）
    _updateContactVisualsFromAxis();
    _notifyChange();
}

function _updateContactVisualsFromAxis() {
    if (!contactPoint.hasContact || !_hasLatestTipPoint) {
        contactMarker.visible = false;
        contactLine.visible = false;
        return;
    }

    const rawContactPoint = new THREE.Vector3(
        _rawContactBregma.ap,
        -_rawContactBregma.dv,
        _rawContactBregma.ml,
    );
    const axisDistance = rawContactPoint.sub(_latestSearchOrigin).dot(_latestDirection);
    contactPoint.position.copy(_latestSearchOrigin).addScaledVector(_latestDirection, axisDistance);
    contactPoint.bregma.ap = contactPoint.position.x;
    contactPoint.bregma.dv = -contactPoint.position.y;
    contactPoint.bregma.ml = contactPoint.position.z;
    contactMarker.position.copy(contactPoint.position);
    contactMarker.visible = true;
    _updateContactLine();
}

function _updateContactLine() {
    if (!contactPoint.hasContact || !_hasLatestTipPoint) {
        contactLine.visible = false;
        return;
    }

    contactLine.geometry.setFromPoints([
        contactPoint.position,
        _latestTipPoint,
    ]);
    contactLine.computeLineDistances();
    contactLine.visible = true;
}

/**
 * 设置"无接触"状态并隐藏标记。
 */
function _setNoContact() {
    // 避免重复触发 DOM 更新
    if (!contactPoint.hasContact && !contactMarker.visible && !contactLine.visible) return;
    contactPoint.hasContact = false;
    contactPoint.distanceFromTip = 0;
    contactMarker.visible = false;
    contactLine.visible = false;
    _notifyChange();
}

/**
 * 隐藏接触标记（越界或视图切换时调用）。
 */
export function hideContactMarker() {
    if (_pendingTimer) {
        clearTimeout(_pendingTimer);
        _pendingTimer = 0;
    }
    // 取消进行中的碰撞检测 fetch，防止过期响应覆盖越界状态
    if (_pendingRequest) {
        _pendingRequest.controller.abort();
        _pendingRequest = null;
    }
    contactMarker.visible = false;
    contactLine.visible = false;
    contactPoint.hasContact = false;
    _latestCacheKey = null;
    _notifyChange();
}
