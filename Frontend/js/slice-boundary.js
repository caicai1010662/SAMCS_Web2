// =============================================================================
// slice-boundary.js - 2D annotation boundary helpers
//
// Pure image-data utilities used by slice-2d.js. Keep this module DOM-free.
// =============================================================================

function blendPixel(imgData, pixelIndex, rgb, alpha) {
    const idx = pixelIndex * 4;
    const inv = 1 - alpha;
    imgData.data[idx] = imgData.data[idx] * inv + rgb[0] * alpha;
    imgData.data[idx + 1] = imgData.data[idx + 1] * inv + rgb[1] * alpha;
    imgData.data[idx + 2] = imgData.data[idx + 2] * inv + rgb[2] * alpha;
}

export function buildBoundaryMask8(annotationData, W, H) {
    const total = annotationData.length;
    const boundaryMask = new Uint8Array(total);

    for (let i = 0; i < total; i++) {
        const ri = annotationData[i];
        if (ri <= 1) continue;

        const x = i % W;
        const y = (i / W) | 0;
        let isBoundary = false;

        for (let dy = -1; dy <= 1 && !isBoundary; dy++) {
            const ny = y + dy;
            if (ny < 0 || ny >= H) continue;
            for (let dx = -1; dx <= 1; dx++) {
                if (dx === 0 && dy === 0) continue;
                const nx = x + dx;
                if (nx < 0 || nx >= W) continue;
                if (annotationData[ny * W + nx] !== ri) {
                    isBoundary = true;
                    break;
                }
            }
        }

        if (isBoundary) boundaryMask[i] = 1;
    }

    return boundaryMask;
}

export function drawDilatedBoundary(imgData, boundaryMask, W, H, radius, rgb, alpha) {
    const radiusSq = radius * radius;
    const total = boundaryMask.length;

    for (let i = 0; i < total; i++) {
        if (!boundaryMask[i]) continue;

        const x = i % W;
        const y = (i / W) | 0;
        for (let dy = -radius; dy <= radius; dy++) {
            const ny = y + dy;
            if (ny < 0 || ny >= H) continue;
            for (let dx = -radius; dx <= radius; dx++) {
                if (dx * dx + dy * dy > radiusSq) continue;
                const nx = x + dx;
                if (nx < 0 || nx >= W) continue;
                blendPixel(imgData, ny * W + nx, rgb, alpha);
            }
        }
    }
}
