// =============================================================================
// data-fetch.js  -  数据获取层（切片 + 体素查询）
//
// 本模块从 app.js 中抽出，集中管理：
//   - loadSliceData()    -  Bregma 对齐切片获取（灰度 + 标注双通道并行）
//   - updateRegionInfo()  -  单点脑区查询（带 LRU + AbortController 去重）
//   - renderRegionInfo()  -  脑区名称渲染到 DOM
//   - abortActiveRequests()  -  取消所有进行中的请求（越界时调用）
//
// 设计原则：
//   - 缓存、AbortController、requestId 等状态封装在模块内部
//   - 对外只暴露函数和必要的状态变量
//   - 与 app.js 之间通过参数传递 DOM 无关数据（brainDict）
//
// 依赖: cache.js, coords.js, slice-2d.js
// =============================================================================

import {
    getLruCache, setLruCache, SLICE_CACHE_LIMIT, VOXEL_CACHE_LIMIT,
} from './cache.js';
import { getSliceKey, getVoxelKey, getSliceGeometry, getBregmaPlaneCoord } from './coords.js';
import { applySliceEnhancements, layerMode, useSliceData } from './slice-2d.js';

// DOM 引用（本模块内部使用）
const sliceStatusEl = document.getElementById('sliceStatus');
const regionAcronym3dEl = document.getElementById('regionAcronym3d');
const regionFullName3dEl = document.getElementById('regionFullName3d');

// 切片数据获取（内部状态）
const sliceCache = new Map();
let activeSliceAbortController = null;
let activeEnhancementAbortController = null;
let enhancementTimer = 0;
let sliceRequestId = 0;
const SLICE_ENHANCEMENT_DELAY_MS = 180;

const SLICE_CACHE_VERSION = 'slice-entry-v1';

/** 当前切片缓存键，供 app.js 判断是否需要重新请求 */
export let currentSliceKey = '';

/** 最近一次切片的 Bregma 坐标值，供 app.js 在切面切换时重置 */
export let lastSliceCoord = -1;

/** 重置切片坐标（切面切换时调用） */
export function resetSliceCoord() {
    lastSliceCoord = -1;
}

// 脑区查询（内部状态）
const voxelCache = new Map();
let activeVoxelAbortController = null;
let voxelRequestId = 0;
let currentVoxelKey = '';

// 切片数据获取
// 本函数未使用 createCachedFetcher：需要并行请求灰度+标注双 URL，
// 合并响应后做字节长度校验再构造 sliceEntry，单 URL 模式的 fetcher 不适用。
/**
 * 获取 Bregma 对齐切片数据（灰度模板 + 标注矩阵）。
 *
 * 并行请求 /get_bregma_slice 和 /get_bregma_annotation_slice，
 * 对响应做字节长度校验后合并为 sliceEntry 写入 LRU 缓存。
 *
 * @param {number} ap, ml, dv - Bregma 坐标 (mm)
 * @param {number} bl - B-L 距离 (mm)
 * @param {string} currentPlane - 切面类型 ('coronal'|'sagittal'|'horizontal')
 * @returns {Promise<boolean>} 是否成功获取数据
 */
