import { PROBE_AXIS_START_MM, PROBE_AXIS_END_MM } from './coords.js';

const probeAreaStripCanvas = document.getElementById('probeAreaStrip');
const probeAreaStripCtx = probeAreaStripCanvas.getContext('2d');

const AXIS_START = PROBE_AXIS_START_MM;
const AXIS_END = PROBE_AXIS_END_MM;
const AXIS_SPAN = AXIS_END - AXIS_START;
const LABEL_INTERVAL_MM = 0.5;
// 探针杆蓝色 (#0052FF)、引导线红色 (#FF3333)，与 ContactPoint 标记蓝同源
const TIP_COLOR = 'rgb(0, 82, 255)';
const GUIDE_COLOR = 'rgb(255, 51, 51)';
const SCALE_LABEL_FONT = 'bold 15px Consolas, "Microsoft YaHei", sans-serif';
const SCALE_LABEL_COLOR = '#111111';

/** 同步 Canvas 分辨率为设备像素比，返回 CSS 显示尺寸 */
function _ensureDprCanvas(canvas, ctx) {
    const rect = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const w = Math.floor(rect.width * dpr);
    const h = Math.floor(rect.height * dpr);
    const changed = canvas.width !== w || canvas.height !== h;
    if (changed) {
        canvas.width = w;
        canvas.height = h;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    return { width: rect.width, height: rect.height, changed };
}

function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
}

function depthToY(depth, padTop, usableH) {
    return padTop + ((depth - AXIS_START) / AXIS_SPAN) * usableH;
}

function drawScaleTick(ctx, y, stripX, stripW, tickLen) {
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = 2.4;  // 匹配 scale frame 的 2px 视觉权重（含抗锯齿补偿 0.4px）
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(stripX, y);
    ctx.lineTo(stripX + tickLen, y);
    ctx.moveTo(stripX + stripW - tickLen, y);
    ctx.lineTo(stripX + stripW, y);
    ctx.stroke();
    ctx.lineCap = 'butt';
}

function drawKeyLabel(ctx, y, label, x, options = {}) {
    ctx.fillStyle = options.color || SCALE_LABEL_COLOR;
    ctx.font = options.font || SCALE_LABEL_FONT;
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
    if (Math.abs(value - AXIS_END) < 1e-6) return `+${AXIS_END.toFixed(3)}`;
    return value > 0 ? `+${value.toFixed(1)}` : value.toFixed(1);
}

function drawProbeModel(ctx, padTop, usableH, modelX) {
    const tipY = depthToY(0, padTop, usableH);
    const bottomY = padTop + usableH;

    ctx.lineCap = 'butt';
    ctx.strokeStyle = TIP_COLOR;
    ctx.lineWidth = 6;        // 探针杆加粗，与细刻度线形成视觉层次
    ctx.beginPath();
    ctx.moveTo(modelX, padTop);
    ctx.lineTo(modelX, tipY);
    ctx.stroke();

    ctx.strokeStyle = GUIDE_COLOR;
    ctx.lineWidth = 2.4;
    ctx.setLineDash([7, 6]);
    ctx.beginPath();
    ctx.moveTo(modelX, tipY);
    ctx.lineTo(modelX, bottomY);
    ctx.stroke();
    ctx.setLineDash([]);
}

function drawStripScaleFrame(ctx, padTop, usableH, stripX, stripW) {
    const labelX = stripX + stripW + 6;

    ctx.strokeStyle = '#000000';
    ctx.lineWidth = 2;
    ctx.strokeRect(stripX, padTop, stripW, usableH);

    drawKeyLabel(ctx, padTop - 25, 'Unit:mm', stripX + stripW - 10);

    getAxisLabels().forEach(value => {
        const y = depthToY(value, padTop, usableH);
        drawScaleTick(ctx, y, stripX, stripW, 12);
        drawKeyLabel(ctx, y, formatAxisLabel(value), labelX);
    });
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
        if (segH < 5) return;  // 低于 5px 无法容纳可读文字

        const info = brainDict[seg.region_id];
        if (!info || !info.acronym) return;
        // 尽可能用大字号，只在段高不够时才逐级缩小
        if (segH >= 24) {
            ctx.font = 'bold 12px "Microsoft YaHei", sans-serif';
        } else if (segH >= 18) {
            ctx.font = 'bold 11px "Microsoft YaHei", sans-serif';
        } else if (segH >= 13) {
            ctx.font = 'bold 10px "Microsoft YaHei", sans-serif';
        } else if (segH >= 8) {
            ctx.font = 'bold 9px "Microsoft YaHei", sans-serif';
        } else {
            ctx.font = 'bold 8px "Microsoft YaHei", sans-serif';
        }
        ctx.fillText(info.acronym, stripX + stripW / 2, (y0 + y1) / 2);
    });
}

export function drawProbeAreaStripView(brainDict, probeAreaSegments) {
    const canvas = probeAreaStripCanvas;
    const ctx = probeAreaStripCtx;
    const segs = probeAreaSegments.segments;

    const { width, height } = _ensureDprCanvas(canvas, ctx);
    ctx.clearRect(0, 0, width, height);

    // 布局分区（基于 265px 设计宽反推的比例，适应不同窗口尺寸）：
    //   左侧 17% 探针模型 → 中间 24%-71% 为脑区条带 → 右侧留白给刻度标签
    const padTop = Math.max(58, height * 0.065);
    const padBottom = Math.max(42, height * 0.065);
    const modelX = width * 0.17;
    const stripX = width * 0.24;
    const stripW = width * 0.47;
    const usableH = height - padTop - padBottom;

    drawProbeModel(ctx, padTop, usableH, modelX);
    drawRegionSegments(ctx, brainDict, segs, stripX, stripW, padTop, usableH);
    drawStripScaleFrame(ctx, padTop, usableH, stripX, stripW);
    drawRegionLabels(ctx, brainDict, segs, stripX, stripW, padTop, usableH);
}

export function updateProbeAreaStripSizeView(brainDict, probeAreaSegments) {
    const { width, height, changed } = _ensureDprCanvas(probeAreaStripCanvas, probeAreaStripCtx);
    if (width <= 0 || height <= 0 || !changed) return;
    drawProbeAreaStripView(brainDict, probeAreaSegments);
}
