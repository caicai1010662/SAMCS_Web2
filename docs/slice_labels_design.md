# 2D Slice Label Design

> Updated: 2026-06-30  
> Goal: labels are derived only from the current Allen annotation slice.

## Principle

Brain-region labels are a UI annotation layer. They do not change annotation
pixels, atlas colors, boundaries, sampling, or region identity.

Every visible label must be traceable to one connected component in the current
annotation slice. The label rectangle is accepted only after component-mask
validation.

## Modes

Labels switch automatically by zoom:

| Mode | Trigger | Intent |
| --- | --- | --- |
| `clean` | `zoom < 2` | Few high-confidence labels; prefer omission over ambiguity |
| `dense` | `zoom >= 2` | More labels at high zoom; still no cross-region placement |

v1 does not add a UI switch. A later control may expose `Labels: Clean / Dense / Off`.

## Data Flow

```text
loadSliceData()
  -> fetch gray + annotation slices
  -> delayed fetch of label components
       /get_slice_label_components
       /get_probe_slice_label_components
  -> applySliceEnhancements()
  -> drawScreenLabels()
  -> computeSliceLabels(annotationData, components, labelMode)
  -> overlay canvas text
```

The backend `backend/core/slice_rendering.py:label_components()` returns component metadata only:

- `regionId`
- `area`
- `sumX`, `sumY`
- `minX`, `maxX`, `minY`, `maxY`
- `anchorX`, `anchorY`

The frontend rebuilds the exact connected-component mask from `annotationData`
before placing any label.

## Safe Anchor

For each label candidate:

1. Rebuild the connected component mask by BFS from the backend anchor.
2. Compute an approximate inward distance from the component boundary.
3. Try candidate anchors that are farther from boundaries.
4. Build the text rectangle with the unified atlas label font.
5. Accept the candidate only if a 5x5 sample grid inside the rectangle remains
   inside the same connected-component mask.

This prevents a label for region A from being placed in region B when the
component is curved, ring-shaped, narrow, or intertwined with neighbors.

## Unified Font

All in-slice labels use the same atlas-style font:

- Font: `10px Arial, Helvetica, sans-serif`
- Weight: normal
- Fill: black
- Padding: fixed small padding for rectangle fit checks

Clean and Dense modes do not change font size or weight. They only change label
density through area threshold and maximum count.

Focus region keeps priority but must still pass the component-mask rectangle
check. If the unified label rectangle cannot fit, the label is omitted rather
than misplaced.

## Layout

After safe-anchor validation, candidates are sorted by:

1. Focus region first.
2. Shallower Allen ontology depth first.
3. Larger component area first.

Final labels use greedy collision avoidance with a fixed gap. This step only
chooses among already-safe labels; it does not move labels outside their
components.

## Acceptance Criteria

- Template mode shows no brain-region labels.
- Annotation mode low zoom uses `clean`.
- Annotation mode high zoom uses `dense`.
- Interaction hides labels until interaction stops.
- A label never appears unless its sampled rectangle lies inside the same
  annotation connected component.
- Multiple disconnected components with the same region ID are treated
  independently.
- Small or narrow regions may have no label; this is preferred over a wrong
  label.
