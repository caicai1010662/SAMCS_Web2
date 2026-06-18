// =============================================================================
// probe-area-strip.js - Probe brain-area strip canvas renderer
//
// DOM/canvas drawing for the right-side NTE-style probe area strip.
// Data fetching and cache logic stay in probe-areas.js.
// =============================================================================

const probeAreaStripCanvas = document.getElementById('probeAreaStrip');
const probeAreaStripCtx = probeAreaStripCanvas.getContext('2d');

/**
 * Draw the 2D brain-area strip.
 * Depth axis: 0 = insertion point (top), maxDepth = deepest point (bottom).
 */
export function drawProbeAreaStripView(brainDict, probeAreaSegments) {
    const canvas = probeAreaStripCanvas;
    const ctx = probeAreaStripCtx;
    const segs = probeAreaSegments.segments;

    const rect = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const width = rect.width || canvas.width / dpr;
    const height = rect.height || canvas.height / dpr;

    ctx.clearRect(0, 0, width, height);

    if (!segs || segs.length === 0) return;

    // 条带占画布中间 70%，上下各留 15% 空白
    const padTop = height * 0.15;
    const padBottom = height * 0.15;
    const stripX = 40;
    const stripW = Math.max(40, Math.min(58, width - stripX - 14));
    const usableH = Math.max(40, height * 0.70);
    const maxDepth = segs[segs.length - 1].depth_end;
    if (maxDepth <= 0) return;

    segs.forEach(seg => {
        const y0 = padTop + (seg.depth_start / maxDepth) * usableH;
        const y1 = padTop + (seg.depth_end / maxDepth) * usableH;

        const info = brainDict[seg.region_id];
        let fillStyle = '#808080';
        if (info && info.rgb) {
            fillStyle = `rgb(${info.rgb[0]},${info.rgb[1]},${info.rgb[2]})`;
        }

        ctx.fillStyle = fillStyle;
        ctx.fillRect(stripX, y0, stripW, y1 - y0);

        if (seg.depth_start > 0) {
            ctx.strokeStyle = 'rgba(255,255,255,0.85)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(stripX, y0);
            ctx.lineTo(stripX + stripW, y0);
            ctx.stroke();
        }
    });

    ctx.strokeStyle = '#ff3333';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(stripX, padTop);
    ctx.lineTo(stripX + stripW, padTop);
    ctx.stroke();

    ctx.fillStyle = '#555';
    ctx.font = '9px "Consolas", monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    const tickInterval = maxDepth > 0.6 ? 0.2 : 0.1;
    for (let d = 0; d <= maxDepth + tickInterval / 2; d += tickInterval) {
        const y = padTop + (d / maxDepth) * usableH;
        if (y > padTop + usableH + 1) continue;
        ctx.strokeStyle = '#999';
        ctx.lineWidth = 0.5;
        ctx.beginPath();
        ctx.moveTo(stripX - 3, y);
        ctx.lineTo(stripX, y);
        ctx.stroke();
        ctx.fillText(d.toFixed(1), stripX - 5, y);
    }

    ctx.fillStyle = '#fff';
    ctx.font = 'bold 10px "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    segs.forEach(seg => {
        const y0 = padTop + (seg.depth_start / maxDepth) * usableH;
        const y1 = padTop + (seg.depth_end / maxDepth) * usableH;
        const segH = y1 - y0;
        if (segH < 12) return;
        const info = brainDict[seg.region_id];
        if (!info || !info.acronym) return;
        ctx.strokeStyle = 'rgba(0,0,0,0.5)';
        ctx.lineWidth = 2.5;
        ctx.strokeText(info.acronym, stripX + stripW / 2, (y0 + y1) / 2);
        ctx.fillText(info.acronym, stripX + stripW / 2, (y0 + y1) / 2);
    });
}

/**
 * Resize the canvas backing store to CSS size * devicePixelRatio.
 */
export function updateProbeAreaStripSizeView(brainDict, probeAreaSegments) {
    const rect = probeAreaStripCanvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const dpr = window.devicePixelRatio || 1;
    const w = Math.floor(rect.width * dpr);
    const h = Math.floor(rect.height * dpr);
    if (probeAreaStripCanvas.width !== w || probeAreaStripCanvas.height !== h) {
        probeAreaStripCanvas.width = w;
        probeAreaStripCanvas.height = h;
        probeAreaStripCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
        drawProbeAreaStripView(brainDict, probeAreaSegments);
    }
}