export async function loadSliceData(ap, ml, dv, bl, currentPlane, options = {}) {
    const pitch = options.pitch ?? 90;
    const rot = options.rot ?? 0;
    const renderedMode = layerMode === 'annotation' ? 'annotation' : 'template';
    const cacheKey = `${getSliceKey(ap, ml, dv, bl, currentPlane, pitch, rot)}:mode=${renderedMode}`;

    // 缓存键变化时 abort 旧请求
    if (currentSliceKey !== cacheKey) {
        if (activeSliceAbortController) {
            activeSliceAbortController.abort();
            activeSliceAbortController = null;
        }
        abortSliceEnhancements();
        sliceRequestId++;
    }

    // 缓存命中
    const cached = getLruCache(sliceCache, cacheKey);
    if (cached) {
        if (currentSliceKey !== cacheKey) {
            const cachedW = cached.W || 0;
            const cachedH = cached.H || 0;
            useSliceData(cacheKey, cached, cachedW, cachedH, (prop, val) => {
                if (prop === 'currentSliceKey') currentSliceKey = val;
                if (prop === 'lastSliceCoord') lastSliceCoord = val;
            });
        }
        return true;
    }

    // 取消上一个未完成请求
    if (activeSliceAbortController) activeSliceAbortController.abort();
    const controller = new AbortController();
    activeSliceAbortController = controller;
    const requestId = ++sliceRequestId;

    // 延迟显示加载状态，快速响应时不闪烁
    const loadingTimer = window.setTimeout(() => {
        sliceStatusEl.innerText = '切片数据加载中...';
    }, 120);

    try {
        const params = currentPlane === 'probe'
            ? new URLSearchParams({ ap, ml, dv, pitch, rot, bl })
            : new URLSearchParams({ plane: currentPlane, ap, ml, dv, bl });
        const grayUrl = currentPlane === 'probe'
            ? `/get_probe_slice?${params}`
            : `/get_bregma_slice?${params}`;
        const annoUrl = currentPlane === 'probe'
            ? `/get_probe_annotation_slice?${params}`
            : `/get_bregma_annotation_slice?${params}`;
        const renderedUrl = currentPlane === 'probe'
            ? `/get_rendered_probe_slice?${params}&mode=${renderedMode}`
            : `/get_rendered_slice?${params}&mode=${renderedMode}`;
        const labelComponentsUrl = currentPlane === 'probe'
            ? `/get_probe_slice_label_components?${params}&min_area=80`
            : `/get_slice_label_components?${params}&min_area=80`;
        // 三路并行：灰度 + 标注 + 预渲染 RGBA 同时发起
        // RGBA 不参与 ok 校验，失败时降级到前端 JS 像素循环
        const [resGray, resAnno, resRgba] = await Promise.all([
            fetch(grayUrl, { signal: controller.signal }),
            fetch(annoUrl, { signal: controller.signal }),
            fetch(renderedUrl, { signal: controller.signal }),
        ]);

        if (!resGray.ok || !resAnno.ok) {
            throw new Error(`切片请求失败: gray=${resGray.status}, anno=${resAnno.status}`);
        }

        const geom = getSliceGeometry(ap, ml, dv, bl, currentPlane, pitch, rot);
        const W = geom.W;
        const H = geom.H;

        if (requestId !== sliceRequestId || controller.signal.aborted) return false;

        // 字节长度校验：防止 npy dtype 不匹配导致的数据错位
        const grayBuffer = await resGray.arrayBuffer();
        const expectedGrayBytes = W * H * Uint16Array.BYTES_PER_ELEMENT;
        if (grayBuffer.byteLength !== expectedGrayBytes) {
            throw new Error(
                `灰度切片长度错误: expected=${expectedGrayBytes}, actual=${grayBuffer.byteLength}`
            );
        }

        const annoBuffer = await resAnno.arrayBuffer();
        const numPixels = W * H;
        const validAnnoBytes = [
            numPixels * Uint32Array.BYTES_PER_ELEMENT,
            numPixels * Uint16Array.BYTES_PER_ELEMENT,
            numPixels * Uint8Array.BYTES_PER_ELEMENT,
        ];
        if (!validAnnoBytes.includes(annoBuffer.byteLength)) {
            throw new Error(`标注切片长度错误: actual=${annoBuffer.byteLength}`);
        }

        if (requestId !== sliceRequestId || controller.signal.aborted) return false;

        // 尝试解析后端预渲染 RGBA（失败不阻断，降级到前端像素循环）
        let rgbaData = null;
        if (resRgba.ok) {
            const rgbaBuffer = await resRgba.arrayBuffer();
            if (rgbaBuffer.byteLength === numPixels * Uint8ClampedArray.BYTES_PER_ELEMENT * 4) {
                rgbaData = new Uint8ClampedArray(rgbaBuffer);
            }
        }

        const planeCoord = currentPlane === 'probe' ? 0 : getBregmaPlaneCoord(ap, ml, dv, currentPlane);

        const sliceEntry = {
            cacheVersion: SLICE_CACHE_VERSION,
            cacheKey,
            plane: currentPlane,
            renderedMode,
            planeCoord,
            W,
            H,
            gray: new Uint16Array(grayBuffer),
            annotation: annoBuffer.byteLength === numPixels * 4
                ? new Uint32Array(annoBuffer)
                : (annoBuffer.byteLength === numPixels * 2
                    ? new Uint16Array(annoBuffer)
                    : new Uint8Array(annoBuffer)),
            rgba: rgbaData,
            rgbaMode: rgbaData ? renderedMode : '',
            labelComponents: null,
            derived: {
                rgba: !!rgbaData,
                labelComponents: false,
                boundarySegments: false,
                labelLayout: false,
            },
        };

        window.clearTimeout(loadingTimer);
        setLruCache(sliceCache, cacheKey, sliceEntry, SLICE_CACHE_LIMIT);
        useSliceData(cacheKey, sliceEntry, W, H, (prop, val) => {
            if (prop === 'currentSliceKey') currentSliceKey = val;
            if (prop === 'lastSliceCoord') lastSliceCoord = val;
        });

        sliceStatusEl.innerText = '';
        scheduleSliceEnhancements({
            cacheKey,
            sliceEntry,
            numPixels,
            requestId,
            labelComponentsUrl,
        });
        return true;
    } catch (e) {
        window.clearTimeout(loadingTimer);
        if (e.name === 'AbortError') return false;
        console.error('切片数据加载失败', e);
        if (requestId === sliceRequestId) sliceStatusEl.innerText = '切片数据加载失败';
        return false;
    } finally {
        if (activeSliceAbortController === controller) activeSliceAbortController = null;
    }
}

