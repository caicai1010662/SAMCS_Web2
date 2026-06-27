// Build continuous contour paths from atlas-space boundary segments.
// The input remains semantic atlas boundaries; this module only improves
// geometry for high-DPI overlay drawing.

const pathCache = new WeakMap();

function samePoint(a, b) {
    return a && b && a.x === b.x && a.y === b.y;
}

function pathBounds(points) {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const point of points) {
        minX = Math.min(minX, point.x);
        maxX = Math.max(maxX, point.x);
        minY = Math.min(minY, point.y);
        maxY = Math.max(maxY, point.y);
    }
    return { width: maxX - minX, height: maxY - minY };
}

function polygonArea(points) {
    if (points.length < 3) return 0;
    let area = 0;
    for (let i = 0; i < points.length; i++) {
        const next = (i + 1) % points.length;
        area += points[i].x * points[next].y - points[next].x * points[i].y;
    }
    return Math.abs(area) / 2;
}

function isOneVoxelLoop(points) {
    const bounds = pathBounds(points);
    return bounds.width <= 1 && bounds.height <= 1 && polygonArea(points) <= 1;
}

function removeBacktracks(points) {
    const cleaned = [];
    for (const point of points) {
        const last = cleaned[cleaned.length - 1];
        const previous = cleaned[cleaned.length - 2];
        if (samePoint(point, last)) continue;
        if (samePoint(point, previous)) {
            cleaned.pop();
            continue;
        }
        cleaned.push(point);
    }
    return cleaned;
}

function removeOneVoxelLocalLoops(points) {
    const cleaned = [];
    let changed = false;
    for (let i = 0; i < points.length; i++) {
        const loop = points.slice(i, i + 5);
        if (loop.length === 5 && samePoint(loop[0], loop[4]) && isOneVoxelLoop(loop.slice(0, 4))) {
            cleaned.push(loop[0]);
            i += 4;
            changed = true;
            continue;
        }
        cleaned.push(points[i]);
    }
    return { points: cleaned, changed };
}

function cleanPixelArtifacts(points, closed) {
    let cleaned = points;
    if (closed && cleaned.length > 1 && samePoint(cleaned[0], cleaned[cleaned.length - 1])) {
        cleaned = cleaned.slice(0, -1);
    }

    for (let pass = 0; pass < 4; pass++) {
        const beforeLength = cleaned.length;
        cleaned = removeBacktracks(cleaned);
        const local = removeOneVoxelLocalLoops(cleaned);
        cleaned = local.points;
        if (!local.changed && cleaned.length === beforeLength) break;
    }

    return cleaned;
}

function pointKey(x, y) {
    return `${x},${y}`;
}

function parsePointKey(key) {
    const comma = key.indexOf(',');
    return {
        x: Number(key.slice(0, comma)),
        y: Number(key.slice(comma + 1)),
    };
}

function addAdjacency(adjacency, key, edgeIndex) {
    let list = adjacency.get(key);
    if (!list) {
        list = [];
        adjacency.set(key, list);
    }
    list.push(edgeIndex);
}

function getOtherKey(edge, key) {
    return edge.a === key ? edge.b : edge.a;
}

function squaredDistanceToSegment(px, py, ax, ay, bx, by) {
    const dx = bx - ax;
    const dy = by - ay;
    if (dx === 0 && dy === 0) {
        const sx = px - ax;
        const sy = py - ay;
        return sx * sx + sy * sy;
    }
    const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
    const x = ax + t * dx;
    const y = ay + t * dy;
    const sx = px - x;
    const sy = py - y;
    return sx * sx + sy * sy;
}

function simplifyRange(points, start, end, toleranceSq, keep) {
    if (end <= start + 1) return;
    const ax = points[start].x;
    const ay = points[start].y;
    const bx = points[end].x;
    const by = points[end].y;
    let bestIndex = -1;
    let bestDistance = -1;

    for (let i = start + 1; i < end; i++) {
        const distance = squaredDistanceToSegment(points[i].x, points[i].y, ax, ay, bx, by);
        if (distance > bestDistance) {
            bestDistance = distance;
            bestIndex = i;
        }
    }

    if (bestDistance > toleranceSq && bestIndex > start) {
        keep[bestIndex] = 1;
        simplifyRange(points, start, bestIndex, toleranceSq, keep);
        simplifyRange(points, bestIndex, end, toleranceSq, keep);
    }
}

