# SAMCS Web - AI Coding Guide

This document is for Claude Code and other AI coding assistants. Read it before making changes.

The project contains Chinese comments and UI text. Encoding safety is mandatory.

## Mandatory Encoding Rules

All text source files in this repository must be saved as **UTF-8 without BOM** unless an existing tool explicitly requires another encoding.

Text source files include:

- `*.py`
- `*.js`
- `*.html`
- `*.css`
- `*.md`
- `*.txt`
- `*.csv`

Before editing files that contain Chinese text:

1. Confirm the file can be decoded as UTF-8.
2. If the displayed text looks like mojibake, for example `鈥`, `灏`, `鑴`, `锛`, `涓`, do not continue normal edits.
3. Restore the file from git or reconstruct it from a known-good source before making functional changes.
4. Never save a mojibake file back to disk.

On Windows PowerShell:

- Prefer tools that preserve UTF-8.
- Avoid using ad-hoc `Get-Content | Set-Content` rewrites on files with Chinese text unless encoding is explicitly controlled.
- Avoid bulk rewrites of HTML, JS, CSS, Python, or Markdown files just to make a small change.
- When a small edit is needed, patch only the changed lines.

Recommended verification commands:

```powershell
python -m py_compile Backend\main.py
node --check Frontend\js\app.js
node --check Frontend\js\collision-detect.js
node --check Frontend\js\slice-2d.js
git diff --check
```

Quick mojibake scan:

```powershell
rg "鈥|灏|鑴|锛|涓|鎺|鍚|绔|鏂|闈|姣|浣" -n --glob "*.py" --glob "*.js" --glob "*.html" --glob "*.css" --glob "*.md"
```

If this scan matches a file that is supposed to contain normal Chinese text, inspect it manually before editing.

## Project Overview

SAMCS Web is a stereotaxic mouse brain navigation web app based on Allen CCF v3.

Main functions:

- 3D transparent brain model rendering.
- Probe pose control with AP, ML, DV, Pitch, Rot, B-L, and Depth.
- Bregma-aligned 2D slices: coronal, sagittal, horizontal.
- Probe-axis 2D slice.
- Probe area strip and target point lookup.
- Probe-to-brain surface contact detection.

## Tech Stack

| Layer | Technology |
| --- | --- |
| Backend | FastAPI, uvicorn, numpy |
| Frontend 3D | Three.js 0.160 ES Modules |
| Frontend 2D | Canvas 2D |
| CSV parsing | PapaParse |
| Data | Allen CCF v3, 10 um voxels, shape `(1320, 800, 1140)` |

## Startup

Backend:

```powershell
cd D:\MyRobot\SAMCS_Web\SAMCS_Web2
python Backend\main.py
```

The backend loads about 4.5 GB of atlas data into RAM. `Backend/main.py` should free the configured port before loading the atlas, so stale uvicorn processes on port `8000` do not require manual cleanup.

Default URL:

```text
http://127.0.0.1:8000
```

## Important Paths

```text
Backend/
  main.py                    FastAPI app, middleware, route registration, startup
  core/
    config.py                paths, HOST, PORT
    volumes.py               atlas volume loading
    coord.py                 Bregma/CCF transforms and slice sampling
    probe_sampling.py        probe area sampling and surface contact search
  routes/
    static.py                frontend/static routes
    slices.py                2D slice routes
    regions.py               voxel, probe area, and contact routes

Frontend/
  index.html                 app shell
  css/
    styles.css               CSS entrypoint
    views-3d.css             3D view and region/contact overlays
    views-2d.css             2D view layout
  js/
    app.js                   app orchestrator and UI event binding
    coords.js                frontend Bregma/CCF transforms
    brain-model.js           GLB brain loading and scaling
    probe-model.js           3D probe model
    collision-detect.js      contact point detection frontend module
    slice-2d.js              2D canvas rendering
    slice-3d.js              3D slice plane rendering
    data-fetch.js            fetch/cache orchestration
    cache.js                 LRU helpers
```