function scheduleSliceEnhancements({
    cacheKey,
    sliceEntry,
    numPixels,
    requestId,
    labelComponentsUrl,
}) {
    abortSliceEnhancements();
    enhancementTimer = window.setTimeout(() => {
        enhancementTimer = 0;
        const controller = new AbortController();
        activeEnhancementAbortController = controller;
        loadSliceEnhancements({
            cacheKey,
            sliceEntry,
            numPixels,
            requestId,
            controller,
            labelComponentsPromise: fetch(labelComponentsUrl, { signal: controller.signal }),
        }).finally(() => {
            if (activeEnhancementAbortController === controller) {
                activeEnhancementAbortController = null;
            }
        });
    }, SLICE_ENHANCEMENT_DELAY_MS);
}

function abortSliceEnhancements() {
    if (enhancementTimer) {
        clearTimeout(enhancementTimer);
        enhancementTimer = 0;
    }
    if (activeEnhancementAbortController) {
        activeEnhancementAbortController.abort();
        activeEnhancementAbortController = null;
    }
}

async function loadSliceEnhancements({
    cacheKey,
    sliceEntry,
    numPixels,
    requestId,
    controller,
    labelComponentsPromise,
}) {
    const [labelComponentsResult] = await Promise.allSettled([
        labelComponentsPromise,
    ]);

    if (requestId !== sliceRequestId || controller.signal.aborted) return;

    const enhancements = {};

    if (labelComponentsResult.status === 'fulfilled' && labelComponentsResult.value.ok) {
        const data = await labelComponentsResult.value.json();
        enhancements.labelComponents = data.components || [];
        enhancements.derived = { labelComponents: true };
    }

    if (requestId !== sliceRequestId || controller.signal.aborted) return;

    if (enhancements.derived) {
        enhancements.derived = {
            ...(sliceEntry.derived || {}),
            ...enhancements.derived,
        };
    }
    Object.assign(sliceEntry, enhancements);
    setLruCache(sliceCache, cacheKey, sliceEntry, SLICE_CACHE_LIMIT);
    applySliceEnhancements(cacheKey, enhancements);
}

// 脑区查询
/**
 * 渲染脑区名称到 3D 模型上方居中位置，格式 "简称 - 全称"。
 *
 * @param {number} regionId - Allen CCF v3 脑区 ID
 * @param {Object} brainDict - 脑区字典（由 PapaParse 加载）
 */
function renderRegionInfo(regionId, brainDict) {
    const info = brainDict[regionId];
    if (info) {
        regionAcronym3dEl.innerText = info.acronym;
        regionAcronym3dEl.style.color = `#${info.color_hex_triplet}`;
        // 全称拼在 span 后面，CSS ::after 伪元素自动插入 "  -  " 分隔
        regionFullName3dEl.innerText = info.name || '';
    } else {
        regionAcronym3dEl.innerText = '背景区域';
        regionAcronym3dEl.style.color = '#777';
        regionFullName3dEl.innerText = '';
    }
}

