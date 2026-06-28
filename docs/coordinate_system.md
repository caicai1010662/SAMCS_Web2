# SAMCS Web 坐标系统

> 说明 Bregma 毫米坐标、CCF 体素坐标、Three.js 渲染坐标之间的关系与变换方法。
> 前后端数学公式必须一致，修改任一端常量需同步更新另一端。

## 1. 三个坐标空间

| 空间 | 轴 | 单位 | 范围 | 用途 |
|------|-----|------|------|------|
| Bregma 毫米 | AP(前+后-) DV(腹+背-) ML(右+左-) | mm | AP ~-8.5~6.0 | 用户交互、UI 显示 |
| CCF 体素 | AP[0,1319] DV[0,799] ML[0,1139] | 体素(10μm) | 整数索引 | 脑图谱数据访问 |
| Three.js 世界 | X=AP Y=-DV Z=ML | 浮点(≈mm) | 无界 | 3D 渲染 |

## 2. 关键常量

后端 `core/coord.py` 与前端 `coords.js` 共享，必须保持同步：

| 常量 | 值 | 说明 |
|------|-----|------|
| `BREGMA_CCF` | `(520.0, 44.0, 570.5)` | Bregma 点的 CCF 体素坐标 |
| `SCALE_MM` | `(-1.031/100, 0.885/100, 0.952/100)` | 各向异性缩放系数 (体素->mm) |
| `ROTATION_DEG` | `5` | CCF 冠状面与 Bregma 标准冠状面的偏转角 |
| `STD_BL_DIST` | `4.1` | C57BL/6J 标准 Bregma-Lambda 距离 (mm) |
| `AP_SIZE` `DV_SIZE` `ML_SIZE` | `1320` `800` `1140` | CCF 体素矩阵各轴尺寸 |

## 3. 变换公式

### 3.1 CCF 体素 -> Bregma 毫米

```text
1. 平移:  t = ccf - BREGMA_CCF
2. 缩放:  s = t * SCALE_MM * (bl / STD_BL_DIST)
3. 旋转:  bregma_ap = s.ap * cos(5°) - s.dv * sin(5°)
          bregma_dv = s.ap * sin(5°) + s.dv * cos(5°)
          bregma_ml = s.ml
```

### 3.2 Bregma 毫米 -> CCF 体素

```text
1. 旋转:  r.ap = ap * cos(-5°) - dv * sin(-5°)
          r.dv = ap * sin(-5°) + dv * cos(-5°)
          r.ml = ml
2. 反缩放: s = r / (SCALE_MM * (bl / STD_BL_DIST))
3. 反平移: ccf = s + BREGMA_CCF
4. 取整:  round() -> int
```

### 3.3 前端 Matrix4 实现

```javascript
const T = new Matrix4().makeTranslation(-520, -44, -570.5);
const S = new Matrix4().makeScale(
    (-1.031/100) * scaleFactor,
    ( 0.885/100) * scaleFactor,
    ( 0.952/100) * scaleFactor
);
const R = new Matrix4().makeRotationZ(degToRad(5));
const ccfToBregma = R.multiply(S).multiply(T);   // R * S * T
const bregmaToCcf = ccfToBregma.clone().invert(); // 逆矩阵
```

## 4. Three.js 世界坐标映射

| Bregma | Three.js | 变换 |
|--------|----------|------|
| AP | X | `x = ap` |
| DV | Y | `y = -dv` (符号取反) |
| ML | Z | `z = ml` |

Bregma 原点 `(0, 0, 0)` = Three.js 原点 `(0, 0, 0)`。腹侧 5mm 的点 `(0, 5, 0)` 映射为 `(0, -5, 0)`。

## 5. 进针方向

探针方向由 pitch(俯仰角) 和 rot(旋转角) 决定，前后端公式等价（`probe_sampling.py:_compute_probe_direction` 与 `probe-state.js:computeProbeDirection`）。

| pitch | rot | 方向 | 含义 |
|-------|-----|------|------|
| 90° | 0° | (0, -1, 0) | 垂直向下 (DV) |
| 0° | 0° | (1, 0, 0) | 水平向前 (AP+) |
| 0° | 90° | (0, 0, 1) | 水平向右 (ML+) |

个体 B-L 距离与标准值 4.1mm 的比值 `bl/4.1` 作为均匀缩放因子。后端校验范围 [3.0, 5.5]，前端滑块范围 [3.0, 5.0]。

## 6. 切片坐标

| 切面 | 固定轴 | 宽轴 | 高轴 |
|------|--------|------|------|
| 冠状 coronal | AP | ML | DV |
| 矢状 sagittal | ML | AP | DV |
| 水平 horizontal | DV | ML | AP |
| 电极 probe | — | 探针 AP/ML 投影 | DV |

电极切片当 `pitch=90°` 时与冠状切片重合。

## 7. 修改坐标逻辑时的验证

1. 测试 `Pitch=90°` — 电极切片应接近冠状切片
2. `coord.py` 与 `coords.js` 常量同步
3. 前后端方向向量公式一致
4. `B-L=4.1` 时与原始 CCF v3 对齐
