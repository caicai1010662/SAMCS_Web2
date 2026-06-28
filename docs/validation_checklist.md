# SAMCS Web 手动验收清单

> 用于每次代码修改后、发布前的手动功能验证。
> 按顺序逐项检查，通过打 [通过]，失败记录原因。

## 1. 后端启动

- [ ] 1.1 执行 `python Backend/main.py`，后端正常启动
- [ ] 1.2 终端显示 `全量加载成功！小鼠脑图谱维度: (1320, 800, 1140)`
- [ ] 1.3 终端显示 `Uvicorn running on http://127.0.0.1:8000`
- [ ] 1.4 若端口被占用，自动释放旧进程

## 2. API 端点

### 2.1 基础

- [ ] 2.1.1 `GET /` 返回 200，浏览器显示主页面
- [ ] 2.1.2 `GET /get_voxel?x=520&y=44&z=570` 返回 `{"status":"success","region_id":1}`（Bregma 点为背景）

### 2.2 切片

- [ ] 2.2.1 `GET /get_bregma_slice?plane=coronal&ap=0` 返回 200，二进制数据
- [ ] 2.2.2 `GET /get_bregma_slice?plane=sagittal&ml=0` 返回 200
- [ ] 2.2.3 `GET /get_bregma_slice?plane=horizontal&dv=0` 返回 200
- [ ] 2.2.4 `GET /get_probe_slice?pitch=90&rot=0` 返回 200（垂直 = 冠状尺寸）
- [ ] 2.2.5 `GET /get_probe_slice?pitch=45&rot=30` 返回 200（斜切尺寸不同）
- [ ] 2.2.6 非法切面 `plane=invalid` 返回 400 `{"detail":"非法切面类型"}`
- [ ] 2.2.7 B-L 越界 `bl=10` 返回 400

### 2.3 脑区查询

- [ ] 2.3.1 `GET /get_probe_areas?ap=0&ml=0&dv=0&pitch=90&rot=0&bl=4.1&depth=2.0` 返回 `segments` 列表
- [ ] 2.3.2 返回字段包含 `segments`、`insertion_depth`、`max_depth`、`axis_start`、`axis_end`
- [ ] 2.3.3 探针在脑外时返回 `segments:[]`，`insertion_depth:0`，仍含 `max_depth`

### 2.4 ContactPoint

- [ ] 2.4.1 `GET /get_surface_contact?ap=0&ml=0&dv=-1&pitch=90&rot=0` 返回 `"has_contact":true`
- [ ] 2.4.2 返回字段包含 `has_contact`、`bregma`、`ccf`、`distance_from_tip`
- [ ] 2.4.3 `bregma` 包含 `ap`、`dv`、`ml` 三个子字段
- [ ] 2.4.4 `ccf` 包含 `ap`、`dv`、`ml` 三个子字段
- [ ] 2.4.5 探针完全在脑外时返回 `"has_contact":false`，`bregma:null`，`ccf:null`

## 3. 3D 视图

- [ ] 3.1 页面加载后 3D 脑模型显示（半透明灰色）
- [ ] 3.2 鼠标左键拖拽旋转脑模型
- [ ] 3.3 鼠标右键拖拽平移脑模型
- [ ] 3.4 蓝色探针杆可见，红色引导虚线可见
- [ ] 3.5 坐标轴指示器可见（红=AP，蓝=DV，绿=ML）
- [ ] 3.6 右下角 3D 切片按钮始终蓝底选中，默认显示"3D冠状"
- [ ] 3.7 点击 3D 切片按钮 -> 按"3D冠状/3D矢状/3D水平/3D探针"循环

## 4. 探针交互

- [ ] 4.1 拖动 AP 滑块 -> 3D 探针沿前后方向移动
- [ ] 4.2 拖动 ML 滑块 -> 3D 探针沿左右方向移动
- [ ] 4.3 拖动 DV 滑块 -> 3D 探针沿深度方向移动
- [ ] 4.4 拖动 Pitch 滑块 -> 3D 探针倾斜角度变化
- [ ] 4.5 拖动 Rot 滑块 -> 3D 探针旋转角度变化
- [ ] 4.6 拖动 Depth 滑块 -> TargetPoint 深度变化
- [ ] 4.7 滑块数值显示实时更新（`#valAP` 等，3 位小数）
- [ ] 4.8 TargetPoint 数值实时更新（`#tpAP`、`#tpML`、`#tpDV`，3 位小数）
- [ ] 4.9 连续拖动 Depth 时，右上角脑区名称不等待切片加载完成即可跟随 TargetPoint 更新

## 5. 2D 切片视图