/**
 * 单点脑区查询  -  根据 CCF 体素坐标查询脑区 ID。
 *
 * 内置 LRU 缓存 + AbortController 去重：
 *   - 同一体素坐标不重复请求
 *   - 快速拖拽时自动取消旧请求
 *
 * @param {number} vAP - CCF AP 体素索引
 * @param {number} vDV - CCF DV 体素索引
 * @param {number} vML - CCF ML 体素索引
 * @param {Object} brainDict - 脑区字典
 */
export async function updateRegionInfo(vAP, vDV, vML, brainDict) {
    if (Object.keys(brainDict).length === 0) return;

    const cacheKey = getVoxelKey(vAP, vDV, vML);

    // 缓存键变化时 abort 旧请求
    if (currentVoxelKey !== cacheKey && activeVoxelAbortController) {
        activeVoxelAbortController.abort();
        activeVoxelAbortController = null;
        voxelRequestId++;
    }

    // LRU 缓存命中
    const cachedRegionId = getLruCache(voxelCache, cacheKey);
    if (cachedRegionId !== null) {
        currentVoxelKey = cacheKey;
        renderRegionInfo(cachedRegionId, brainDict);
        return;
    }

    // 取消上一个未完成请求
    if (activeVoxelAbortController) activeVoxelAbortController.abort();
    const controller = new AbortController();
    activeVoxelAbortController = controller;
    const requestId = ++voxelRequestId;

    try {
        const response = await fetch(
            `/get_voxel?x=${vAP}&y=${vDV}&z=${vML}`,
            { signal: controller.signal },
        );
        if (!response.ok) throw new Error(`脑区查询失败: ${response.status}`);
        const data = await response.json();

        if (requestId !== voxelRequestId || controller.signal.aborted) return;

        setLruCache(voxelCache, cacheKey, data.region_id, VOXEL_CACHE_LIMIT);
        currentVoxelKey = cacheKey;
        renderRegionInfo(data.region_id, brainDict);
    } catch (err) {
        if (err.name !== 'AbortError') console.error('脑区查询失败', err);
    } finally {
        if (activeVoxelAbortController === controller) activeVoxelAbortController = null;
    }
}


// 邻域预取（内部状态）
let prefetchAbortController = null;

/**
 * 静默获取切片数据并写入缓存，不更新 UI 状态。
 * 用于预取邻域切片，提高拖动时的缓存命中率。
 */
