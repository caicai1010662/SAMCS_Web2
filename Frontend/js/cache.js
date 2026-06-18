export const SLICE_CACHE_LIMIT = 8;
export const VOXEL_CACHE_LIMIT = 600;
export const PROBE_AREAS_CACHE_LIMIT = 10;

export function setLruCache(map, key, value, limit) {
    if (map.has(key)) map.delete(key);
    map.set(key, value);
    while (map.size > limit) {
        map.delete(map.keys().next().value);
    }
}

export function getLruCache(map, key) {
    if (!map.has(key)) return null;
    const value = map.get(key);
    map.delete(key);
    map.set(key, value);
    return value;
}
