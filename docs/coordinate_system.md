# SAMCS Web 坐标系统

> 说明 Bregma 毫米坐标、CCF 体素坐标、Three.js 渲染坐标之间的关系和变换方法。
> 前后端数学公式必须保持一致，修改任一端的常量需同步更新另一端。

## 1. 三个坐标空间

| 空间 | 轴定义 | 单位 | 范围 | 用途 |
|------|--------|------|------|------|
| **Bregma 毫米** | AP (前+后-), DV (腹+背-), ML (右+左-) | mm | ~ -8.5~6.0 (AP) | 用户交互、UI 显示 |
| **CCF 体素** | AP [0,1319], DV [0,799], ML [0,1139] | 体素 (10μm) | 整数索引 | 脑图谱数据访问 |
| **Three.js 世界** | X=AP, Y=-DV, Z=ML | 浮点 (≈mm) | 无界 | 3D 渲染 |

## 2. 关键常量

| 常量 | 值 | 说明 |
|------|-----|------|
| `BREGMA_CCF` | `(520.0, 44.0, 570.5)` | Bregma 点在 CCF 体素空间中的坐标 |
| `SCALE_MM` | `(-1.031/100, 0.885/100, 0.952/100)` | 各向异性缩放系数（体素->毫米） |
| `ROTATION_DEG` | `5` | Z 轴偏转角（CCF->Bregma 正向旋转） |
| `STD_BL_DIST` | `4.1` | C57BL/6J 标准 Bregma-Lambda 距离 (mm) |
| `AP_SIZE` | `1320` | CCF 体积 AP 轴体素数 |
| `DV_SIZE` | `800` | CCF 体积 DV 轴体素数 |
| `ML_SIZE` | `1140` | CCF 体积 ML 轴体素数 |
| 体素尺寸 | `0.01 mm` | 10 μm |

## 3. 变换公式

### 3.1 CCF 体素 -> Bregma 毫米（正向变换）

```text
Step 1: 平移  -  减去 Bregma 原点 CCF 坐标
    t_ap = ccf_ap - 520.0
    t_dv = ccf_dv - 44.0
    t_ml = ccf_ml - 570.5

Step 2: 各向异性缩放  -  体素->毫米（含个体 B-L 校正）
    scale_factor = bl_mm / 4.1
    rx = t_ap × (-1.031/100) × scale_factor
    ry = t_dv × ( 0.885/100) × scale_factor
    rz = t_ml × ( 0.952/100) × scale_factor

Step 3: 绕 Z 轴旋转 +5°（Allen 标准偏转角）
    theta = 5° -> radians
    bregma_ap = rx × cos(theta) - ry × sin(theta)
    bregma_dv = rx × sin(theta) + ry × cos(theta)
    bregma_ml = rz
```

### 3.2 Bregma 毫米 -> CCF 体素（逆向变换）

```text
Step 1: 绕 Z 轴旋转 -5°
    theta = -5° -> radians
    rx = bregma_ap × cos(theta) - bregma_dv × sin(theta)
    ry = bregma_ap × sin(theta) + bregma_dv × cos(theta)
    rz = bregma_ml

Step 2: 反缩放
    scale_factor = bl_mm / 4.1
    sx = rx / ((-1.031/100) × scale_factor)
    sy = ry / (( 0.885/100) × scale_factor)
    sz = rz / (( 0.952/100) × scale_factor)

Step 3: 反平移  -  加回 Bregma 原点
    ccf_ap = sx + 520.0
    ccf_dv = sy + 44.0
    ccf_ml = sz + 570.5

Step 4: 四舍五入为整数体素索引
```

### 3.3 前端 Matrix4 实现

前端使用 Three.js 的 `Matrix4` 组合变换（与后端数学等价）：

```javascript
const matTranslate = new Matrix4().makeTranslation(-520, -44, -570.5);
const matScale = new Matrix4().makeScale(
    (-1.031/100) × scaleFactor,
    ( 0.885/100) × scaleFactor,
    ( 0.952/100) × scaleFactor
);
const matRotate = new Matrix4().makeRotationZ(degToRad(5));

// CCF -> Bregma = R × S × T
const ccfToBregma = matRotate × matScale × matTranslate;

// Bregma -> CCF = (R × S × T)⁻¹
const bregmaToCcf = ccfToBregma.invert();
```

## 4. Three.js 世界坐标

Three.js 使用右手系（Y 轴向上），Bregma 使用解剖学轴系。

| Bregma 轴 | Three.js 轴 | 变换 |
|-----------|-------------|------|
| AP | X | `ap` -> `x = ap` |
| DV | Y | `dv` -> `y = -dv`（翻转符号） |
| ML | Z | `ml` -> `z = ml` |

**示例：** Bregma 点 `(ap=0, dv=0, ml=0)` -> Three.js 世界 `(0, 0, 0)`。
Bregma 点 `(ap=0, dv=5, ml=0)`（腹侧 5mm）-> Three.js 世界 `(0, -5, 0)`。

## 5. 进针方向

### 5.1 方向向量计算

进针方向同时在后端（`probe_sampling.py: _compute_probe_direction`）和前端（`probe-state.js: computeProbeDirection`）计算，二者数学等价。

```
初始方向: (0, -1, 0)   <- Three.js Y 轴向下 = DV 腹侧
绕 Z 轴旋转 (90 - pitch)
绕 Y 轴旋转 -rot

典型案例:
  pitch=90, rot=0   -> direction=(0, -1, 0)  垂直向下
  pitch=0,  rot=0   -> direction=(1, 0, 0)   水平向前 (AP+)
  pitch=0,  rot=90  -> direction=(0, 0, 1)   水平向右 (ML+)
```

### 5.2 B-L 缩放

个体 Bregma-Lambda 距离与标准 C57BL/6J 值 (4.1 mm) 的比值 `bl/4.1` 作为均匀缩放因子，应用于各向异性缩放系数。

B-L 有效范围：`[3.0, 5.5]` mm（后端校验），`[3.0, 5.0]` mm（前端滑块范围）。

## 6. 切片坐标

### 6.1 Bregma 对齐切片

| 切面 | 固定轴 | 宽轴 | 高轴 |
|------|--------|------|------|
| 冠状 (coronal) | AP | ML | DV |
| 矢状 (sagittal) | ML | AP | DV |
| 水平 (horizontal) | DV | ML | AP |

切面坐标 = 用户指定的 Bregma 毫米值，前端通过 `getSliceKey()` 生成缓存键。

### 6.2 电极切片 (probe)

电极切片沿探针水平投影方向展开。宽度覆盖整个脑体积在该方向上的投影。

- X 轴 = 探针方向在 Bregma AP/ML 平面上的投影
- Y 轴 = Bregma DV（全脑范围）
- 中心 = 当前 TargetPoint

当 `pitch=90` 时电极切片与冠状切片重合（仅宽度取整方式略有差异）。

## 7. 修改坐标逻辑时的验证

1. 至少测试 `Pitch=90` 的位姿  -  电极切片应接近冠状切片
2. 后端 `coord.py` 和前端 `coords.js` 的常量必须同步
3. 前后端方向向量公式必须一致
4. B-L=4.1 时应与原始 CCF v3 数据对齐
