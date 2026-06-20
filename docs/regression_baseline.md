# SAMCS Web 回归验证基准

> 建立日期：2026-06-20
> 用途：阶段三前端解耦前记录当前行为基准，每步重构后对照验证
> 注意：本文档描述的是**代码级可验证的行为约定**，可在不改动代码的前提下对照源码确认

## 1. 默认 3D 视图状态（初始加载后）

### 1.1 场景初始化

- `three-scene.js:19` — `scene.background = 0xffffff`（白色背景）
- `three-scene.js:29` — `camera.position = (7, 7, 7)`
- `three-scene.js:38` — `controls.target = (-1, -3, -1)`（聚焦 Bregma 附近）
- `three-scene.js:41` — 滚轮缩放禁用 (`enableZoom = false`)

### 1.2 脑模型

- `brain-model.js:43` — 加载 `brain_10um.glb`
- `brain-model.js:50-56` — 材质：半透明灰色，opacity=0.25，roughness=0.7
- `brain-model.js:74-75` — 初始加载时从 DOM `#sliderBL` 读取 B-L 值并缩放
- `app.js:370` — `slice3dMesh.visible` 取决于当前切片平面选择

### 1.3 探针初始位姿

- `index.html:69-78` — 滑块初始值：BL=4.1, AP=0, ML=0, DV=0, Pitch=90, Rot=0, Depth=0
- `probe-model.js:43-44` — 蓝色探针杆：圆柱体半径 0.03，长度 2.0
- `probe-model.js:66-68` — 红色引导虚线从针尖向前延伸 2.0 mm
- 初始进针方向：(0, -1, 0) 即垂直向下（Pitch=90）

### 1.4 面板初始状态

- `index.html:106` — `#threePane` 默认 `.active`（3D 视图可见）
- `index.html:116` — `#slicePane` 默认无 `.active`（2D 视图隐藏）
- `index.html:63` — 右侧控制面板默认折叠（无 `.open` 类）

## 2. 电极切片视图状态 (currentPlane = 'probe')

### 2.1 触发方式

- `index.html:42` — `<button data-plane="probe">` 位于 `#sliceViewBtns` 中
- `app.js:418-421` — `#sliceViewBtns` 点击事件委托到 `switchToSlice(plane)`

### 2.2 数据获取

- `data-fetch.js:112-120` — `currentPlane === 'probe'` 时使用 `/get_probe_slice` + `/get_probe_annotation_slice`
- 请求参数包含 `pitch, rot`（其他切面不含）
- cacheKey 由 `coords.js:88-101` 的 `getSliceKey` 生成，格式为 `bregma:probe:...`

### 2.3 切片渲染

- `slice-2d.js:196-211` — 如果 `renderOptions.probeOverlay` 存在，绘制红色实线（EntryPoint→TargetPoint）+ 红色圆点
- `slice-2d.js:213-225` — 如果 `renderOptions.contactTargetOverlay` 存在，绘制红色虚线（ContactPoint→TargetPoint）
- `app.js:293-322` — `getCurrentSliceRenderOptions` 在 `probe` 时额外计算 `probeOverlay` 和 `contactTargetOverlay`

### 2.4 十字线位置

- `coords.js:235-240` — probe 切面的 crossX/crossY 由 `projectProbeSlicePoint` 计算

## 3. ContactPoint 红点和红虚线显示规则

### 3.1 3D 红点

- `collision-detect.js:38-53` — 红色发光小球 (`0xff2d2d`, emissive，半径 0.04)
- `collision-detect.js:52` — 初始 `visible = false`
- `collision-detect.js:291-293` — 有接触时 `contactMarker.visible = true`

### 3.2 3D 红虚线

- `collision-detect.js:55-72` — 红色虚线材质 (`0xff2d2d`, dashSize=0.08, gapSize=0.05)
- `collision-detect.js:71` — 初始 `visible = false`
- `collision-detect.js:303-308` — `_updateContactLine()` 从 contactPoint 到 tipPoint 绘制虚线

### 3.3 触发条件

- `app.js:246-251` — `updateKinematics` 中 `try/catch` 包围，异常不影响切片
- `collision-detect.js:150-197` — `updateCollisionDetection` 函数完整流程
- 搜索起点从尖端后退 10mm（`collision-detect.js:159`）
- 搜索深度 20mm（`collision-detect.js:82` — `CONTACT_SEARCH_DEPTH_MM`）

