# SAMCS Web API 接口文档

> 基础地址：`http://127.0.0.1:8000`  
> 二进制切片接口返回 `application/octet-stream`；元数据接口返回 JSON。

## 静态资源

| 接口 | 说明 |
| --- | --- |
| `GET /` | 返回 `frontend/index.html` |
| `GET /favicon.ico` | 返回网站图标 |
| `/models/*`、`/css/*`、`/js/*` | 前端静态资源 |

## Bregma 对齐切片

通用查询参数：

- `plane`：`coronal`、`sagittal`、`horizontal`
- `ap`、`ml`、`dv`：Bregma 毫米坐标
- `bregma_lambda_distance`：Bregma-Lambda 距离，默认 `4.1`

| 接口 | 额外参数 | 返回 |
| --- | --- | --- |
| `GET /get_bregma_slice` | - | 原始 `uint16` 灰度切片 |
| `GET /get_bregma_annotation_slice` | - | 原始 annotation 切片字节 |
| `GET /get_rendered_slice` | `mode=template|annotation` | 原始 RGBA `uint8` 字节 |
| `GET /get_slice_label_components` | `min_area`，默认 `80` | `{ components: [...] }` |

连通域字段示例：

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

## 探针对齐切片

通用查询参数：

- `ap`、`ml`、`dv`：TargetPoint 的 Bregma 毫米坐标
- `pitch`：`0..90`
- `rotation`：`-180..180`
- `bregma_lambda_distance`：默认 `4.1`

| 接口 | 额外参数 | 返回 |
| --- | --- | --- |
| `GET /get_probe_slice` | - | 原始 `uint16` 灰度切片 |
| `GET /get_probe_annotation_slice` | - | 原始 annotation 切片字节 |
| `GET /get_rendered_probe_slice` | `mode=template|annotation` | 原始 RGBA `uint8` 字节 |
| `GET /get_probe_slice_label_components` | `min_area`，默认 `80` | `{ components: [...] }` |

## 原始 CCF 切片

通用查询参数：

- `plane`：`coronal`、`sagittal`、`horizontal`
- `ap`：CCF AP 体素索引
- `dv`：CCF DV 体素索引
- `ml`：CCF ML 体素索引

| 接口 | 返回 |
| --- | --- |
| `GET /get_slice` | 原始 `uint16` 灰度切片 |
| `GET /get_annotation_slice` | 原始 annotation 切片字节 |

## 脑区查询

### `GET /get_voxel`

参数：

- `x`：CCF AP 体素索引
- `y`：CCF DV 体素索引
- `z`：CCF ML 体素索引

返回：

```json
{"status": "success", "region_id": 315}
```

### `GET /get_surface_contact`

参数：

- `ap`、`ml`、`dv`：搜索起点的 Bregma 毫米坐标
- `pitch`：默认 `90`
- `rotation`：默认 `0`
- `bregma_lambda_distance`：默认 `4.1`
- `depth`：最大搜索深度，默认 `5.0`

有接触时返回：

```json
{
  "has_contact": true,
  "bregma": {"ap": 1.234, "dv": -2.567, "ml": 0.89},
  "ccf": {"ap": 520, "dv": 400, "ml": 570},
  "distance_from_tip": 1.234
}
```

无接触时返回：

```json
{
  "has_contact": false,
  "bregma": null,
  "ccf": null,
  "distance_from_tip": 0
}
```

### `GET /prepare_probe_axis`

参数：

- `ap`、`ml`、`dv`：TargetPoint 的 Bregma 毫米坐标
- `pitch`：默认 `90`
- `rotation`：默认 `0`
- `bregma_lambda_distance`：默认 `4.1`
- `axis_start`：轴线采样起点，默认 `-3.84`
- `axis_end`：轴线采样终点，默认 `6.160`
- `axis_step`：轴线采样步长，默认 `0.001`

`axis_start` / `axis_end` 是沿探针 Depth 轴的绝对采样范围，不是沿 DV 轴的空间范围。只有 `pitch=90` 的垂直进针场景下，Depth 正方向才与 Bregma DV 正方向重合。

返回探针轴线 dense lookup 数据，用于前端高频 Depth 查表、脑区条带分段和当前脑区显示。`region_ids` 与 `axis_start`、`axis_step` 对齐，前端用当前 depth 计算数组下标。后端对该 dense lookup 保留 8 条 LRU 运行期缓存。

返回结构：

```json
{
  "axis_start": -3.84,
  "axis_end": 6.16,
  "axis_step": 0.001,
  "region_ids": [0, 0, 315],
  "segments": [
    {
      "depth_start": 0.42,
      "depth_end": 1.23,
      "region_id": 315
    }
  ],
  "insertion_depth": 0.42,
  "max_depth": 6.16
}
```

## 错误规则

用户参数非法时返回 HTTP 400。常见原因：

- `plane` 非法
- CCF 体素坐标越界
- `bregma_lambda_distance` 超出 `[3.0, 5.5]`
- `pitch` 超出 `[0, 90]`
- `rotation` 超出 `[-180, 180]`
- `mode` 非法
