// =============================================================================
// cache.js  -  缓存基础设施
//
// 本模块是 SAMCS 前端运行期缓存的底层工具，提供：
//   - LRU 缓存读写（基于 Map 插入顺序）
//   - createCachedFetcher  -  封装 AbortController + requestId + LRU 的
//     单请求数据获取器。目前 probe-areas.js 使用该工厂；data-fetch.js 和
//     collision-detect.js 因请求结构更特殊，仍保留模块内手写请求生命周期。
//
// 缓存容量（可在导入处覆写）：
//   SLICE_CACHE_LIMIT      = 50   切片图像缓存（1140×800 RGBA，LRU 淘汰）
//   VOXEL_CACHE_LIMIT      = 600  体素脑区查询缓存（覆盖一次拖拽轨迹）
//   PROBE_AREAS_CACHE_LIMIT = 5    探针脑区条带缓存（位姿→segments，LRU 淘汰）
//
// 依赖: 无（纯 JS，不依赖任何第三方库或 DOM）
// =============================================================================

// 缓存容量常量

/** 切片缓存上限：只保留最近 50 个切面的数据 */
export const SLICE_CACHE_LIMIT = 50;

/** 体素缓存上限：覆盖一次完整拖拽轨迹（~600 个采样点） */
export const VOXEL_CACHE_LIMIT = 600;

/** 探针条带缓存上限：保留最近 5 个位姿的采样结果 */
export const PROBE_AREAS_CACHE_LIMIT = 5;

// Cache ownership map:
// - slice data cache: data-fetch.js, stores gray/annotation sliceEntry objects.
// - slice enhancement cache: data-fetch.js, stores rendered RGBA and label components on sliceEntry.
// - label layout cache: slice-labels.js, WeakMap keyed by annotation typed array.
// - voxel cache: data-fetch.js, point region lookup results.
// - probe areas cache: probe-areas.js, probe axis segmentation JSON via createCachedFetcher.
// - contact cache: collision-detect.js, surface contact JSON keyed by probe axis.
//
// createCachedFetcher is intentionally optional. Modules with multi-request
// assembly, byte-length validation, delayed derived data, or custom throttling
// may use getLruCache/setLruCache directly and manage AbortController locally.
//
// All caches are in-memory LRU/runtime caches only. They are deliberately not
// persisted, so changing atlas data or code cannot reuse stale scientific data
// across browser sessions.

// LRU 缓存读写
// 利用 Map 的插入顺序特性: 写入/读取时 delete+set 将 key 移到末尾；超过 limit 时淘汰首 key。
/**
 * 写入 LRU 缓存，超过容量上限时自动淘汰最旧条目。
 *
 * @param {Map} map - LRU 缓存 Map
 * @param {string} key - 缓存键
 * @param {*} value - 缓存值
 * @param {number} limit - 容量上限
 */
export function setLruCache(map, key, value, limit) {
    if (map.has(key)) map.delete(key);
    map.set(key, value);
    while (map.size > limit) {
        map.delete(map.keys().next().value);  // 淘汰最久未使用的 key
    }
}

/**
 * 从 LRU 缓存读取，命中时将该条目刷新到末尾（标记为最近使用）。
 *
 * @param {Map} map - LRU 缓存 Map
 * @param {string} key - 缓存键
 * @returns {*|null} 缓存值，未命中返回 null
 */
export function getLruCache(map, key) {
    if (!map.has(key)) return null;
    const value = map.get(key);
    map.delete(key);
    map.set(key, value);  // 移到末尾 = 标记为最近使用
    return value;
}

// 通用数据获取器（AbortController + requestId + LRU 去重）
// 解决快速拖动时旧响应覆盖新结果的竞态问题：
//   1. 新请求自动 abort 上一个未完成请求
//   2. 每个请求分配递增 requestId，过期响应丢弃
//   3. 命中 LRU 缓存时跳过网络请求
/**
 * 创建一个带 LRU 缓存 + AbortController + requestId 去重的数据获取器。
 *
 * 适用于 GET 请求 + JSON 响应或原始二进制响应的场景。
 * 每次调用返回的 fetch(cacheKey) 方法保证：
 *   - 新请求自动 abort 上一个未完成请求（同一 fetcher 实例内串行）
 *   - 响应回来时校验 requestId，过期响应被丢弃
 *   - 命中 LRU 缓存时跳过网络请求
 *
 * @param {Object} config - 配置对象
 * @param {Map} config.cache - LRU 缓存 Map 实例
 * @param {number} config.limit - 缓存容量上限
 * @param {Function} config.buildRequest - (cacheKey) => { url, options }
 *   options.responseType: 'json'（自定义属性，非标准 fetch）时自动 resp.json()，否则返回原始 Response
 * @param {Function} config.onCacheHit - (cachedValue, cacheKey) => void  缓存命中回调
 * @param {Function} config.onSuccess - (data, cacheKey) => void  请求成功回调
 * @param {Function} [config.onError] - (err, cacheKey) => void  请求失败回调
 * @param {Function} [config.onBeforeFetch] - (cacheKey) => void  发起请求前回调（如设置 loading 状态）
 * @returns {{ fetch: (cacheKey: string) => Promise<boolean>, abort: () => void }}
 */
export function createCachedFetcher(config) {
    const {
        cache, limit, buildRequest,
        onCacheHit, onSuccess, onError, onBeforeFetch,
    } = config;

    let controller = null;
    let requestId = 0;

    async function cachedFetch(cacheKey) {
        // 缓存命中：直接回调，不发网络请求
        const cached = getLruCache(cache, cacheKey);
        if (cached !== null) {
            onCacheHit(cached, cacheKey);
            return true;
        }

        // 取消上一个未完成请求（避免旧响应覆盖新数据）
        if (controller) {
            controller.abort();
            controller = null;
            requestId++;
        }

        controller = new AbortController();
        const thisRequestId = ++requestId;

        try {
            if (onBeforeFetch) onBeforeFetch(cacheKey);

            const { url, options } = buildRequest(cacheKey);
            const resp = await fetch(url, { ...options, signal: controller.signal });

            // 过期请求或已被 abort，丢弃响应
            if (thisRequestId !== requestId || controller.signal.aborted) return false;

            if (!resp.ok) throw new Error(`请求失败: ${resp.status}`);

            // 根据自定义 responseType 决定解析方式（json 或原始 Response）
            const data = await (options && options.responseType === 'json'
                ? resp.json()
                : resp);

            // 解析期间可能已有新请求，再次校验 requestId
            if (thisRequestId !== requestId || controller.signal.aborted) return false;

            setLruCache(cache, cacheKey, data, limit);
            onSuccess(data, cacheKey);
            return true;
        } catch (err) {
            if (err.name === 'AbortError') return false;
            if (onError) onError(err, cacheKey);
            else console.error('CachedFetcher error:', err);
            return false;
        } finally {
            if (controller && thisRequestId === requestId) {
                controller = null;
            }
        }
    }

    function abort() {
        if (controller) {
            controller.abort();
            controller = null;
        }
        requestId++;
    }

    return { fetch: cachedFetch, abort };
}