### 3.4 过期响应保护

- `collision-detect.js:250` — `_applyContactData` 校验 `cacheKey !== _latestCacheKey`
- `collision-detect.js:220-222` — 新请求 abort 旧请求的 controller

### 3.5 2D 电极切片中 ContactPoint→TargetPoint 红虚线

- `app.js:308-319` — 当 `contactPoint.hasContact` 时设置 `options.contactTargetOverlay`
- `slice-2d.js:213-225` — `contactTargetOverlay` 使用 `setLineDash([8,5])` 红色虚线

## 4. 右侧控制面板与右上角脑区信息面板

### 4.1 右侧控制面板 (#stereotaxicPanel)

- `index.html:62-98` — 包含三个 `.ctrl-section`：EntryPoint / Depth / TargetPoint
- **不含任何 ContactPoint 相关字段**
- EntryPoint 滑块：BL, Rot, Pitch, AP, ML, DV（6 个）
- Depth 滑块：Depth（1 个）
- TargetPoint：只读显示 AP/ML/DV（`#tpAP`, `#tpML`, `#tpDV`）

### 4.2 右上角脑区信息面板 (#regionInfo3d)

- `index.html:53-59` — 包含 `#regionAcronym3d`（脑区缩写）、`#regionFullName3d`（全称）、`#contactPointInfo3d`（ContactPoint 坐标）
- `data-fetch.js:200-212` — `renderRegionInfo` 渲染脑区名称，**不显示 CCF 坐标**
- `app.js:142-154` — `updateContactPointDisplay` 仅显示 Bregma AP/ML/DV，**不显示 CCF 坐标**
- ContactPoint 无接触时显示 `"--"`

### 4.3 禁止事项确认

- [x] 右侧面板无 ContactPoint 字段
- [x] 右上角面板无 CCF 坐标
- [x] ContactPoint 仅显示 Bregma 毫米坐标

## 5. 探针坐标计算链（关键公式基准）

> 以下为阶段三提取 `probe-state.js` 时必须逐字保留的数学公式。
> 任何精度/顺序/符号变化视为行为回归。

### 5.1 进针方向（app.js 当前）

```javascript
const direction = new THREE.Vector3(0, -1, 0);
const actualPitch = 90 - pitch;
direction.applyAxisAngle(new THREE.Vector3(0, 0, 1), THREE.MathUtils.degToRad(actualPitch));
direction.applyAxisAngle(new THREE.Vector3(0, 1, 0), THREE.MathUtils.degToRad(-rot));
```

### 5.2 TargetPoint（app.js 当前）

```javascript
const entryPoint = new THREE.Vector3(ap, -dv, ml);
const targetPoint = entryPoint.clone().addScaledVector(direction, depth);
const tpAP = targetPoint.x;
const tpDV = -targetPoint.y;
const tpML = targetPoint.z;
```

### 5.3 Bregma → CCF 反算（app.js 当前）

```javascript
const { bregmaToCcf } = getTransformMatrices(bl);
const tipBregma = new THREE.Vector3(tpAP, tpDV, tpML);
const tipVoxel = tipBregma.clone().applyMatrix4(bregmaToCcf);
const vAP = Math.round(tipVoxel.x);
const vDV = Math.round(tipVoxel.y);
const vML = Math.round(tipVoxel.z);
```

## 6. 验证方法

重构前后对照以下代码路径：

| 验证点 | 文件 | 函数/位置 |
|--------|------|-----------|
| 滑块读取 | app.js → probe-state.js | `readProbeSliders()` |
| 方向计算 | app.js → probe-state.js | `computeProbeDirection()` |
| TargetPoint | app.js → probe-state.js | `computeTargetPoint()` |
| 体素反算 | app.js → probe-state.js | `computeTargetVoxel()` |
| ContactPoint 规则 | collision-detect.js | 不修改 |
| 右侧面板 | index.html | 不修改 |
| 右上角面板 | app.js:142-154 | 不修改 |
| 2D 电极切片 | slice-2d.js:213-225 | 不修改 |

---

> 基准记录时间：2026-06-20
> 下次更新：阶段三每步完成后追加验证记录
