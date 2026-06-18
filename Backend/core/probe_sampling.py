"""Probe trajectory sampling against the annotation volume."""

import math

import numpy as np

from core.coord import AP_SIZE, DV_SIZE, ML_SIZE, bregma_to_ccf

PROBE_MAX_DEPTH_MM = 1.0
PROBE_STEP_MM = 0.01


def sample_probe_areas(annotation_volume, ap: float, ml: float, dv: float,
                       pitch: float = 0, rot: float = 0, bl: float = 4.1):
    """
    Sample brain regions along the probe trajectory.

    Args:
        annotation_volume: Allen CCF annotation volume indexed as [AP, DV, ML].
        ap, ml, dv: Probe tip Bregma coordinates in mm.
        pitch, rot: Probe angles in degrees.
        bl: Bregma-lambda distance in mm.

    Returns:
        {"segments": [...], "insertion_depth": float}
    """
    pitch_rad = math.radians(90 - pitch)
    rot_rad = math.radians(-rot)

    dx_ap = math.sin(rot_rad)
    dy_dv = math.cos(pitch_rad) * math.cos(rot_rad)
    dz_ml = math.sin(pitch_rad) * math.cos(rot_rad)

    depths = np.arange(0, PROBE_MAX_DEPTH_MM + PROBE_STEP_MM, PROBE_STEP_MM)

    samples_ap = ap + dx_ap * depths
    samples_dv = dv + dy_dv * depths
    samples_ml = ml + dz_ml * depths

    ccf_ap, ccf_dv, ccf_ml = bregma_to_ccf(samples_ap, samples_dv, samples_ml, bl)

    valid = (
        (ccf_ap >= 0) & (ccf_ap < AP_SIZE) &
        (ccf_dv >= 0) & (ccf_dv < DV_SIZE) &
        (ccf_ml >= 0) & (ccf_ml < ML_SIZE)
    )
    if not valid.any():
        return {"segments": [], "insertion_depth": 0}

    ccf_ap = ccf_ap[valid]
    ccf_dv = ccf_dv[valid]
    ccf_ml = ccf_ml[valid]
    depths_valid = depths[valid]

    region_ids = annotation_volume[ccf_ap, ccf_dv, ccf_ml].astype(int)

    in_brain = region_ids > 1
    if not in_brain.any():
        return {"segments": [], "insertion_depth": 0}

    brain_depths = depths_valid[in_brain]
    brain_regions = region_ids[in_brain]
    insertion_depth = float(brain_depths[0])

    segments = []
    curr_id = brain_regions[0]
    curr_start = 0.0
    curr_end = 0.0

    for i in range(1, len(brain_regions)):
        rid = brain_regions[i]
        d = round(float(brain_depths[i] - insertion_depth), 3)
        if rid == curr_id:
            curr_end = d
        else:
            segments.append({
                "depth_start": curr_start,
                "depth_end": curr_end,
                "region_id": int(curr_id),
            })
            curr_id = rid
            curr_start = d
            curr_end = d

    segments.append({
        "depth_start": curr_start,
        "depth_end": round(float(brain_depths[-1] - insertion_depth), 3),
        "region_id": int(curr_id),
    })

    return {"segments": segments, "insertion_depth": insertion_depth}
