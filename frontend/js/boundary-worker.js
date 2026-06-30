// =============================================================================
// boundary-worker.js  -  Web Worker: 标注邻接边界段检测
//
// 从主线程接收 annotation TypedArray，在后台线程计算相邻脑区边界段，
// 结果通过 Transferable 零拷贝回传。不访问 DOM。
//
// 输入: { annotationData: TypedArray, W: number, H: number, sliceKey: string }
// 输出: { sliceKey: string, segments: Float32Array }
// =============================================================================

function shouldDrawBoundary(a, b) {
    return a !== b && (a > 1 || b > 1);
}

self.onmessage = function (e) {
    const { annotationData, W, H, sliceKey } = e.data;
    const segments = [];

    for (let y = 0; y < H; y++) {
        const rowOffset = y * W;
        for (let x = 0; x < W; x++) {
            const index = rowOffset + x;
            const regionId = annotationData[index];

            if (x < W - 1 && shouldDrawBoundary(regionId, annotationData[index + 1])) {
                segments.push(x + 1, y, x + 1, y + 1);
            }
            if (y < H - 1 && shouldDrawBoundary(regionId, annotationData[index + W])) {
                segments.push(x, y + 1, x + 1, y + 1);
            }
        }
    }

    const result = new Float32Array(segments);
    // Transferable 零拷贝回传
    self.postMessage({ sliceKey, segments: result }, [result.buffer]);
};
