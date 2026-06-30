# SAMCS Web Architecture

> Updated: 2026-06-30  
> Audience: developers maintaining scientific behavior, caching, and UI flow.

## Overview

```text
Browser (Three.js + Canvas 2D)
  |
  | HTTP localhost:8000
  v
FastAPI
  |
  +-- routes/static.py
  +-- routes/slices.py
  +-- routes/regions.py
        |
        v
    core/coord.py
    core/probe_sampling.py
    core/slice_rendering.py
    core/volumes.py
    core/config.py
```

The backend owns atlas sampling and coordinate transforms. The frontend owns
interaction, visualization, and UI-only overlays such as labels.

## backend Responsibilities

| Module | Responsibility |
| --- | --- |
| `main.py` | FastAPI app, middleware, static route registration, delayed atlas bootstrap |
| `core/config.py` | Paths, host, and port configuration |
| `core/volumes.py` | Atlas volume loading |
| `core/coord.py` | Bregma/CCF transforms, slice grids, nearest-neighbor sampling |
| `core/probe_sampling.py` | Probe-axis region sampling and surface ContactPoint search |
| `core/slice_rendering.py` | Literal RGBA rendering and label component metadata |
| `routes/slices.py` | Slice APIs and in-memory slice artifact cache |
| `routes/regions.py` | Voxel, probe area, and surface contact APIs |

Routes should validate parameters, call `core`, and return data. Scientific
algorithms belong in `core`, not in route handlers.

## frontend Responsibilities

```text
app.js
  +-- probe-state.js
  +-- ui-state.js
  +-- coords.js
  +-- data-fetch.js
  |     +-- cache.js
  +-- collision-detect.js
  +-- probe-areas.js
  |     +-- probe-area-strip.js
  +-- slice-2d.js
  |     +-- slice-labels.js
  |     +-- slice-viewport.js
  +-- slice-3d.js
  +-- brain-model.js
  +-- probe-model.js
  +-- three-scene.js
```

frontend modules use ES modules. Data fetchers should use LRU caches and abort
stale requests so rapid dragging cannot apply old responses over new state.

## Cache Ownership

All caches are runtime memory caches only. No cache is persisted to disk,
IndexedDB, Service Worker storage, or localStorage.

| Cache | Owner | Contents | Key principle |
| --- | --- | --- | --- |
| Slice data cache | `data-fetch.js` | `sliceEntry` with gray and annotation typed arrays | exact plane/coordinates/mode |
| Slice enhancement cache | `data-fetch.js` | rendered RGBA and label components stored on `sliceEntry` | derived from same annotation slice |
| Label layout cache | `slice-labels.js` | accepted label rectangles | WeakMap keyed by annotation typed array plus mode/focus/scale |
| Voxel cache | `data-fetch.js` | `/get_voxel` region IDs | exact CCF voxel key |
| Probe areas cache | `probe-areas.js` | `/get_probe_areas` JSON | probe axis and sampling range |
| Contact cache | `collision-detect.js` | `/get_surface_contact` JSON | probe axis, not depth |
| Slice artifact cache | `routes/slices.py` | backend raw slices, rendered RGBA, components | artifact kind is part of key |

`sliceEntry` is the frontend container for slice-derived data:

- `gray`
- `annotation`
- `rgba`
- `rgbaMode`
- `labelComponents`
- `derived` metadata flags

Labels and boundaries must derive from `annotation`; they must not infer or
invent spatial structure from rendered colors.

## Scientific Invariants

- Annotation rendering uses Allen region colors without smoothing or darkening.
- Boundary drawing is raw annotation adjacency in the frontend.
- Labels are UI annotations only; they never change annotation or boundaries.
- Label placement must stay inside the same connected component.
- Probe and slice coordinates must follow `docs/coordinate_system.md`.
- API behavior must follow `docs/api.md`.

## Main Interaction Flow

```text
slider input
  -> readProbeSliders()
  -> computeProbeState()
  -> updateProbePose()
  -> updateCollisionDetection()
  -> fetchProbeAreas()
  -> loadSliceData()
  -> drawSliceForPlane()
  -> updateRegionInfo()
```

ContactPoint, probe areas, and slice loading are independent enough that a
failure in one should not block the others.

## Validation

Run `scripts/check.ps1` before merging behavior changes. It includes syntax,
encoding, truth-source document, and pytest scientific baseline checks.
