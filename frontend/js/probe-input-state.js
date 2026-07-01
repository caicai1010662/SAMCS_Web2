// =============================================================================
// probe-input-state.js - source of truth for probe parameters
//
// Manual mode reads the existing range sliders. External mode stores values
// received from an upper computer/SDK and never lets slider min/max clamp the
// values used for kinematics.
// =============================================================================

const FIELD_TO_SLIDER = {
    bl: 'sliderBL',
    ap: 'sliderAP',
    ml: 'sliderML',
    dv: 'sliderDV',
    pitch: 'sliderPitch',
    rot: 'sliderRot',
    depth: 'sliderDepth',
};

const DEFAULT_PROBE_INPUT = {
    bl: 4.1,
    ap: 0,
    ml: 0,
    dv: 0,
    pitch: 90,
    rot: 0,
    depth: 0,
};

let externalInputActive = false;
let externalProbeInput = { ...DEFAULT_PROBE_INPUT };
let onProbeInputChange = null;

function finiteOrFallback(value, fallback) {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
}

function readSliderNumber(sliderId, fallback) {
    const el = document.getElementById(sliderId);
    return finiteOrFallback(el ? el.value : NaN, fallback);
}

function valueElementForSlider(sliderId) {
    return document.getElementById(sliderId.replace('slider', 'val'));
}

function clampToSliderRange(slider, value) {
    const min = Number(slider.min);
    const max = Number(slider.max);
    let clamped = value;
    if (Number.isFinite(min)) clamped = Math.max(min, clamped);
    if (Number.isFinite(max)) clamped = Math.min(max, clamped);
    return clamped;
}

function syncControlsFromState(state) {
    Object.entries(FIELD_TO_SLIDER).forEach(([field, sliderId]) => {
        const value = finiteOrFallback(state[field], DEFAULT_PROBE_INPUT[field]);
        const slider = document.getElementById(sliderId);
        if (slider) {
            slider.value = String(clampToSliderRange(slider, value));
            slider.title = externalInputActive ? `External value: ${value.toFixed(3)}` : '';
        }
        const valueEl = valueElementForSlider(sliderId);
        if (valueEl) valueEl.textContent = value.toFixed(3);
    });
}

export function readManualProbeInput() {
    return {
        bl: readSliderNumber('sliderBL', DEFAULT_PROBE_INPUT.bl),
        ap: readSliderNumber('sliderAP', DEFAULT_PROBE_INPUT.ap),
        ml: readSliderNumber('sliderML', DEFAULT_PROBE_INPUT.ml),
        dv: readSliderNumber('sliderDV', DEFAULT_PROBE_INPUT.dv),
        pitch: readSliderNumber('sliderPitch', DEFAULT_PROBE_INPUT.pitch),
        rot: readSliderNumber('sliderRot', DEFAULT_PROBE_INPUT.rot),
        depth: readSliderNumber('sliderDepth', DEFAULT_PROBE_INPUT.depth),
    };
}

export function readProbeInputState() {
    return externalInputActive ? { ...externalProbeInput } : readManualProbeInput();
}

export function isExternalProbeInputActive() {
    return externalInputActive;
}

export function setProbeInputChangeCallback(callback) {
    onProbeInputChange = typeof callback === 'function' ? callback : null;
}

function notifyProbeInputChange() {
    if (onProbeInputChange) onProbeInputChange(readProbeInputState());
}

export function setExternalProbeInput(values = {}) {
    externalInputActive = true;
    externalProbeInput = {
        ...externalProbeInput,
        ...Object.fromEntries(
            Object.keys(FIELD_TO_SLIDER)
                .filter(field => values[field] !== undefined)
                .map(field => [field, finiteOrFallback(values[field], externalProbeInput[field])]),
        ),
    };
    syncControlsFromState(externalProbeInput);
    notifyProbeInputChange();
}

export function setExternalProbePose(values = {}) {
    setExternalProbeInput(values);
}

export function setExternalDepth(depth) {
    setExternalProbeInput({ depth });
}

export function clearExternalProbeInput() {
    externalInputActive = false;
    syncControlsFromState(readManualProbeInput());
    notifyProbeInputChange();
}

export function handleManualProbeInput(sliderId, rawValue) {
    externalInputActive = false;
    const valueEl = valueElementForSlider(sliderId);
    const value = finiteOrFallback(rawValue, 0);
    if (valueEl) valueEl.textContent = value.toFixed(3);
}

export function installProbeInputDebugApi() {
    window.SAMCSProbeInput = {
        setState: setExternalProbeInput,
        setPose: setExternalProbePose,
        setDepth: setExternalDepth,
        clearExternal: clearExternalProbeInput,
        read: readProbeInputState,
        isExternal: isExternalProbeInputActive,
    };
}
