# SAMCS Web - AI 编程助手指南

这份文档供 Claude Code 和其他 AI 编程助手阅读。每次修改项目前，请先阅读本文档。

本项目包含大量简体中文注释、中文界面文本和 Windows 环境下的文件操作。编码安全是强制要求。

## 强制编码规则

仓库内所有文本源码文件默认必须保存为 **UTF-8 无 BOM**，除非某个外部工具明确要求其他编码。

文本源码文件包括：

- `*.py`
- `*.js`
- `*.html`
- `*.css`
- `*.md`
- `*.txt`
- `*.csv`

编辑包含中文的文件前，必须遵守：

1. 先确认文件可以按 UTF-8 正常读取。
2. 如果看到疑似乱码，例如 `鈥`、`灏`、`鑴`、`锛`、`涓`，不要继续普通编辑。
3. 先从 git 恢复，或从可信来源重建正确文本，再做功能修改。
4. 不要把已经乱码的文件再次保存回磁盘。

在 Windows PowerShell 下尤其注意：

- 优先使用能保持 UTF-8 的工具。
- 不要随手使用 `Get-Content | Set-Content` 重写包含中文的文件，除非显式控制编码。
- 不要为了小改动整文件重写 HTML、JS、CSS、Python 或 Markdown。
- 小改动优先只 patch 相关行。

推荐检查命令：

```powershell
python -m py_compile Backend\main.py
node --check Frontend\js\app.js
node --check Frontend\js\collision-detect.js
node --check Frontend\js\slice-2d.js
git diff --check
```

疑似乱码扫描：

```powershell
rg "鈥|灏|鑴|锛|涓|鎺|鍚|绔|鏂|闈|姣|浣" -n --glob "*.py" --glob "*.js" --glob "*.html" --glob "*.css" --glob "*.md"
```

如果扫描命中本来应该显示正常中文的文件，必须人工检查后再编辑。

## 项目概览

SAMCS Web 是基于 Allen CCF v3 小鼠脑图谱的脑立体定位导航 Web 应用。

主要功能：

- 3D 半透明脑模型渲染。
- 探针位姿控制：AP、ML、DV、Pitch、Rot、B-L、Depth。
- Bregma 对齐的 2D 切片：冠状、矢状、水平。
- 沿探针轴线生成的 2D 电极切片。
- 探针脑区条带与 TargetPoint 查询。
- 探针轴线与脑表面 ContactPoint 碰撞检测。

## 技术栈

| 层级 | 技术 |
| --- | --- |
| 后端 | FastAPI、uvicorn、numpy |
| 前端 3D | Three.js 0.160 ES Modules |
| 前端 2D | Canvas 2D |
| CSV 解析 | PapaParse |
| 数据 | Allen CCF v3，10 um 体素，维度 `(1320, 800, 1140)` |

## 启动方式

后端：

```powershell
cd D:\MyRobot\SAMCS_Web\SAMCS_Web2
python Backend\main.py
```

后端启动时会将约 4.5 GB 脑图谱数据加载到 RAM。`Backend/main.py` 应该先释放配置端口，再加载体数据，避免旧的 uvicorn 进程占用 `8000` 端口导致手动清理。

默认访问地址：

```text
http://127.0.0.1:8000
```

## 重要路径

```text
Backend/
  main.py                    FastAPI app、中间件、路由注册、启动入口
  core/
    __init__.py              包导出与模块说明
    config.py                路径、HOST、PORT
    volumes.py               脑图谱体数据加载
    coord.py                 Bregma/CCF 坐标变换与切片采样
    probe_sampling.py        探针脑区采样与脑表面接触点搜索
    slice_rendering.py       切片 RGBA 渲染与脑区轮廓提取
  routes/
    static.py                前端与静态资源路由
    slices.py                2D 切片路由 (12 端点)
    regions.py               体素、探针脑区、ContactPoint 路由 (3 端点)

Frontend/
  index.html                 应用页面骨架
  css/
    styles.css               CSS 入口
    views-3d.css             3D 视图与脑区/ContactPoint 覆盖层
    views-2d.css             2D 视图布局
  js/
    app.js                   应用编排与 UI 事件绑定
    probe-state.js           探针滑块读取与派生状态计算（纯函数）
    ui-state.js              UI 文本显示更新（纯 DOM 操作）
    coords.js                前端 Bregma/CCF 坐标变换
    brain-model.js           GLB 脑模型加载与缩放
    probe-model.js           3D 探针模型
    collision-detect.js      ContactPoint 前端模块
    slice-2d.js              2D Canvas 渲染
    slice-3d.js              3D 切片平面渲染
    slice-labels.js          2D 切片脑区缩写标签
    slice-boundary.js        层级化脑区边界检测+轮廓描边
    slice-contour-path.js    边界线段→轮廓路径简化
    slice-viewport.js        2D Canvas 缩放/平移视口
    region-tree.js           Allen CCF 本体树 LCA 查询
    probe-area-strip.js      探针脑区条带 Canvas 渲染
    probe-areas.js           探针脑区数据缓存请求
    three-scene.js           Three.js 场景初始化
    data-fetch.js            数据请求与缓存编排
    cache.js                 LRU 缓存工具

docs/                        项目文档
  architecture.md            项目架构与模块职责
  coordinate_system.md       坐标体系与变换公式
  api.md                     全部 API 端点文档
  data_preparation.md        数据来源与加载模式
  hierarchical_boundary_design.md  层级化脑区轮廓渲染实现方案
  slice_labels_design.md     切片脑区标签放置设计
  validation_checklist.md    手动验收清单（55+ 项）
```

