# SAMCS Coordinate System

> This document is the coordinate truth source. frontend and backend formulas
> must stay mathematically equivalent.

## Coordinate Spaces

| Space | Axes | Unit | Purpose |
| --- | --- | --- | --- |
| Bregma | AP, DV, ML | mm | User controls and displayed coordinates |
| CCF voxel | AP `[0,1319]`, DV `[0,799]`, ML `[0,1139]` | voxel at 10 um | Atlas volume indexing |
| Three.js world | X=AP, Y=-DV, Z=ML | mm-like float | 3D rendering |

## Constants

backend `core/coord.py` and frontend `coords.js` must remain synchronized.

| Constant | Value | Meaning |
| --- | --- | --- |
| `BREGMA_CCF` | `(520.0, 44.0, 570.5)` | Bregma point in CCF voxel space |
| `SCALE_MM` | `(-1.031/100, 0.885/100, 0.952/100)` | anisotropic voxel-to-mm scale |
| `ROTATION_DEG` | `5` | CCF coronal plane offset relative to Bregma |
| `STD_BL_DIST` | `4.1` | standard C57BL/6J Bregma-Lambda distance |
| `AP_SIZE`, `DV_SIZE`, `ML_SIZE` | `1320`, `800`, `1140` | CCF volume dimensions |

## Transform Formulas

### CCF voxel to Bregma mm

```text
t = ccf - BREGMA_CCF
s = t * SCALE_MM * (bl / STD_BL_DIST)
bregma_ap = s.ap * cos(5 deg) - s.dv * sin(5 deg)
bregma_dv = s.ap * sin(5 deg) + s.dv * cos(5 deg)
bregma_ml = s.ml
```

### Bregma mm to CCF voxel

```text
r.ap = ap * cos(-5 deg) - dv * sin(-5 deg)
r.dv = ap * sin(-5 deg) + dv * cos(-5 deg)
r.ml = ml
s = r / (SCALE_MM * (bl / STD_BL_DIST))
ccf = round(s + BREGMA_CCF)
```

## Three.js Mapping

| Bregma | Three.js |
| --- | --- |
| AP | X |
| DV | `-Y` |
| ML | Z |

Example: Bregma `(0, 5, 0)` maps to Three.js `(0, -5, 0)`.

## Probe Direction

Probe direction is defined by `pitch` and `rot`.

| pitch | rot | Direction | Meaning |
| --- | --- | --- | --- |
| `90` | `0` | `(0, 1, 0)` in AP/DV/ML | vertical toward ventral DV |
| `0` | `0` | `(1, 0, 0)` | horizontal AP+ |
| `0` | `90` | `(0, 0, 1)` | horizontal ML+ |

frontend `probe-state.js:computeProbeDirection` and backend
`core/probe_sampling.py:_compute_probe_direction` must match.

## Slice Layout

| Plane | Fixed axis | Image width | Image height |
| --- | --- | --- | --- |
| `coronal` | AP | ML | DV |
| `sagittal` | ML | AP | DV |
| `horizontal` | DV | ML | AP |
| `probe` | probe axis plane | AP/ML projection | DV |

When `pitch=90`, probe-aligned slices should be geometrically close to coronal
slices through the same target.

## Validation Rules

- Coordinate changes must update both backend and frontend formulas.
- `B-L=4.1` is the default CCF v3 alignment.
- backend accepts `bl` in `[3.0, 5.5]`; frontend sliders may expose a narrower range.
- Automated tests in `tests/` check key shape and round-trip invariants.
