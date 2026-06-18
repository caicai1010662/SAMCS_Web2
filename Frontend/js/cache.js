// =============================================================================
// cache.js — 缓存基础设施
//
// 提供: LRU 缓存工具 + 请求去重高阶函数
//
// 设计模式:
//   - LRU 基于 Map 插入顺序: 每次访问把 key 删了重新 set 到末尾
//   - setLruCache: 写入时超过 limit 淘汰最老 key (map.keys().next().value)
//   - createCachedFetcher: 封装 AbortController + requestId 去重模式
// =============================================================================

// ══════════════════════════════════════════════════════════
// 缓存容量
// ══════════════════════════════════════════════════════════

export const SLICE_CACHE_LIMIT = 8;
export const VOXEL_CACHE_LIMIT = 600;
export const PROBE_AREAS_CACHE_LIMIT = 10;

// ══════════════════════════════════════════════════════════
// LRU 工具
// ══════════════════════════════════════════════════════════

/**
 * 写入 LRU 缓存，超过容量时淘汰最旧条目。
 */
export function setLruCache(map, key, value, limit) {
    if (map.has(key)) map.delete(key);
    map.set(key, value);
    while (map.size > limit) {
        map.delete(map.keys().next().value);
    }
}

/**
 * 从 LRU 缓存读取，命中时刷新条目到末尾 (标记为最近使用)。
 * @returns {*} 缓存值或 null
 */
export function getLruCache(map, key) {
    if (!map.has(key)) return null;
    const value = map.get(key);
    map.delete(key);
    map.set(key, value);
    return value;
}

// ══════════════════════════════════════════════════════════
// 请求去重高阶函数
// ══════════════════════════════════════════════════════════

/**
 * 创建一个带 LRU 缓存 + AbortController 去重的 fetcher。
 *
 * 解决 loadSliceData / updateRegionInfo / fetchProbeAreas 中
 * 反复出现的重复代码模式。
 *
 * @param {Object} config
 * @param {Map}    config.cache          - LRU 缓存 Map
 * @param {number} config.limit          - 缓存容量上限
 * @param {Function} config.buildRequest - (cacheKey) => { url, options } 或直接 fetch Promise
 * @param {Function} config.onCacheHit   - (cachedValue) => void  缓存命中回调
 * @param {Function} config.onSuccess    - (data, cacheKey) => void  成功回调
 * @param {Function} [config.onError]    - (err) => void
 * @returns {{ fetch: Function, abort: Function }}
 */
export function createCachedFetcher(config) {
    const { cache, limit, buildRequest, onCacheHit, onSuccess, onError } = config;

    let controller = null;
    let requestId = 0;

    async function fetch(cacheKey) {
        // 缓存命中
        const cached = getLruCache(cache, cacheKey);
        if (cached !== null) {
            onCacheHit(cached);
            return true;
        }

        // 去重: abort 旧请求
        if (controller) {
            controller.abort();
            controller = null;
            requestId++;
        }

        controller = new AbortController();
        const thisRequestId = ++requestId;

        try {
            const { url, options } = buildRequest(cacheKey);
            const resp = await fetch(url, { ...options, signal: controller.signal });

            if (thisRequestId !== requestId || controller.signal.aborted) return false;

            if (!resp.ok) throw new Error(`请求失败: ${resp.status}`);

            const data = await (options && options.responseType === 'json' ? resp.json() : resp);

            if (thisRequestId !== requestId || controller.signal.aborted) return false;

            setLruCache(cache, cacheKey, data, limit);
            onSuccess(data, cacheKey);
            return true;
        } catch (err) {
            if (err.name === 'AbortError') return false;
            if (onError) onError(err);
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

    return { fetch, abort };
}
