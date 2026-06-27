import { PROBE_AXIS_START_MM, PROBE_AXIS_END_MM } from './coords.js';

const probeAreaStripCanvas = document.getElementById('probeAreaStrip');
const probeAreaStripCtx = probeAreaStripCanvas.getContext('2d');

const AXIS_START = PROBE_AXIS_START_MM;
const AXIS_END = PROBE_AXIS_END_MM;
const AXIS_SPAN = AXIS_END - AXIS_START;
const TICK_INTERVAL_MM = 0.2;
const TIP_COLOR = 'rgba(0,82,255,0.82)';
const GUIDE_COLOR = 'rgba(255,51,51,0.68)';

function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
}

function depthToY(depth, padTop, usableH) {
    return padTop + ((depth - AXIS_START) / AXIS_SPAN) * usableH;
}

function drawGuideTick(ctx, y, tickX, tickLen) {
    ctx.strokeStyle = 'rgba(20,20,20,0.22)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(tickX, y);
    ctx.lineTo(tickX + tickLen, y);
    ctx.stroke();
}

function drawKeyLabel(ctx, y, label, x, options = {}) {
    ctx.fillStyle = options.color || '#111111';
    ctx.font = options.font || 'bold 13px "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, x, y);
}

function drawAxis(ctx, padTop, usableH, axisX, stripX, stripW) {
    const firstTick = Math.ceil(AXIS_START / TICK_INTERVAL_MM) * TICK_INTERVAL_MM;
    for (let d = firstTick; d <= AXIS_END + TICK_INTERVAL_MM / 2; d += TICK_INTERVAL_MM) {
        if (Math.abs(d) < 1e-6 || Math.abs(d - AXIS_START) < 0.05 || Math.abs(d - AXIS_END) < 0.05) {
            continue;
        }
        const y = depthToY(d, padTop, usableH);
        if (y > padTop + usableH + 1 || y < padTop - 1) continue;
        drawGuideTick(ctx, y, axisX, Math.abs(d % 1) < 1e-6 ? 7 : 4);
    }

    ctx.strokeStyle = 'rgba(20,20,20,0.42)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(axisX, padTop);
    ctx.lineTo(axisX, padTop + usableH);
    ctx.stroke();

    const tipY = depthToY(0, padTop, usableH);
    const labelX = axisX + 10;

    drawKeyLabel(ctx, padTop - 28, 'mm', labelX, { font: 'bold 14px "Microsoft YaHei", sans-serif' });
    drawKeyLabel(ctx, padTop, AXIS_START.toFixed(3), labelX);
    drawKeyLabel(ctx, tipY, '0', labelX, { color: TIP_COLOR, font: 'bold 14px "Microsoft YaHei", sans-serif' });
    drawKeyLabel(ctx, padTop + usableH, `+${AXIS_END.toFixed(3)}`, labelX);

    ctx.fillStyle = TIP_COLOR;
    ctx.beginPath();
    ctx.moveTo(axisX - 2, tipY);
    ctx.lineTo(axisX - 9, tipY - 5);
    ctx.lineTo(axisX - 9, tipY + 5);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = GUIDE_COLOR;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(axisX - 8, tipY);
    ctx.lineTo(axisX - 1, tipY);
    ctx.stroke();
}

function drawRegionSegments(ctx, brainDict, segs, stripX, stripW, padTop, usableH) {
    const minSeparatorSegmentH = 2;

    (segs || []).forEach(seg => {
        const start = clamp(seg.depth_start, AXIS_START, AXIS_END);
        const end = clamp(seg.depth_end, AXIS_START, AXIS_END);
        const y0 = depthToY(start, padTop, usableH);
        const y1 = depthToY(end, padTop, usableH);
        if (y1 <= y0) return;

        const info = brainDict[seg.region_id];
        let fillStyle = '#808080';
        if (info && info.rgb) {
            fillStyle = `rgb(${info.rgb[0]},${info.rgb[1]},${info.rgb[2]})`;
        }

        ctx.fillStyle = fillStyle;
        ctx.fillRect(stripX, y0, stripW, Math.max(1, y1 - y0));

        if (seg.depth_start > AXIS_START + 0.001 && (y1 - y0) >= minSeparatorSegmentH) {
            ctx.strokeStyle = 'rgba(255,255,255,0.9)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(stripX, y0);
            ctx.lineTo(stripX + stripW, y0);
            ctx.stroke();
        }
    });
}

function drawRegionLabels(ctx, brainDict, segs, stripX, stripW, padTop, usableH) {
    ctx.fillStyle = '#000000';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    (segs || []).forEach(seg => {
        const start = clamp(seg.depth_start, AXIS_START, AXIS_END);
        const end = clamp(seg.depth_end, AXIS_START, AXIS_END);
        const y0 = depthToY(start, padTop, usableH);
        const y1 = depthToY(end, padTop, usableH);
        const segH = y1 - y0;
        if (segH < 13) return;

        const info = brainDict[seg.region_id];
        if (!info || !info.acronym) return;
        ctx.font = segH < 24 ? 'bold 10px "Microsoft YaHei", sans-serif' : 'bold 12px "Microsoft YaHei", sans-serif';
        ctx.fillText(info.acronym, stripX + stripW / 2, (y0 + y1) / 2);
    });
}

export function drawProbeAreaStripView(brainDict, probeAreaSegments) {
    const canvas = probeAreaStripCanvas;
    const ctx = probeAreaStripCtx;
    const segs = probeAreaSegments.segments;

    const rect = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const w = Math.floor(rect.width * dpr);
    const h = Math.floor(rect.height * dpr);

    if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    const width = rect.width;
    const height = rect.height;
    ctx.clearRect(0, 0, width, height);

    const padTop = Math.max(58, height * 0.065);
    const padBottom = Math.max(42, height * 0.065);
    const stripW = width * 0.54;
    const stripX = width * 0.13;
    const usableH = height - padTop - padBottom;
    const axisX = stripX + stripW + 12;

    drawRegionSegments(ctx, brainDict, segs, stripX, stripW, padTop, usableH);
    drawAxis(ctx, padTop, usableH, axisX, stripX, stripW);
    drawRegionLabels(ctx, brainDict, segs, stripX, stripW, padTop, usableH);
}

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
