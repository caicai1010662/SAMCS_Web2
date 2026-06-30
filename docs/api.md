# SAMCS Web API

> Base URL: `http://127.0.0.1:8000`  
> Binary slice endpoints return `application/octet-stream`; metadata endpoints return JSON.

## Static Files

| Endpoint | Description |
| --- | --- |
| `GET /` | `frontend/index.html` |
| `GET /favicon.ico` | Site icon |
| `/models/*`, `/css/*`, `/js/*` | Static frontend assets |

## Bregma-Aligned Slices

Common query parameters:

- `plane`: `coronal`, `sagittal`, or `horizontal`
- `ap`, `ml`, `dv`: Bregma coordinates in mm
- `bl`: Bregma-Lambda distance in mm, default `4.1`

| Endpoint | Extra params | Response |
| --- | --- | --- |
| `GET /get_bregma_slice` | - | Raw `uint16` grayscale slice |
| `GET /get_bregma_annotation_slice` | - | Raw annotation slice bytes |
| `GET /get_rendered_slice` | `mode=template|annotation` | Raw RGBA `uint8` bytes |
| `GET /get_slice_label_components` | `min_area`, default `80` | `{ components: [...] }` |

Label component fields:

```json
{
  "regionId": 315,
  "area": 1234,
  "sumX": 123456,
  "sumY": 78901,
  "minX": 10,
  "maxX": 90,
  "minY": 20,
  "maxY": 110,
  "anchorX": 45,
  "anchorY": 60
}
```

## Probe-Aligned Slices

Common query parameters:

- `ap`, `ml`, `dv`: TargetPoint Bregma coordinates in mm
- `pitch`: `0..90`
- `rot`: `-180..180`
- `bl`: default `4.1`

| Endpoint | Extra params | Response |
| --- | --- | --- |
| `GET /get_probe_slice` | - | Raw `uint16` grayscale slice |
| `GET /get_probe_annotation_slice` | - | Raw annotation slice bytes |
| `GET /get_rendered_probe_slice` | `mode=template|annotation` | Raw RGBA `uint8` bytes |
| `GET /get_probe_slice_label_components` | `min_area`, default `80` | `{ components: [...] }` |

## Raw CCF Slices

Common query parameters:

- `plane`: `coronal`, `sagittal`, or `horizontal`
- `ap`: CCF AP voxel index
- `dv`: CCF DV voxel index
- `ml`: CCF ML voxel index

| Endpoint | Response |
| --- | --- |
| `GET /get_slice` | Raw `uint16` grayscale slice |
| `GET /get_annotation_slice` | Raw annotation slice bytes |

## Region Query

### `GET /get_voxel`

Parameters:

- `x`: CCF AP voxel index
- `y`: CCF DV voxel index
- `z`: CCF ML voxel index

Response:

```json
{"status": "success", "region_id": 315}
```

### `GET /get_probe_areas`

Parameters:

- `ap`, `ml`, `dv`: probe tip Bregma coordinates in mm
- `pitch`: default `90`
- `rot`: default `0`
- `bl`: default `4.1`
- `depth`: optional simplified depth mode
- `axis_start`: default `-3.840`
- `axis_end`: default `1.160`

Response:

```json
{
  "segments": [
    {"depth_start": 0.0, "depth_end": 0.15, "region_id": 315}
  ],
  "insertion_depth": 0.05,
  "max_depth": 1.16,
  "axis_start": -3.84,
  "axis_end": 1.16
}
```

### `GET /get_surface_contact`

Parameters:

- `ap`, `ml`, `dv`: search origin Bregma coordinates in mm
- `pitch`: default `90`
- `rot`: default `0`
- `bl`: default `4.1`
- `depth`: max search depth, default `5.0`

Contact response:

```json
{
  "has_contact": true,
  "bregma": {"ap": 1.234, "dv": -2.567, "ml": 0.89},
  "ccf": {"ap": 520, "dv": 400, "ml": 570},
  "distance_from_tip": 1.234
}
```

No-contact response:

```json
{
  "has_contact": false,
  "bregma": null,
  "ccf": null,
  "distance_from_tip": 0
}
```

## Error Rules

Invalid user parameters return HTTP 400. Typical causes:

- invalid `plane`
- out-of-range CCF voxel coordinates
- `bl` outside `[3.0, 5.5]`
- `pitch` outside `[0, 90]`
- `rot` outside `[-180, 180]`
- invalid `mode`