function simplifyPolyline(points, tolerance) {
    if (points.length <= 2 || tolerance <= 0) return points;
    const keep = new Uint8Array(points.length);
    keep[0] = 1;
    keep[points.length - 1] = 1;
    simplifyRange(points, 0, points.length - 1, tolerance * tolerance, keep);
    return points.filter((_, index) => keep[index]);
}

function normalizePath(points, closed, tolerance) {
    if (points.length < 2) return null;
    let normalized = points;
    let isClosed = closed;

    const first = normalized[0];
    const last = normalized[normalized.length - 1];
    if (first.x === last.x && first.y === last.y) {
        isClosed = true;
        normalized = normalized.slice(0, -1);
    }

    normalized = cleanPixelArtifacts(normalized, isClosed);
    if (isClosed && normalized.length >= 3 && isOneVoxelLoop(normalized)) return null;

    if (isClosed && normalized.length > 3) {
        normalized = simplifyPolyline([...normalized, normalized[0]], tolerance).slice(0, -1);
    } else {
        normalized = simplifyPolyline(normalized, tolerance);
    }

    if (normalized.length < 2) return null;
    return {
        closed: isClosed,
        points: normalized.flatMap(point => [point.x, point.y]),
    };
}

function takeNextEdge(adjacency, edges, visited, currentKey) {
    const candidates = adjacency.get(currentKey);
    if (!candidates) return null;
    for (const edgeIndex of candidates) {
        if (!visited[edgeIndex]) return edgeIndex;
    }
    return null;
}

function traceFromEdge(edges, adjacency, visited, edgeIndex, startKey) {
    const firstEdge = edges[edgeIndex];
    const points = [parsePointKey(startKey)];
    let currentKey = startKey;
    let currentEdgeIndex = edgeIndex;
    let closed = false;

    while (currentEdgeIndex !== null && !visited[currentEdgeIndex]) {
        visited[currentEdgeIndex] = 1;
        const edge = edges[currentEdgeIndex];
        const nextKey = getOtherKey(edge, currentKey);
        points.push(parsePointKey(nextKey));
        currentKey = nextKey;

        if (currentKey === startKey && points.length > 2) {
            closed = true;
            break;
        }

        if ((adjacency.get(currentKey)?.length || 0) !== 2) break;

        currentEdgeIndex = takeNextEdge(adjacency, edges, visited, currentKey);
    }

    if (!closed && firstEdge.a !== startKey) {
        points.reverse();
    }

    return { points, closed };
}

function buildLayerPaths(segments, tolerance) {
    if (!segments || segments.length < 4) return [];

    const edges = [];
    const adjacency = new Map();
    for (let i = 0; i < segments.length; i += 4) {
        const a = pointKey(segments[i], segments[i + 1]);
        const b = pointKey(segments[i + 2], segments[i + 3]);
        if (a === b) continue;
        const edgeIndex = edges.length;
        edges.push({ a, b });
        addAdjacency(adjacency, a, edgeIndex);
        addAdjacency(adjacency, b, edgeIndex);
    }

    const visited = new Uint8Array(edges.length);
    const paths = [];

    for (let i = 0; i < edges.length; i++) {
        if (visited[i]) continue;
        const edge = edges[i];
        const startKey = (adjacency.get(edge.a)?.length || 0) === 2 ? edge.b : edge.a;
        const traced = traceFromEdge(edges, adjacency, visited, i, startKey);
        const path = normalizePath(traced.points, traced.closed, tolerance);
        if (path) paths.push(path);
    }

    for (let i = 0; i < edges.length; i++) {
        if (visited[i]) continue;
        const traced = traceFromEdge(edges, adjacency, visited, i, edges[i].a);
        const path = normalizePath(traced.points, true, tolerance);
        if (path) paths.push(path);
    }

    return paths;
}

export function buildContourPathLayers(segmentLayers, options = {}) {
    if (!segmentLayers) return null;
    const layers = options.layers || Object.keys(segmentLayers);
    const tolerance = Math.max(0, Number(options.toleranceAtlas) || 0);
    const cacheKey = [
        layers.join(','),
        `tol=${tolerance.toFixed(3)}`,
        'v4',
    ].join('|');

    let cache = pathCache.get(segmentLayers);
    if (!cache) {
        cache = new Map();
        pathCache.set(segmentLayers, cache);
    }
    if (cache.has(cacheKey)) return cache.get(cacheKey);

    const result = {};
    for (const layer of layers) {
        result[layer] = buildLayerPaths(segmentLayers[layer], tolerance);
    }
    cache.set(cacheKey, result);
    return result;
}
