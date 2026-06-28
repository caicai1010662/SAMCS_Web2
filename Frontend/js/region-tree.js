// =============================================================================
// region-tree.js  -  Allen CCF 本体树查询结构
//
// 将 structure_tree_safe_2017.csv 解析后的 brainDict 转换为适合高频查询的
// parent/depth 映射，并提供带缓存的 LCA 深度查询。
// =============================================================================

/**
 * 从脑区字典构建本体树查询结构。
 *
 * @param {Object} brainDict - { labelIndex: { id, parent_structure_id, depth, ... } }
 *   labelIndex is the 1-based structure_tree row number stored in annotation_volume_10um_by_index.npy.
 * @returns {{
 *   parentMap: Map<number, number|null>,
 *   depthMap: Map<number, number>,
 *   getLCA: (rowIdxA: number, rowIdxB: number) => number,
 *   getAncestorSet: (rowIdx: number) => Set<number>
 * }}
 */
export function buildRegionTree(brainDict) {
    const structureIdToRowIndex = new Map();

    for (const [rowIdxText, row] of Object.entries(brainDict)) {
        const rowIndex = Number(rowIdxText);
        const structureId = Number(row.id);
        if (Number.isInteger(rowIndex) && Number.isFinite(structureId)) {
            structureIdToRowIndex.set(structureId, rowIndex);
        }
    }

    const parentMap = new Map();
    const depthMap = new Map();

    for (const [rowIdxText, row] of Object.entries(brainDict)) {
        const rowIndex = Number(rowIdxText);
        if (!Number.isInteger(rowIndex)) continue;

        const depth = Number(row.depth);
        depthMap.set(rowIndex, Number.isFinite(depth) ? depth : -1);

        const parentStructureId = Number(row.parent_structure_id);
        const parentRowIndex = structureIdToRowIndex.get(parentStructureId);
        parentMap.set(rowIndex, parentRowIndex ?? null);
    }

    const lcaCache = new Map();
    const ancestorCache = new Map();

    function getAncestorSet(rowIdx) {
        const rowIndex = Number(rowIdx);
        if (!Number.isInteger(rowIndex) || !depthMap.has(rowIndex)) return new Set();
        if (ancestorCache.has(rowIndex)) return ancestorCache.get(rowIndex);

        const ancestors = new Set();
        let current = rowIndex;
        let safety = 0;
        while (current !== null && current !== undefined && safety < 50) {
            ancestors.add(current);
            current = parentMap.get(current);
            safety++;
        }

        ancestorCache.set(rowIndex, ancestors);
        return ancestors;
    }

    function getLCA(rowIdxA, rowIdxB) {
        const a = Number(rowIdxA);
        const b = Number(rowIdxB);
        if (!Number.isInteger(a) || !Number.isInteger(b)) return -1;
        if (!depthMap.has(a) || !depthMap.has(b)) return -1;
        if (a === b) return depthMap.get(a) ?? -1;

        const cacheKey = a < b ? `${a},${b}` : `${b},${a}`;
        if (lcaCache.has(cacheKey)) return lcaCache.get(cacheKey);

        const ancestorsA = getAncestorSet(a);

        let current = b;
        let safety = 0;
        while (current !== null && current !== undefined && safety < 50) {
            if (ancestorsA.has(current)) {
                const depth = depthMap.get(current) ?? -1;
                lcaCache.set(cacheKey, depth);
                return depth;
            }
            current = parentMap.get(current);
            safety++;
        }

        lcaCache.set(cacheKey, -1);
        return -1;
    }

    return { parentMap, depthMap, getLCA, getAncestorSet };
}
