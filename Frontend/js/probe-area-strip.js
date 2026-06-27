import { PROBE_AXIS_START_MM, PROBE_AXIS_END_MM } from './coords.js';

const probeAreaStripCanvas = document.getElementById('probeAreaStrip');
const probeAreaStripCtx = probeAreaStripCanvas.getContext('2d');

const AXIS_START = PROBE_AXIS_START_MM;
const AXIS_END = PROBE_AXIS_END_MM;
const AXIS_SPAN = AXIS_END - AXIS_START;
const LABEL_INTERVAL_MM = 0.5;
const TIP_COLOR = 'rgba(0,82,255,0.82)';
const GUIDE_COLOR = 'rgba(255,51,51,0.68)';

function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
}

function depthToY(depth, padTop, usableH) {
    return padTop + ((depth - AXIS_START) / AXIS_SPAN) * usableH;
}

function drawProbeTick(ctx, y, axisX, tickLen, color = 'rgba(20,20,20,0.38)') {
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(axisX + 6, y);
    ctx.lineTo(axisX + 6 + tickLen, y);
    ctx.stroke();
}

function drawKeyLabel(ctx, y, label, x, options = {}) {
    ctx.fillStyle = options.color || '#111111';
    ctx.font = options.font || 'bold 13px "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, x, y);
}

function getAxisLabels() {
    const labels = [AXIS_START];
    let value = Math.ceil(AXIS_START / LABEL_INTERVAL_MM) * LABEL_INTERVAL_MM;
    while (value <= AXIS_END + 1e-6) {
        if (Math.abs(value - AXIS_START) > 0.02 && Math.abs(value - AXIS_END) > 0.02) {
            labels.push(Math.abs(value) < 1e-6 ? 0 : Number(value.toFixed(3)));
        }
        value += LABEL_INTERVAL_MM;
    }
    labels.push(AXIS_END);
    return labels;
}

function formatAxisLabel(value) {
    if (Math.abs(value) < 1e-6) return '0';
    if (Math.abs(value - AXIS_START) < 1e-6) return AXIS_START.toFixed(3);
    if (Math.abs(value - AXIS_END) < 1e-6) return `+${AXIS_END.toFixed(3)}mm`;
    return value > 0 ? `+${value.toFixed(1)}` : value.toFixed(1);
}

function drawProbeScale(ctx, padTop, usableH, axisX) {
    const tipY = depthToY(0, padTop, usableH);
    const bottomY = padTop + usableH;
    const labelX = axisX + 20;

    ctx.lineCap = 'round';
    ctx.strokeStyle = TIP_COLOR;
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(axisX, padTop);
    ctx.lineTo(axisX, tipY);
    ctx.stroke();

    ctx.strokeStyle = GUIDE_COLOR;
    ctx.lineWidth = 2.4;
    ctx.setLineDash([7, 6]);
    ctx.beginPath();
    ctx.moveTo(axisX, tipY);
    ctx.lineTo(axisX, bottomY);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.lineCap = 'butt';

    drawKeyLabel(ctx, padTop - 28, 'mm', axisX - 8, { font: 'bold 14px "Microsoft YaHei", sans-serif' });

    ctx.fillStyle = TIP_COLOR;
    ctx.beginPath();
    ctx.arc(axisX, tipY, 4.5, 0, Math.PI * 2);
    ctx.fill();

    getAxisLabels().forEach(value => {
        const y = depthToY(value, padTop, usableH);
        const isTip = Math.abs(value) < 1e-6;
        const isEnd = Math.abs(value - AXIS_START) < 1e-6 || Math.abs(value - AXIS_END) < 1e-6;
        const tickColor = isTip ? TIP_COLOR : (value > 0 ? GUIDE_COLOR : 'rgba(0,82,255,0.55)');
        drawProbeTick(ctx, y, axisX, isEnd || isTip ? 9 : 6, tickColor);
        drawKeyLabel(ctx, y, formatAxisLabel(value), labelX, {
            color: isTip ? TIP_COLOR : '#111111',
            font: isEnd || isTip ? 'bold 12px "Microsoft YaHei", sans-serif' : 'bold 10px "Microsoft YaHei", sans-serif',
        });
    });

    ctx.strokeStyle = 'rgba(20,20,20,0.22)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(axisX - 8, padTop);
    ctx.lineTo(axisX + 8, padTop);
    ctx.moveTo(axisX - 8, bottomY);
    ctx.lineTo(axisX + 8, bottomY);
    ctx.stroke();
}

function drawTipConnector(ctx, padTop, usableH, axisX, stripX, stripW) {
    const tipY = depthToY(0, padTop, usableH);
    ctx.fillStyle = TIP_COLOR;
    ctx.beginPath();
    ctx.moveTo(stripX + stripW + 5, tipY);
    ctx.lineTo(stripX + stripW + 13, tipY - 5);
    ctx.lineTo(stripX + stripW + 13, tipY + 5);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = GUIDE_COLOR;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(stripX + stripW + 2, tipY);
    ctx.lineTo(axisX - 4, tipY);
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
    const stripW = width * 0.46;
    const stripX = width * 0.10;
    const usableH = height - padTop - padBottom;
    const axisX = stripX + stripW + 22;

    drawRegionSegments(ctx, brainDict, segs, stripX, stripW, padTop, usableH);
    drawTipConnector(ctx, padTop, usableH, axisX, stripX, stripW);
    drawProbeScale(ctx, padTop, usableH, axisX);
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
