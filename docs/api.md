# SAMCS Web 后端 API 参考

> 所有端点基础路径：`http://127.0.0.1:8000`
> 响应格式：灰度/标注切片为 `application/octet-stream`（原始二进制），其余为 `application/json`

## 1. 静态资源

### GET /

返回前端主页面 `Frontend/index.html`。

### GET /favicon.ico

返回网站图标。

### /models/* /css/* /js/*

StaticFiles 挂载，分别对应 `Data/`、`Frontend/css/`、`Frontend/js/` 目录。

---

## 2. Bregma 对齐切片

### GET /get_bregma_slice

Bregma 对齐灰度切片（Nissl 染色模板，`uint16` 原始字节）。

| 参数 | 类型 | 默认 | 说明 |
|------|------|------|------|
| `plane` | string | `coronal` | 切面类型：`coronal` / `sagittal` / `horizontal` |
| `ap` | float | `0` | Bregma AP 坐标 (mm) |
| `ml` | float | `0` | Bregma ML 坐标 (mm) |
| `dv` | float | `0` | Bregma DV 坐标 (mm) |
| `bl` | float | `4.1` | B-L 距离 (mm)，范围 [3.0, 5.5] |

返回：`uint16` 字节数组，尺寸取决于切面类型。

### GET /get_bregma_annotation_slice

Bregma 对齐标注切片（脑区标签，`int16` 原始字节）。参数同上。

---

## 3. 电极切片

### GET /get_probe_slice

探针对齐灰度切片。切面穿过当前 TargetPoint，沿探针水平投影展开。

| 参数 | 类型 | 默认 | 说明 |
|------|------|------|------|
| `ap` | float | `0` | 针尖 Bregma AP 坐标 (mm) |
| `ml` | float | `0` | 针尖 Bregma ML 坐标 (mm) |
| `dv` | float | `0` | 针尖 Bregma DV 坐标 (mm) |
| `pitch` | float | `90` | 进针俯仰角 (度)，范围 [0, 90] |
| `rot` | float | `0` | 进针旋转角 (度)，范围 [-180, 180] |
| `bl` | float | `4.1` | B-L 距离 (mm)，范围 [3.0, 5.5] |

返回：`uint16` 字节数组，宽度随 pitch/rot 变化。

### GET /get_probe_annotation_slice

探针对齐标注切片。参数同上。

### GET /get_rendered_slice

Bregma 对齐预渲染 RGBA 切片，由后端 `slice_rendering.py` 合成，可直接用作 3D 纹理。

| 参数 | 类型 | 默认 | 说明 |
|------|------|------|------|
| `plane` | string | `coronal` | 切面类型 |
| `ap` | float | `0` | Bregma AP 坐标 (mm) |
| `ml` | float | `0` | Bregma ML 坐标 (mm) |
| `dv` | float | `0` | Bregma DV 坐标 (mm) |
| `bl` | float | `4.1` | B-L 距离 (mm) |
| `mode` | string | `template` | `template` 灰度 / `annotation` 脑区着色 |

返回：RGBA uint8 字节数组。

### GET /get_slice_contours

Bregma 对齐切片的层级化脑区轮廓路径。

| 参数 | 类型 | 默认 | 说明 |
|------|------|------|------|
| `plane` | string | `coronal` | 切面类型 |
| `ap` | float | `0` | Bregma AP 坐标 (mm) |
| `ml` | float | `0` | Bregma ML 坐标 (mm) |
| `dv` | float | `0` | Bregma DV 坐标 (mm) |
| `bl` | float | `4.1` | B-L 距离 (mm) |

返回：`{ surface: [...], coarse: [...], medium: [...], fine: [...] }`，每层为路径列表。

### GET /get_slice_label_components

Bregma 对齐切片的连通域标签锚点。

| 参数 | 类型 | 默认 | 说明 |
|------|------|------|------|
| `plane` | string | `coronal` | 切面类型 |
| `ap` | float | `0` | Bregma AP 坐标 (mm) |
| `ml` | float | `0` | Bregma ML 坐标 (mm) |
| `dv` | float | `0` | Bregma DV 坐标 (mm) |
| `bl` | float | `4.1` | B-L 距离 (mm) |
| `min_area` | int | `80` | 最小连通域面积 (体素) |

返回：`{ components: [{ regionId, area, anchorX, anchorY, ... }] }`

---

### GET /get_rendered_probe_slice

探针对齐预渲染 RGBA 切片。参数同 `/get_probe_slice`，增加 `mode` 参数。

### GET /get_probe_slice_contours

探针对齐切片的轮廓路径。参数同 `/get_probe_slice`。

### GET /get_probe_slice_label_components

探针对齐切片的标签锚点。参数同 `/get_probe_slice`，增加 `min_area` 参数。

---

## 4. 原始 CCF 切片

### GET /get_slice

