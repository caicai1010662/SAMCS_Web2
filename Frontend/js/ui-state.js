// =============================================================================
// ui-state.js — UI 文本显示更新（纯 DOM 操作模块）
//
// 本模块从 app.js 中提取出与 DOM 文本内容更新相关的函数：
//   - 滑块数值显示（#valBL, #valAP, ...）
//   - TargetPoint 坐标显示（#tpAP, #tpML, #tpDV）
//   - ContactPoint 文本显示（#contactPointInfo3d）
//   - 探针越界提示（#regionAcronym3d, #regionFullName3d）
//
// 所有函数仅操作 DOM 元素的 textContent / innerText / style，
// 不涉及坐标计算、网络请求、3D 渲染、Canvas 绘图。
//
// UI 显示规则（不可违背）：
//   - 右侧控制面板不显示 ContactPoint 字段
//   - 右上角脑区信息面板不显示 CCF 坐标
//   - ContactPoint 仅显示 Bregma AP/ML/DV
//
// 依赖: 无外部 JS 模块（纯 DOM 操作）
// =============================================================================

// -----------------------------------------------------------------------------
// 1. 滑块数值显示
// -----------------------------------------------------------------------------

/**
 * 更新单个滑块的数值显示。
 *
 * 滑块 ID 格式为 "sliderXXX"，对应的数值显示元素 ID 为 "valXXX"。
 * 例如 sliderAP → valAP, sliderDepth → valDepth。
 *
 * @param {string} sliderId - 滑块元素 ID，如 "sliderAP"
 * @param {string|number} rawValue - 滑块当前值，由 parseFloat 转为数字后格式化为 3 位小数
 */
export function updateSliderValueDisplay(sliderId, rawValue) {
    const valId = sliderId.replace('slider', 'val');
    const valEl = document.getElementById(valId);
    if (valEl) {
        valEl.innerText = parseFloat(rawValue).toFixed(3);
    }
}

// -----------------------------------------------------------------------------
// 2. TargetPoint 坐标显示
// -----------------------------------------------------------------------------

/**
 * 更新右侧控制面板中 TargetPoint 的 Bregma 毫米坐标显示。
 *
 * 更新 #tpAP / #tpML / #tpDV 三个只读 span，
 * 始终格式化为 3 位小数。
 *
 * @param {number} tpAP - TargetPoint Bregma AP 坐标 (mm)
 * @param {number} tpDV - TargetPoint Bregma DV 坐标 (mm)
 * @param {number} tpML - TargetPoint Bregma ML 坐标 (mm)
 */
export function updateTargetPointDisplay(tpAP, tpDV, tpML) {
    const elAP = document.getElementById('tpAP');
    const elML = document.getElementById('tpML');
    const elDV = document.getElementById('tpDV');
    if (elAP) elAP.textContent = tpAP.toFixed(3);
    if (elML) elML.textContent = tpML.toFixed(3);
    if (elDV) elDV.textContent = tpDV.toFixed(3);
}

// -----------------------------------------------------------------------------
// 3. ContactPoint 文本显示
// -----------------------------------------------------------------------------

/**
 * 更新右上角信息面板中 ContactPoint 的 Bregma 毫米坐标文本。
 *
 * 【重要】仅显示 Bregma AP/ML/DV，不显示 CCF 坐标。
 * 无接触时显示 "ContactPoint: --"。
 *
 * @param {boolean} hasContact - 是否有有效接触点
 * @param {number} ap - 接触点 Bregma AP 坐标 (mm)
 * @param {number} dv - 接触点 Bregma DV 坐标 (mm)
 * @param {number} ml - 接触点 Bregma ML 坐标 (mm)
 */
export function updateContactPointText(hasContact, ap, dv, ml) {
    const el = document.getElementById('contactPointInfo3d');
    if (!el) return;
    if (hasContact) {
        el.textContent = `ContactPoint: AP ${ap.toFixed(3)}  ML ${ml.toFixed(3)}  DV ${dv.toFixed(3)}`;
    } else {
        el.textContent = 'ContactPoint: --';
    }
}

// -----------------------------------------------------------------------------
// 4. 探针越界提示
// -----------------------------------------------------------------------------

/**
 * 当探针 TargetPoint 的 CCF 体素坐标越界时，
 * 在右上角脑区信息面板显示"探针位于脑外"提示。
 *
 * 红色简称 + 灰色引导文字，全称位留空。
 */
export function showProbeOutOfBounds() {
    const acronymEl = document.getElementById('regionAcronym3d');
    const fullNameEl = document.getElementById('regionFullName3d');
    if (acronymEl) {
        acronymEl.innerText = '探针位于脑外';
        acronymEl.style.color = '#f44336';
    }
    if (fullNameEl) {
        fullNameEl.innerText = '拖动滑块移回脑内';
    }
}