- [ ] 5.1 点击"冠状切片"按钮 -> 2D 切片大图显示
- [ ] 5.2 点击"矢状切片"按钮 -> 矢状面 2D 图显示
- [ ] 5.3 点击"水平切片"按钮 -> 水平面 2D 图显示
- [ ] 5.3.1 矢状面 2D 大图左右方向正确，嗅球位于右侧
- [ ] 5.3.2 水平面 2D 大图顺时针旋转 90°，黄色脑区在左侧、绿色脑区在右侧
- [ ] 5.4 再次点击同一按钮 -> 返回 3D 视图（toggle）
- [ ] 5.5 右下角"灰度模板"按钮 -> 二态循环（灰度模板/脑区着色）
- [ ] 5.6 冠状/矢状/水平 2D 切片显示蓝色十字线定位，交汇蓝点带白色圆环
- [ ] 5.7 脑区着色模式仅显示少量纯黑色脑区缩写标签，灰度模板模式不显示脑区名称
- [ ] 5.8 2D 切片支持鼠标滚轮缩放、拖拽平移和双击复位；切换切面时自动恢复适配视图
- [ ] 5.9 2D 切片缩放基于 Canvas 原始像素尺寸适配，不放大已缩小后的 CSS 图像
- [ ] 5.10 2D 切片放大到 6X 时，脑区轮廓、标签、十字点和探针覆盖层保持清晰且不随底图位图发糊
- [ ] 5.11 脑区着色模式下所有脑区轮廓使用统一屏幕空间细线绘制，放大到 6X 后线宽不随 atlas 像素缩放变粗
- [ ] 5.12 放大 2D 切片时脑区轮廓显示为连续细线，不出现离散点状边界
- [ ] 5.13 放大 2D 切片后脑区标签数量随显示空间增加而增加，小脑区标签在空间足够时可以显示
- [ ] 5.14 灰度模板模式下也显示脑区轮廓，但不显示脑区标签

## 6. 电极切片

- [ ] 6.1 点击"电极切片"按钮 -> 2D 电极切片大图显示
- [ ] 6.2 电极切片显示蓝色探针杆（实线，shaftTail -> TargetPoint）
- [ ] 6.3 电极切片显示 ContactPoint 蓝点 + ContactPoint -> TargetPoint 蓝色虚线
- [ ] 6.4 切换 Pitch/Rot 后电极切片宽度变化
- [ ] 6.5 `Pitch=90` 时电极切片与冠状切片视觉接近
- [ ] 6.6 电极切片显示红色引导虚线（TargetPoint 沿进针方向向前延伸）
- [ ] 6.7 电极切片不显示十字线
- [ ] 6.8 电极切片探针覆盖层视觉简约：蓝杆实线 + ContactPoint 蓝虚线 + 红色引导虚线，与 3D 探针风格一致
- [ ] 6.9 3D 冠状/矢状/水平/探针切片纹理显示对应脑区轮廓

## 7. ContactPoint 显示

- [ ] 7.1 探针方向与脑表面有交点 -> 3D 视图显示蓝色标记点
- [ ] 7.2 蓝色虚线连接 ContactPoint 蓝点与探针末端
- [ ] 7.3 ContactPoint 蓝点和蓝色虚线跟随探针位姿实时同步
- [ ] 7.4 探针移出脑外 -> ContactPoint 蓝点和蓝色虚线隐藏
- [ ] 7.5 右上角 `#contactPointInfo3d` 有接触时显示 `ContactPoint: AP x.xxx  ML x.xxx  DV x.xxx`
- [ ] 7.6 无接触时显示 `ContactPoint: --`

## 8. 显示规则合规

- [ ] 8.1 右侧控制面板 `#stereotaxicCtrls` 不含 ContactPoint 字段
- [ ] 8.2 右上角脑区信息 `#regionInfo3d` 不含 CCF 坐标
- [ ] 8.3 ContactPoint 仅显示 Bregma AP/ML/DV，不显示 CCF
- [ ] 8.4 右上角有接触时显示脑区缩写+全称（如 `MOp  -  Primary motor area`）
- [ ] 8.5 探针越界时右上角显示红色"探针位于脑外" + 灰色"拖动滑块移回脑内"

## 9. 探针脑区条带

- [ ] 9.1 左侧 Canvas `#probeAreaStrip` 显示脑区彩色分段
- [ ] 9.2 条带有深度刻度线（0.0 ~ 2.0 mm，每 0.2mm 一个 tick）
- [ ] 9.3 条带内绘制脑区缩写标签
- [ ] 9.4 顶部蓝色标记线（插入点指示）
- [ ] 9.5 拖动滑块后条带实时更新

## 10. 错误与边界

- [ ] 10.1 探针移出脑体积范围 -> 3D 切片平面隐藏，2D Canvas 清空
- [ ] 10.2 探针移出脑体积 -> 右上角显示越界提示
- [ ] 10.3 探针移回脑内 -> 恢复所有正常显示
- [ ] 10.4 浏览器 Console 无红色报错（特别是 JS 语法错误）
- [ ] 10.5 快速拖动滑块不卡顿，不堆积网络请求（Network 面板检查）

## 11. 语法与格式

- [ ] 11.1 `python -m py_compile Backend/main.py` 通过
- [ ] 11.2 `python -m py_compile Backend/core/*.py` 全部通过
- [ ] 11.3 `python -m py_compile Backend/routes/*.py` 全部通过
- [ ] 11.4 `node --check Frontend/js/*.js` 全部通过（19 个文件）
- [ ] 11.5 `git diff --check` 无空白错误
- [ ] 11.6 无真实乱码（`rg "鈥|灏|..."` 仅在 CLAUDE.md 中命中自身）

---

> 最后更新：2026-06-28
