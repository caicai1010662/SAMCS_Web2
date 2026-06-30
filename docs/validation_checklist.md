# SAMCS Web Validation Checklist

> Updated: 2026-06-30  
> Purpose: separate automated scientific baseline checks from manual browser QA.

## Automated Baseline

Run before committing behavior changes:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/check.ps1
```

The script must pass:

- Python syntax checks for `backend/**/*.py`
- JavaScript syntax checks for `frontend/js/*.js`
- UTF-8 BOM checks for source and docs
- Markdown UTF-8 readability checks
- Required truth-source document checks
- `pytest` scientific baseline tests

## Scientific Correctness Checks

Automated tests cover:

- Bregma origin maps to the configured CCF Bregma point.
- Bregma slice grids keep stable coronal, sagittal, and horizontal dimensions.
- Probe direction formulas keep pitch/rot semantics.
- Rendered annotation alpha is based on `annotation > 1`.
- Template rendering does not alter annotation identity.
- Label components expose connected-component metadata only.
- API endpoints keep basic binary and JSON contracts.

These tests are not a replacement for real atlas review; they are a regression
guard against accidental semantic drift.

## Manual Browser QA

Start the backend:

```powershell
python backend/main.py
```

Then open `http://127.0.0.1:8000`.

### 3D View

- Brain mesh appears and can rotate/pan.
- Probe pose follows AP, ML, DV, pitch, rot, and depth controls.
- ContactPoint appears only when a valid surface contact exists.
- Region info updates without stale responses after rapid dragging.

### 2D Slice View

- Coronal, sagittal, horizontal, and probe slice views open and close correctly.
- Template mode shows grayscale/template data and no brain-region labels.
- Annotation mode shows Allen-colored regions and raw annotation-adjacent boundaries.
- Boundaries remain thin and faithful when zoomed.
- Dense annotation speckles remain visible; they are annotation data, not noise.
- Labels hide during interaction and reappear after interaction stops.
- Low zoom uses Clean label density; high zoom uses Dense density.
- All labels use the same font size and normal weight.
- No label is visibly placed in the wrong region.

### Probe Area Strip

- Probe area strip opens and renders colored segments.
- Segment labels match the currently sampled probe path.
- Dragging probe controls refreshes strip data without request buildup.

## Documentation QA

- `docs/coordinate_system.md` matches backend `core/coord.py` and frontend `coords.js`.
- `docs/api.md` matches FastAPI routes.
- `docs/slice_labels_design.md` matches current label implementation.
- `docs/architecture.md` documents active cache ownership.
- Markdown files display readable text in the IDE and repository viewer.

## Release Rule

If a code change modifies scientific behavior, update the relevant truth-source
document in the same change. If the documentation and code disagree, treat the
code as suspect until the mismatch is resolved.
