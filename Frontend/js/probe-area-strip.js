// =============================================================================
// probe-area-strip.js — 探针脑区条带 2D Canvas 渲染器
//
// 本模块负责右侧 NTE 风格探针脑区条带的纯绘图工作：
//   - 在 Canvas 上按深度轴绘制脑区彩色分段
//   - 绘制深度刻度线和数字标签（0.0 ~ 2.0 mm）
//   - 在分段内居中绘制脑区缩写标签
//   - 响应窗口缩放时自动调整 Canvas backing store 尺寸
//
// 数据获取与缓存逻辑位于 probe-areas.js 中，
// 本模块仅接收已计算好的 probeAreaSegments 数据进行纯渲染。
//
// 输入:
//   brainDict        — 脑区字典 { id: { acronym, rgb } }
//   probeAreaSegments — { segments: [{depth_start, depth_end, region_id}], insertion_depth }
//
// 画布:
//   DOM #probeAreaStrip Canvas，尺寸由 CSS 控制，
//   backing store 按 devicePixelRatio 自动适配高清屏
//
// 依赖: 无外部 JS 模块（纯 Canvas 2D + DOM 引用）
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
    const w = Math.floor(rect.width * dpr);
    const h = Math.floor(rect.height * dpr);

    // 确保 backing store 尺寸与 CSS 尺寸一致（首次绘制时可能未 resize）
    if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    const width = rect.width;
    const height = rect.height;
    ctx.clearRect(0, 0, width, height);

    if (!segs || segs.length === 0) return;

    // NTE 风格：条带几乎撑满 canvas，仅留少量边距
    const padTop = height * 0.05;
    const padBottom = height * 0.05;

    // 左侧留刻度空间，条带宽度按比例
    const stripX = width * 0.3;
    const stripW = width * 0.60;
    const usableH = height - padTop - padBottom;
    // 固定显示 0→2mm，与红虚线长度一致
    const maxDepth = 2.0;
    const minSeparatorSegmentH = 2;

    // ══ 画脑区色块 ══
    segs.forEach(seg => {
        const y0 = padTop + (seg.depth_start / maxDepth) * usableH;
        const y1 = padTop + (seg.depth_end / maxDepth) * usableH;

        const info = brainDict[seg.region_id];
        let fillStyle = '#808080';
        if (info && info.rgb) {
            fillStyle = `rgb(${info.rgb[0]},${info.rgb[1]},${info.rgb[2]})`;
        }

        ctx.fillStyle = fillStyle;
        ctx.fillRect(stripX, y0, stripW, Math.max(1, y1 - y0));

        // 段间分隔线：极短分段不画白线，避免高频采样抖动形成细密条纹。
        if (seg.depth_start > 0.001 && (y1 - y0) >= minSeparatorSegmentH) {
            ctx.strokeStyle = 'rgba(255,255,255,0.9)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(stripX, y0);
            ctx.lineTo(stripX + stripW, y0);
            ctx.stroke();
        }
    });

    // ══ 顶部蓝线（插入点标记，与探针同色）══
    const yTop = padTop;
    ctx.strokeStyle = '#2266cc';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(stripX, yTop);
    ctx.lineTo(stripX + stripW, yTop);
    ctx.stroke();

    // ══ 深度刻度：竖线在右贴条带，tick 向左伸出 ══
    const tickX = stripX - 5;   // 竖线与条带之间留空
    const tickLen = 7;          // 刻度线向左伸出长度
    const tickInterval = 0.2;
    ctx.font = 'bold 15px "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let d = 0; d <= maxDepth + tickInterval / 2; d += tickInterval) {
        const y = padTop + (d / maxDepth) * usableH;
        if (y > padTop + usableH + 1 || y < padTop - 1) continue;
        // 刻度线：从竖线向左伸出
        ctx.strokeStyle = '#000000';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(tickX - tickLen, y);
        ctx.lineTo(tickX, y);
        ctx.stroke();
        // 数字
        ctx.fillStyle = '#000000';
        ctx.fillText(d.toFixed(1), tickX - tickLen - 2, y);
    }
    // 单位标签（顶部）
    ctx.fillStyle = '#000000';
    ctx.font = 'bold 15px "Microsoft YaHei", sans-serif';
    ctx.fillText('mm', tickX - tickLen + 6, padTop - 16);

    // ══ 刻度竖线 ══
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(tickX, padTop);
    ctx.lineTo(tickX, padTop + usableH);
    ctx.stroke();

    // ══ 脑区缩写标签 ══
    ctx.fillStyle = '#000000';
    ctx.font = 'bold 12px "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    segs.forEach(seg => {
        const y0 = padTop + (seg.depth_start / maxDepth) * usableH;
        const y1 = padTop + (seg.depth_end / maxDepth) * usableH;
        const segH = y1 - y0;
        if (segH < 3) return;
        const info = brainDict[seg.region_id];
        if (!info || !info.acronym) return;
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
