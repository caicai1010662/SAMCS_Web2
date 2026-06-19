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
 * Depth axis: 0 = tip at bottom, maxDepth = along shaft toward dorsal (top).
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

    // NTE 风格：条带几乎撑满 canvas，仅留少量边距
    const padTop = height * 0.05;
    const padBottom = height * 0.05;

    // 左侧留刻度空间，条带宽度按比例
    const stripX = width * 0.3;
    const stripW = width * 0.50;
    const usableH = height - padTop - padBottom;
    const maxDepth = segs[segs.length - 1].depth_end;
    if (maxDepth <= 0) return;

    // ══ 画脑区色块 ══
    segs.forEach(seg => {
        const y0 = padTop + (1 - seg.depth_start / maxDepth) * usableH;
        const y1 = padTop + (1 - seg.depth_end / maxDepth) * usableH;

        const info = brainDict[seg.region_id];
        let fillStyle = '#808080';
        if (info && info.rgb) {
            fillStyle = `rgb(${info.rgb[0]},${info.rgb[1]},${info.rgb[2]})`;
        }

        ctx.fillStyle = fillStyle;
        // y 轴反转后 y1 < y0，以较小值为起点、差值为高度
        const segY = Math.min(y0, y1);
        const segH = Math.max(1, Math.abs(y1 - y0));
        ctx.fillRect(stripX, segY, stripW, segH);

        // 段间分隔线
        if (seg.depth_start > 0.001) {
            ctx.strokeStyle = 'rgba(255,255,255,0.9)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(stripX, y0);
            ctx.lineTo(stripX + stripW, y0);
            ctx.stroke();
        }
    });

    // ══ 底部红线（针尖/插入点标记）══
    const yTip = padTop + usableH;
    ctx.strokeStyle = '#ff3333';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(stripX, yTip);
    ctx.lineTo(stripX + stripW, yTip);
    ctx.stroke();

    // ══ 深度刻度：每 0.2mm 一个 tick ══
    const tickInterval = 0.2;
    ctx.fillStyle = '#000000';
    ctx.font = 'bold 15px "Consolas", monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let d = 0; d <= maxDepth + tickInterval / 2; d += tickInterval) {
        const y = padTop + (1 - d / maxDepth) * usableH;
        if (y > padTop + usableH + 1 || y < padTop - 1) continue;
        // 刻度线
        ctx.strokeStyle = '#000000';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(stripX - 6, y);
        ctx.lineTo(stripX, y);
        ctx.stroke();
        // 数字
        ctx.fillText(d.toFixed(1), stripX - 8, y);
    }

    // ══ 脑区缩写标签（居中描边）══
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 9px "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    segs.forEach(seg => {
        const y0 = padTop + (1 - seg.depth_start / maxDepth) * usableH;
        const y1 = padTop + (1 - seg.depth_end / maxDepth) * usableH;
        const segH = y1 - y0;
        if (segH < 14) return;
        const info = brainDict[seg.region_id];
        if (!info || !info.acronym) return;
        ctx.strokeStyle = 'rgba(0,0,0,0.5)';
        ctx.lineWidth = 2;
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
