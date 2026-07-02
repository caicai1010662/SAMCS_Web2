// =============================================================================
// cache.js  -  缓存基础设施
//
// 本模块是 SAMCS 前端运行期缓存的底层工具，提供：
//   - LRU 缓存读写（基于 Map 插入顺序）
//
// 缓存容量（可在导入处覆写）：
//   SLICE_CACHE_LIMIT      = 50   切片图像缓存（1140×800 RGBA，LRU 淘汰）
//   VOXEL_CACHE_LIMIT      = 600  体素脑区查询缓存（覆盖一次拖拽轨迹）
//
// 依赖: 无（纯 JS，不依赖任何第三方库或 DOM）
// =============================================================================

// 缓存容量常量

/** 切片缓存上限：4 切面 × 2 邻域，覆盖调参窗口 */
export const SLICE_CACHE_LIMIT = 8;

/** 体素缓存上限：兜底路径，实际主力为 probe-axis-cache dense lookup */
export const VOXEL_CACHE_LIMIT = 128;

// Cache ownership map:
// - slice data cache: data-fetch.js, stores gray/annotation sliceEntry objects.
// - slice enhancement cache: data-fetch.js, stores rendered RGBA and label components on sliceEntry.
// - label layout cache: slice-labels.js, WeakMap keyed by annotation typed array.
// - voxel cache: data-fetch.js, point region lookup results.
// - probe axis cache: probe-axis-cache.js, dense lookup JSON and local segments.
// - contact cache: collision-detect.js, surface contact JSON keyed by probe axis.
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
