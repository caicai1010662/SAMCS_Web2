// =============================================================================
// probe-input-state.js - source of truth for probe parameters
//
// Manual mode reads editable numeric inputs. External mode stores values
// received from an upper computer/SDK and never lets HTML control ranges clamp the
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
let hasExternalProbeInput = false;
let onProbeInputChange = null;
let onProbeInputModeChange = null;

function finiteOrFallback(value, fallback) {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
}

function readSliderNumber(sliderId, fallback) {
    const el = document.getElementById(sliderId);
    return finiteOrFallback(el ? el.value : NaN, fallback);
}

function syncControlsFromState(state) {
    Object.entries(FIELD_TO_SLIDER).forEach(([field, sliderId]) => {
        const value = finiteOrFallback(state[field], DEFAULT_PROBE_INPUT[field]);
        const input = document.getElementById(sliderId);
        if (input) {
            input.value = value.toFixed(3);
            input.readOnly = externalInputActive;
            input.title = externalInputActive ? `External value: ${value.toFixed(3)}` : '';
        }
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

export function setProbeInputModeChangeCallback(callback) {
    onProbeInputModeChange = typeof callback === 'function' ? callback : null;
}

function notifyProbeInputChange() {
    if (onProbeInputChange) onProbeInputChange(readProbeInputState());
}

function notifyProbeInputModeChange() {
    if (onProbeInputModeChange) onProbeInputModeChange(externalInputActive ? 'external' : 'manual');
}

function setMode(nextExternalActive) {
    const changed = externalInputActive !== nextExternalActive;
    externalInputActive = nextExternalActive;
    syncControlsFromState(readProbeInputState());
    if (changed) notifyProbeInputModeChange();
}

export function setExternalProbeInput(values = {}) {
    const wasExternal = externalInputActive;
    externalInputActive = true;
    hasExternalProbeInput = true;
    externalProbeInput = {
        ...externalProbeInput,
        ...Object.fromEntries(
            Object.keys(FIELD_TO_SLIDER)
                .filter(field => values[field] !== undefined)
                .map(field => [field, finiteOrFallback(values[field], externalProbeInput[field])]),
        ),
    };
    syncControlsFromState(externalProbeInput);
    if (!wasExternal) notifyProbeInputModeChange();
    notifyProbeInputChange();
}

export function setExternalProbePose(values = {}) {
    setExternalProbeInput(values);
}

export function setExternalDepth(depth) {
    setExternalProbeInput({ depth });
}

export function clearExternalProbeInput() {
    setMode(false);
    notifyProbeInputChange();
}

export function handleManualProbeInput(sliderId, rawValue) {
    if (externalInputActive) setMode(false);
    const value = finiteOrFallback(rawValue, 0);
    const input = document.getElementById(sliderId);
    if (input && rawValue !== '') input.title = `Manual value: ${value.toFixed(3)}`;
}

export function setManualProbeInputMode() {
    clearExternalProbeInput();
}

export function setExternalProbeInputMode() {
    if (!hasExternalProbeInput) {
        externalProbeInput = readManualProbeInput();
    }
    setMode(true);
    notifyProbeInputChange();
}

export function toggleProbeInputMode() {
    if (externalInputActive) setManualProbeInputMode();
    else setExternalProbeInputMode();
}

export function installProbeInputDebugApi() {
    window.SAMCSProbeInput = {
        setState: setExternalProbeInput,
        setPose: setExternalProbePose,
        setDepth: setExternalDepth,
        setManual: setManualProbeInputMode,
        setExternal: setExternalProbeInputMode,
        toggleMode: toggleProbeInputMode,
        clearExternal: clearExternalProbeInput,
        read: readProbeInputState,
        isExternal: isExternalProbeInputActive,
    };
}
