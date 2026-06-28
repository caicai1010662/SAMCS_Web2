# SAMCS Web 后端 API 参考

> 基础路径：`http://127.0.0.1:8000`
> 切片端点返回 `application/octet-stream`，其余返回 `application/json`

## 1. 静态资源

| 端点 | 说明 |
|------|------|
| `GET /` | 主页面 `Frontend/index.html` |
| `GET /favicon.ico` | 网站图标 |
| `/models/*` `/css/*` `/js/*` | StaticFiles 挂载 |

## 2. Bregma 对齐切片

共用参数：`plane`(coronal/sagittal/horizontal) `ap` `ml` `dv` `bl`(默认 4.1)

| 端点 | 额外参数 | 返回 |
|------|---------|------|
| `GET /get_bregma_slice` | - | 灰度 uint16 原始字节 |
| `GET /get_bregma_annotation_slice` | - | 标注 int16 原始字节 |
| `GET /get_rendered_slice` | `mode`(template/annotation) | RGBA uint8 原始字节 |
| `GET /get_slice_contours` | - | `{ surface, coarse, medium, fine: [{closed, points}] }` |
| `GET /get_slice_label_components` | `min_area`(默认 80) | `{ components: [{regionId, area, anchorX, anchorY, ...}] }` |

## 3. 探针对齐切片

共用参数：`ap` `ml` `dv` `pitch`(0~90) `rot`(-180~180) `bl`(默认 4.1)

| 端点 | 额外参数 | 返回 |
|------|---------|------|
| `GET /get_probe_slice` | - | 灰度 uint16 |
| `GET /get_probe_annotation_slice` | - | 标注 int16 |
| `GET /get_rendered_probe_slice` | `mode` | RGBA uint8 |
| `GET /get_probe_slice_contours` | - | 轮廓路径 JSON（同上） |
| `GET /get_probe_slice_label_components` | `min_area` | 连通域 JSON（同上） |

## 4. CCF 原始切片

共用参数：`plane` `ap`(0~1319) `ml`(0~1139) `dv`(0~799)，均为 int

| 端点 | 返回 |
|------|------|
| `GET /get_slice` | 灰度 uint16（零坐标变换，最快） |
| `GET /get_annotation_slice` | 标注 int16 |

## 5. 脑区查询

### GET /get_voxel

| 参数 | 类型 | 说明 |
|------|------|------|
| `x` | int | CCF AP 体素索引 (0~1319) |
| `y` | int | CCF DV 体素索引 (0~799) |
| `z` | int | CCF ML 体素索引 (0~1139) |

```json
{"status": "success", "region_id": 315}
```

### GET /get_probe_areas

| 参数 | 类型 | 默认 | 说明 |
|------|------|------|------|
| `ap` `ml` `dv` | float | - | 针尖 Bregma 坐标 (mm) |
| `pitch` | float | 90 | 进针俯仰角 (度) |
| `rot` | float | 0 | 进针旋转角 (度) |
| `bl` | float | 4.1 | B-L 距离 (mm) |
| `depth` | float | null | 简化模式：直接从针尖采样指定深度 |
| `axis_start` | float | -3.84 | 采样轴起点 (mm)，负值=针尾方向 |
| `axis_end` | float | 1.16 | 采样轴终点 (mm)，正值=进针方向 |

```json
{
    "segments": [{"depth_start": 0.0, "depth_end": 0.15, "region_id": 315}],
    "insertion_depth": 0.05,
    "max_depth": 1.16,
    "axis_start": -3.84,
    "axis_end": 1.16
}
```

### GET /get_surface_contact

| 参数 | 类型 | 默认 | 说明 |
|------|------|------|------|
| `ap` `ml` `dv` | float | 0 | 搜索起点 Bregma 坐标 (mm) |
| `pitch` | float | 90 | 进针俯仰角 (度) |
| `rot` | float | 0 | 进针旋转角 (度) |
| `bl` | float | 4.1 | B-L 距离 (mm) |
| `depth` | float | 5.0 | 最大搜索深度 (mm) |

有接触：
```json
{
    "has_contact": true,
    "bregma": {"ap": 1.234, "dv": -2.567, "ml": 0.890},
    "ccf": {"ap": 520, "dv": 400, "ml": 570},
    "distance_from_tip": 1.234
}
```

无接触：`has_contact: false`, `bregma: null`, `ccf: null`, `distance_from_tip: 0`

## 6. 错误响应

参数校验失败返回 HTTP 400：

```json
{"detail": "坐标越界: ap=9999, dv=9999, ml=9999"}
{"detail": "非法切面类型"}
{"detail": "B-L 距离超出合理范围"}
{"detail": "Pitch 超出合理范围"}
{"detail": "Rot 超出合理范围"}
{"detail": "mode 参数必须为 template 或 annotation"}
```
