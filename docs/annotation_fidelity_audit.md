# Annotation Fidelity Audit

> Updated: 2026-06-29
> Goal: 2D slice region boundaries must follow annotation data exactly. No smoothing, contour simplification, ontology-based relabeling, or invented geometry should affect the active slice display.

## Active 2D Slice Display

The active 2D boundary path is `Frontend/js/slice-2d.js`.

Current rule:

```js
function shouldDrawBoundary(a, b) {
    return a !== b && (a > 1 || b > 1);
}
```

Implementation notes:

- Boundaries are generated from loaded `currentAnnotationData`.
- Only right and bottom neighbors are scanned. This is enough to enumerate every shared pixel edge exactly once.
- Boundary segments remain voxel-grid aligned.
- No LCA, ontology depth, surface/coarse/medium/fine styling, zoom hiding, path stitching, RDP simplification, round caps, halo, or smoothing is applied.
- The dense small blocks seen at high zoom are therefore preserved as annotation-derived boundaries.

## Active Rendering Corrections

The following display-only modifications have been removed from the active path:

- Frontend fallback annotation colors no longer multiply Allen RGB values by `0.9`.
- Backend rendered annotation colors no longer multiply Allen RGB values by `0.9`.
- Frontend fallback alpha no longer uses a dilated alpha mask.
- Backend rendered RGBA alpha is now exactly `annotation_slice > 1`.

This keeps rendered annotation colors and visible brain mask aligned with the annotation data instead of adding cosmetic darkening or outside-boundary expansion.

## Accepted UI Heuristics

These mechanisms do not modify annotation or boundary data:

- `Frontend/js/slice-labels.js`
- `Backend/core/slice_rendering.py::label_components`
- `/get_slice_label_components`
- `/get_probe_slice_label_components`

They filter and place text labels only. Small regions may have no visible text label, but their annotation fill and boundary remain present.

## Necessary Sampling Rule

`Backend/core/coord.py` uses nearest-neighbor sampling for slices in transformed Bregma/probe planes.

This is required for label volumes: annotation IDs are categorical values, so linear interpolation would invent non-existent region IDs. Nearest-neighbor sampling is therefore the faithful option.

## Removed Legacy Contour Code

The previous alternative contour path has been removed from the project:

- `Frontend/js/slice-boundary.js`
- `Frontend/js/slice-contour-path.js`
- `Frontend/js/region-tree.js`
- `Backend/core/slice_rendering.py::build_contour_paths`
- `/get_slice_contours`
- `/get_probe_slice_contours`

Reintroducing contour APIs should require an explicit scientific justification and a proof that the output is a direct annotation-adjacency representation.

## 3D Surface Mesh Caveat

`Backend/make_3d_model.py` generates visual 3D brain meshes from `annotation > 1`, but it intentionally applies downsampling, binary closing/opening, marching cubes, and optional Draco compression.

That mesh is a display surface, not a strict voxel-level annotation boundary. It should not be used as evidence for exact annotation contours.