大体数据位置：

```text
C:\SAMCS_Data\
  annotation_volume_10um_by_index.npy
  template_volume_10um.npy
```

## 坐标约定

面向用户显示时使用 Bregma 毫米坐标。

访问脑图谱体素时使用 CCF 体素坐标。

后端和前端需要在概念上保持一致的关键常量：

- `BREGMA_CCF = (520, 44, 570.5)`
- `STD_BL_DIST = 4.1`
- 体素尺寸 = `0.01 mm`
- 图谱旋转角 = `5 degrees`

修改坐标数学时，必须同步检查后端和前端：

- 后端：`Backend/core/coord.py`、`Backend/core/probe_sampling.py`
- 前端：`Frontend/js/coords.js`、`Frontend/js/probe-state.js`、`Frontend/js/app.js`、`Frontend/js/collision-detect.js`

至少测试一个 `Pitch = 90` 的位姿，因为此时电极切片应接近冠状切片。

## ContactPoint 功能约定

ContactPoint 表示探针轴线首次进入脑表面的点。

后端：

- `Backend/core/probe_sampling.py`
- `find_surface_contact(...)`
- 路由：`GET /get_surface_contact`

前端：

- `Frontend/js/collision-detect.js`
- ContactPoint 标记点使用蓝色。
- 蓝色虚线连接 ContactPoint 与探针末端。
- 右上角脑区信息面板只显示 Bregma AP/ML/DV。
- 右侧探针参数控制面板不能显示 ContactPoint 字段。
- 右上角脑区信息面板不能显示 CCF 坐标。
- 2D 电极切片大图中，需要绘制 ContactPoint 到 TargetPoint 的蓝色虚线，样式复用 3D 中探针末端到蓝点的虚线。

ContactPoint 的 3D 视觉位置必须与当前前端探针轴线同步。后端异步响应如果过期，必须丢弃，不能覆盖最新位姿。

## 性能规则

拖动滑块时，不要引入每帧请求后端的行为。

优先复用现有缓存与取消请求模式：

- `Frontend/js/cache.js`
- `AbortController`
- request id 或 cache key 过期响应保护

ContactPoint 碰撞检测不能阻断或破坏：

- 探针位姿更新
- 2D 切片加载
- 3D 渲染
- 探针脑区条带加载

如果 ContactPoint 检测失败，必须隔离错误，保持核心应用可用。

## 代码修改规则

改动必须聚焦当前任务。

修 bug 时不要顺手重构无关模块。

除非用户明确要求，不要移除旧行为。

不要覆盖用户已有改动。大改前先检查：

```powershell
git status --short
```

优先小范围 patch。包含中文的文件尤其不要整文件重写。

JavaScript 规则：

- 保持现有 ES Module 风格。
- 可选 DOM 元素要有空值保护。
- 后端异步返回数据必须做防御性校验。

Python 规则：

- 路由层保持轻量。
- 坐标与采样逻辑放在 `Backend/core/`。
- 合理使用 numpy，但不能让启动或滑块交互明显变慢。

## 注释规则

中文注释是允许且推荐的。

注释应解释非显然决策的原因，不要复述简单代码。

避免使用花式 Unicode 分隔线。ASCII 分隔线在 Windows 工具链下更稳。

推荐：

```python
# 从探针尖端后方开始搜索，确保找到的是脑表面入口点，而不是穿出点。
```

避免：

```python
# i 加 1
```

## 完成前检查清单

每次完成修改前：

1. 对改过的 Python 和 JavaScript 文件运行语法检查。
2. 运行 `git diff --check`。
3. 检查 `git diff`，确认没有意外乱码。
4. 如果改了后端，至少启动一次 `python Backend\main.py`。
5. 如果改了前端渲染，手动检查浏览器画面或截图。
6. 确认 ContactPoint 显示规则仍然成立：
   - 右侧控制面板不显示 ContactPoint。
   - 右上角脑区信息面板不显示 CCF。
   - 3D 蓝点和蓝色虚线随探针位姿同步。
   - 2D 电极切片绘制 ContactPoint 到 TargetPoint 的蓝色虚线。

## 已知坑点

- Windows 终端可能把 UTF-8 中文显示成乱码，但这不一定代表文件本身坏了。不要只凭终端显示判断。
- 真正已经 mojibake 的文件，必须先修复文本，再做功能改动。
- `HEAD /` 可能返回 `405 Method Not Allowed`；测试首页请使用 `GET /`。
- 后端启动会加载大型体数据，所以必须先释放端口，再加载数据。
