// =============================================================================
// cache.js — 缓存基础设施
//
// 本模块是 SAMCS 前端所有数据缓存的底层依赖，提供：
//   - LRU 缓存读写（基于 Map 插入顺序）
//   - createCachedFetcher — 封装 AbortController + requestId + LRU 的
//     通用数据获取器，消除 loadSliceData / updateRegionInfo / fetchProbeAreas
//     中反复出现的重复代码模式
//
// 缓存容量（可在导入处覆写）：
//   SLICE_CACHE_LIMIT      = 8    切片缓存（LRU 淘汰）
//   VOXEL_CACHE_LIMIT      = 600  体素缓存（覆盖拖拽轨迹）
//   PROBE_AREAS_CACHE_LIMIT = 10   探针条带缓存（LRU 淘汰）
//
// 依赖: 无（纯 JS，不依赖任何第三方库或 DOM）
// =============================================================================

// ═══════════════════════════════════════════════════════════════════════════
// 缓存容量常量
// ═══════════════════════════════════════════════════════════════════════════

/** 切片缓存上限：只保留最近 100 个切面的数据 */
export const SLICE_CACHE_LIMIT = 100;

/** 体素缓存上限：覆盖一次完整拖拽轨迹（~600 个采样点） */
export const VOXEL_CACHE_LIMIT = 600;

/** 探针条带缓存上限：保留最近 10 个位姿的采样结果 */
export const PROBE_AREAS_CACHE_LIMIT = 10;

// ═══════════════════════════════════════════════════════════════════════════
// LRU 缓存读写
//
// 利用 Map 的插入顺序特性实现 LRU：
//   - 写入时 delete + set 将 key 移到末尾（标记为最新）
//   - 超过 limit 时删除 Map 的第一个 key（最久未使用）
//   - 读取时 delete + set 刷新到末尾
// ═══════════════════════════════════════════════════════════════════════════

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

// ═══════════════════════════════════════════════════════════════════════════
// 通用数据获取器 — 封装 AbortController + LRU + requestId 去重
//
// 解决的问题：
//   用户快速拖动滑块时，上一个 HTTP 请求还未返回，新的请求已经发出。
//   如果没有去重机制，旧请求的响应可能覆盖新请求的结果（竞态条件）。
//
// 解决方案：
//   1. 每次 fetch 前 abort 上一个未完成的请求
//   2. 每个请求分配 requestId，响应回来时检查是否仍是最新请求
//   3. 命中 LRU 缓存时跳过网络请求
// ═══════════════════════════════════════════════════════════════════════════

/**
 * 创建一个带 LRU 缓存 + AbortController + requestId 去重的数据获取器。
 *
 * 适用于 GET 请求 + JSON 响应或原始二进制响应的场景。
 * 每次调用返回的 fetch(cacheKey) 方法保证：
 *   - 同一 cacheKey 的并发请求只发一次网络请求
 *   - 新请求自动 abort 旧请求
 *   - 响应回来时校验 requestId，过期响应被丢弃
 *
 * @param {Object} config - 配置对象
 * @param {Map} config.cache - LRU 缓存 Map 实例
 * @param {number} config.limit - 缓存容量上限
 * @param {Function} config.buildRequest - (cacheKey) => { url, options }
 *   options.responseType: 'json' 时自动调用 resp.json()，否则返回原始 Response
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
        // ── 缓存命中：直接回调，不发网络请求 ──
        const cached = getLruCache(cache, cacheKey);
        if (cached !== null) {
            onCacheHit(cached, cacheKey);
            return true;
        }

        // ── 去重：abort 上一个未完成的请求 ──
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

            // ── 请求已过期：丢弃 ──
            if (thisRequestId !== requestId || controller.signal.aborted) return false;

            if (!resp.ok) throw new Error(`请求失败: ${resp.status}`);

            // ── 根据 responseType 决定如何解析响应体 ──
            const data = await (options && options.responseType === 'json'
                ? resp.json()
                : resp);

            // ── 再次检查：解析期间可能已有新请求 ──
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