直接从 CCF 体数据切取（不做坐标变换）。性能最优，适用于体素精度需求。

| 参数 | 类型 | 默认 | 说明 |
|------|------|------|------|
| `plane` | string | `coronal` | 切面类型 |
| `ap` | int | `0` | CCF AP 体素索引 (0~1319) |
| `ml` | int | `0` | CCF ML 体素索引 (0~1139) |
| `dv` | int | `0` | CCF DV 体素索引 (0~799) |

### GET /get_annotation_slice

原始 CCF 标注切片。参数同上。

---

## 5. 脑区查询

### GET /get_voxel

单点脑区查询。根据 CCF 体素坐标返回 Allen CCF v3 脑区 ID。

| 参数 | 类型 | 默认 | 说明 |
|------|------|------|------|
| `x` | int | - | CCF AP 体素索引 (0~1319) |
| `y` | int | - | CCF DV 体素索引 (0~799) |
| `z` | int | - | CCF ML 体素索引 (0~1139) |

返回：
```json
{
    "status": "success",
    "region_id": 315
}
```

### GET /get_probe_areas

探针轨迹脑区采样。沿探针轴线以 0.001 mm 步长采样，返回游程压缩后的脑区分段。

| 参数 | 类型 | 默认 | 说明 |
|------|------|------|------|
| `ap` | float | - | 针尖 Bregma AP 坐标 (mm) |
| `ml` | float | - | 针尖 Bregma ML 坐标 (mm) |
| `dv` | float | - | 针尖 Bregma DV 坐标 (mm) |
| `pitch` | float | `90` | 进针俯仰角 (度) |
| `rot` | float | `0` | 进针旋转角 (度) |
| `bl` | float | `4.1` | B-L 距离 (mm) |
| `depth` | float | `null` | 采样深度 (mm)，为 null 时使用 axis_start/axis_end |
| `axis_start` | float | `-3.84` | 采样轴起点 (mm)，负值=针尾方向 |
| `axis_end` | float | `1.16` | 采样轴终点 (mm)，正值=进针方向 |

返回：
```json
{
    "segments": [
        {
            "depth_start": 0.0,
            "depth_end": 0.15,
            "region_id": 315
        }
    ],
    "insertion_depth": 0.05,
    "max_depth": 1.16,
    "axis_start": -3.84,
    "axis_end": 1.16
}
```

| 字段 | 类型 | 说明 |
|------|------|------|
| `segments` | array | 脑区分段列表 |
| `segments[].depth_start` | float | 分段起始深度 (mm) |
| `segments[].depth_end` | float | 分段终止深度 (mm) |
| `segments[].region_id` | int | Allen CCF v3 脑区 ID |
| `insertion_depth` | float | 从针尖到首次进入脑组织的深度 (mm) |
| `max_depth` | float | 采样轴终点 |
| `axis_start` | float | 采样轴起点 |
| `axis_end` | float | 采样轴终点 |

### GET /get_surface_contact

探针-脑表面接触点检测。沿进针方向查找首个脑组织体素。

| 参数 | 类型 | 默认 | 说明 |
|------|------|------|------|
| `ap` | float | `0` | 搜索起点 Bregma AP 坐标 (mm) |
| `ml` | float | `0` | 搜索起点 Bregma ML 坐标 (mm) |
| `dv` | float | `0` | 搜索起点 Bregma DV 坐标 (mm) |
| `pitch` | float | `90` | 进针俯仰角 (度) |
| `rot` | float | `0` | 进针旋转角 (度) |
| `bl` | float | `4.1` | B-L 距离 (mm) |
| `depth` | float | `5.0` | 最大搜索深度 (mm) |

返回（有接触）：
```json
{
    "has_contact": true,
    "bregma": {
        "ap": 1.234,
        "dv": -2.567,
        "ml": 0.890
    },
    "ccf": {
        "ap": 520,
        "dv": 400,
        "ml": 570
    },
    "distance_from_tip": 1.234
}
```

返回（无接触）：
```json
{
    "has_contact": false,
    "bregma": null,
    "ccf": null,
    "distance_from_tip": 0
}
```

## 6. 错误响应

参数校验失败时返回 HTTP 400 + JSON：

```json
{"detail": "坐标越界: ap=9999, dv=9999, ml=9999"}
{"detail": "非法切面类型"}
{"detail": "B-L 距离超出合理范围"}
{"detail": "Pitch 超出合理范围"}
```

## 7. 前端调用约定

- 所有切片请求均通过 `data-fetch.js` 的 `loadSliceData()` 统一管理
- `get_probe_areas` 通过 `probe-areas.js` 的 `createCachedFetcher` 管理
- `get_surface_contact` 通过 `collision-detect.js` 管理，内置 120ms 防抖
- 所有请求有 LRU 缓存 + AbortController 过期响应保护
