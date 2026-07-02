# SAMCS 坐标系统

> 本文档是坐标系统的真理源。前端和后端的数学公式必须保持等价。

## 坐标空间

| 空间 | 坐标轴 | 单位 | 用途 |
| --- | --- | --- | --- |
| Bregma | AP、DV、ML | mm | 用户控件和界面显示 |
| CCF 体素 | AP `[0,1319]`、DV `[0,799]`、ML `[0,1139]` | 10 μm 体素 | atlas 体数据索引 |
| Three.js 世界 | X=AP、Y=-DV、Z=ML | 近似 mm 的浮点坐标 | 3D 渲染 |

## 关键常量

后端 `core/coord.py` 与前端 `coords.js` 必须保持同步。

| 常量 | 值 | 含义 |
| --- | --- | --- |
| `BREGMA_CCF` | `(520.0, 44.0, 570.5)` | Bregma 点在 CCF 体素空间中的位置 |
| `SCALE_MM` | `(-1.031/100, 0.885/100, 0.952/100)` | 各轴体素到 mm 的各向异性缩放 |
| `ROTATION_DEG` | `5` | CCF 冠状面相对 Bregma 冠状面的偏转角 |
| `STD_BREGMA_LAMBDA_DISTANCE` | `4.1` | 标准 C57BL/6J Bregma-Lambda 距离 |
| `AP_SIZE`、`DV_SIZE`、`ML_SIZE` | `1320`、`800`、`1140` | CCF 体数据尺寸 |

## 变换公式

### CCF 体素到 Bregma 毫米

```text
t = ccf - BREGMA_CCF
s = t * SCALE_MM * (bregma_lambda_distance / STD_BREGMA_LAMBDA_DISTANCE)
bregma_ap = s.ap * cos(5 deg) - s.dv * sin(5 deg)
bregma_dv = s.ap * sin(5 deg) + s.dv * cos(5 deg)
bregma_ml = s.ml
```

### Bregma 毫米到 CCF 体素

```text
r.ap = ap * cos(-5 deg) - dv * sin(-5 deg)
r.dv = ap * sin(-5 deg) + dv * cos(-5 deg)
r.ml = ml
s = r / (SCALE_MM * (bregma_lambda_distance / STD_BREGMA_LAMBDA_DISTANCE))
ccf = round(s + BREGMA_CCF)
```

## Three.js 映射

| Bregma | Three.js |
| --- | --- |
| AP | X |
| DV | `-Y` |
| ML | Z |

示例：Bregma `(0, 5, 0)` 映射为 Three.js `(0, -5, 0)`。

## 探针方向

探针方向由 `pitch` 和 `rotation` 决定。

| pitch | rotation | AP/DV/ML 方向 | 含义 |
| --- | --- | --- | --- |
| `90` | `0` | `(0, 1, 0)` | 垂直向腹侧 DV 方向进针 |
| `0` | `0` | `(1, 0, 0)` | 水平 AP+ 方向 |
| `0` | `90` | `(0, 0, 1)` | 水平 ML+ 方向 |

前端 `probe-state.js:computeProbeDirection` 与后端
`core/probe_sampling.py:_compute_probe_direction` 必须匹配。

命名约定：代码和 API 使用完整语义名 `pitch`、`rotation`、`bregma_lambda_distance`；UI 面板显示简称 `Pit`、`Rot`、`B-L`。

## 切片布局

| 切面 | 固定轴 | 图像宽轴 | 图像高轴 |
| --- | --- | --- | --- |
| `coronal` | AP | ML | DV |
| `sagittal` | ML | AP | DV |
| `horizontal` | DV | ML | AP |
| `probe` | 探针对齐平面 | AP/ML 投影 | DV |

当 `pitch=90` 时，探针对齐切片应在几何上接近同一目标点的冠状切片。

## 验证规则

- 修改坐标逻辑时，必须同步更新前端和后端公式。
- `B-L=4.1` 是默认 CCF v3 对齐设置。
- 后端接受 `bregma_lambda_distance` 范围 `[3.0, 5.5]`；前端滑块可以暴露更窄范围。
- `tests/` 中的自动化测试会检查关键形状和往返变换不变量。