async function fetchSliceIntoCache(ap, ml, dv, bl, plane, options = {}) {
    const pitch = options.pitch ?? 90;
    const rot = options.rot ?? 0;
    const renderedMode = layerMode === 'annotation' ? 'annotation' : 'template';
    const cacheKey = `${getSliceKey(ap, ml, dv, bl, plane, pitch, rot)}:mode=${renderedMode}`;

    // 已在缓存中，跳过
    if (getLruCache(sliceCache, cacheKey) !== null) return;

    const controller = prefetchAbortController || new AbortController();
    const params = plane === 'probe'
        ? new URLSearchParams({ ap, ml, dv, pitch, rot, bl })
        : new URLSearchParams({ plane, ap, ml, dv, bl });
    const grayUrl = plane === 'probe'
        ? `/get_probe_slice?${params}`
        : `/get_bregma_slice?${params}`;
    const annoUrl = plane === 'probe'
        ? `/get_probe_annotation_slice?${params}`
        : `/get_bregma_annotation_slice?${params}`;
    const renderedUrl = plane === 'probe'
        ? `/get_rendered_probe_slice?${params}&mode=${renderedMode}`
        : `/get_rendered_slice?${params}&mode=${renderedMode}`;

    try {
        const [resGray, resAnno, resRgba] = await Promise.all([
            fetch(grayUrl, { signal: controller.signal }),
            fetch(annoUrl, { signal: controller.signal }),
            fetch(renderedUrl, { signal: controller.signal }),
        ]);
        if (!resGray.ok || !resAnno.ok) return;

        const geom = getSliceGeometry(ap, ml, dv, bl, plane, pitch, rot);
        const W = geom.W;
        const H = geom.H;
        const numPixels = W * H;

        const grayBuffer = await resGray.arrayBuffer();
        if (grayBuffer.byteLength !== W * H * Uint16Array.BYTES_PER_ELEMENT) return;

        const annoBuffer = await resAnno.arrayBuffer();
        const validAnnoBytes = [
            numPixels * Uint32Array.BYTES_PER_ELEMENT,
            numPixels * Uint16Array.BYTES_PER_ELEMENT,
            numPixels * Uint8Array.BYTES_PER_ELEMENT,
        ];
        if (!validAnnoBytes.includes(annoBuffer.byteLength)) return;

        let rgbaData = null;
        if (resRgba.ok) {
            const rgbaBuffer = await resRgba.arrayBuffer();
            if (rgbaBuffer.byteLength === numPixels * Uint8ClampedArray.BYTES_PER_ELEMENT * 4) {
                rgbaData = new Uint8ClampedArray(rgbaBuffer);
            }
        }

        const planeCoord = plane === 'probe' ? 0 : getBregmaPlaneCoord(ap, ml, dv, plane);
        const sliceEntry = {
            cacheVersion: SLICE_CACHE_VERSION,
            cacheKey,
            plane,
            renderedMode,
            planeCoord,
            gray: new Uint16Array(grayBuffer),
            annotation: annoBuffer.byteLength === numPixels * 4
                ? new Uint32Array(annoBuffer)
                : (annoBuffer.byteLength === numPixels * 2
                    ? new Uint16Array(annoBuffer)
                    : new Uint8Array(annoBuffer)),
            rgba: rgbaData,
            rgbaMode: rgbaData ? renderedMode : '',
            labelComponents: null,
            derived: {
                rgba: !!rgbaData,
                labelComponents: false,
                boundarySegments: false,
                labelLayout: false,
            },
        };
        setLruCache(sliceCache, cacheKey, sliceEntry, SLICE_CACHE_LIMIT);
    } catch (e) {
        if (e.name !== 'AbortError') {
            // 预取失败静默忽略
        }
    }
}

/**
 * 在浏览器空闲时预取当前坐标的邻域切片。
 * 应在 updateKinematics 完成后调用。
 */
export function prefetchAdjacentSlices(ap, ml, dv, bl, plane, options = {}) {
    if (typeof requestIdleCallback === 'undefined') return;

    // 取消上一批预取
    if (prefetchAbortController) {
        prefetchAbortController.abort();
    }
    prefetchAbortController = new AbortController();

    const deltas = [-0.05, -0.04, -0.03, -0.02, -0.01, 0.01, 0.02, 0.03, 0.04, 0.05];
    const isProbe = plane === 'probe';

    requestIdleCallback(() => {
        for (const delta of deltas) {
            if (isProbe) {
                // 探针切面：预取相邻 pitch 角度
                const pitch = (options.pitch ?? 90) + delta * 5;
                fetchSliceIntoCache(ap, ml, dv, bl, plane, { ...options, pitch });
            } else if (plane === 'coronal') {
                fetchSliceIntoCache(ap + delta, ml, dv, bl, plane, options);
            } else if (plane === 'sagittal') {
                fetchSliceIntoCache(ap, ml + delta, dv, bl, plane, options);
            } else {
                fetchSliceIntoCache(ap, ml, dv + delta, bl, plane, options);
            }
        }
    }, { timeout: 300 });
}

/**
 * 取消进行中的预取请求（越界或视图切换时调用）。
 */
export function abortPrefetch() {
    if (prefetchAbortController) {
        prefetchAbortController.abort();
        prefetchAbortController = null;
    }
}

// 请求取消（越界或视图切换时调用）
/**
 * 取消所有进行中的数据请求。
 * 当探针移出脑体积范围时调用，避免无效请求继续占用带宽。
 */
export function abortActiveRequests() {
    if (activeSliceAbortController) {
        activeSliceAbortController.abort();
        activeSliceAbortController = null;
    }
    if (activeVoxelAbortController) {
        activeVoxelAbortController.abort();
        activeVoxelAbortController = null;
    }
    abortSliceEnhancements();
    sliceRequestId++;
    voxelRequestId++;
}