Large data:

```text
C:\SAMCS_Data\
  annotation_volume_10um_by_index.npy
  template_volume_10um.npy
```

## Coordinate Conventions

Use Bregma millimeters for user-facing coordinates.

Use CCF voxel coordinates for atlas indexing.

Key constants are shared conceptually between backend and frontend:

- `BREGMA_CCF = (520, 44, 570.5)`
- `STD_BL_DIST = 4.1`
- voxel size = `0.01 mm`
- atlas rotation = `5 degrees`

When changing coordinate math, update backend and frontend together:

- Backend: `Backend/core/coord.py`, `Backend/core/probe_sampling.py`
- Frontend: `Frontend/js/coords.js`, `Frontend/js/app.js`, `Frontend/js/collision-detect.js`

Always test at least one simple pose where Pitch is `90`, because the probe slice should correspond to a coronal-like plane.

## Contact Point Feature

Contact point means the first brain-surface voxel hit by the probe axis.

Backend:

- `Backend/core/probe_sampling.py`
- `find_surface_contact(...)`
- route: `GET /get_surface_contact`

Frontend:

- `Frontend/js/collision-detect.js`
- marker is red.
- dashed contact line connects the contact point to the probe tip.
- the top-right region overlay shows Bregma AP/ML/DV only.
- the right-side stereotaxic control panel must not show ContactPoint fields.
- CCF coordinates must not be shown in the top-right overlay.
- the probe-axis 2D large slice should draw the ContactPoint-to-TargetPoint dashed red line using the same style as the 3D contact line.

The contact visual must stay synchronized with the current frontend probe axis. If async backend responses arrive late, stale results must be ignored.

## Performance Rules

Do not introduce request-per-frame behavior while dragging sliders.

Use the existing cache and abort patterns:

- `Frontend/js/cache.js`
- `AbortController`
- request id or cache-key stale response guards

Collision/contact detection must not block or break:

- probe pose update
- 2D slice loading
- 3D rendering
- probe area strip loading

If contact detection fails, isolate the error and keep the core app usable.

## Code Editing Rules

Keep changes scoped.

Do not refactor unrelated modules while fixing a bug.

Do not remove old behavior unless the user explicitly requested it.

Do not overwrite user changes. Check `git status --short` before large edits.

Prefer small patches. Avoid whole-file rewrites, especially in files containing Chinese text.

For JavaScript:

- keep existing ES module style.
- keep DOM guards for optional UI elements.
- use defensive checks around async data from the backend.

For Python:

- keep route handlers thin.
- put coordinate and sampling logic in `Backend/core/`.
- use numpy operations where appropriate, but avoid making startup or slider updates slower.

## Comment Rules

Chinese comments are allowed and expected.

Comments must explain why a non-obvious decision exists, not restate simple code.

Avoid decorative Unicode separator blocks. ASCII separators are safer across Windows tools.

Good:

```python
# Start behind the probe tip so the first hit is the brain entry point, not an exit point.
```

Avoid:

```python
# i plus 1
```

## Validation Checklist

Before finishing a change:

1. Run syntax checks for changed Python and JavaScript files.
2. Run `git diff --check`.
3. Inspect `git diff` for accidental mojibake.
4. If the backend was touched, start `python Backend\main.py` once.
5. If frontend rendering was touched, verify the browser view manually or with a screenshot.
6. Confirm that ContactPoint display rules still hold:
   - no ContactPoint in the right control panel.
   - no CCF in the top-right region overlay.
   - red 3D point and dashed line stay synchronized with probe pose.
   - probe-axis 2D slice draws the ContactPoint-to-TargetPoint dashed red line.

## Known Pitfalls

- Windows console output may display UTF-8 text incorrectly even when the file itself is valid. Do not judge only by terminal display.
- A file containing real mojibake should be repaired before functional edits.
- `HEAD /` may return `405 Method Not Allowed`; use `GET /` to test the frontend route.
- Backend startup loads large atlas arrays, so free the port before loading data.
