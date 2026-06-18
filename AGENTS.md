# 项目协作记忆

- 默认使用简体中文回答用户，除非用户明确要求使用其他语言。
- 代码改动优先小步提交思路：先定位、再做窄范围修改、最后运行可用的语法或功能检查。
- 不要随意改动 `Data/` 下的大体积数据文件和用户已有的未提交变更。

## 项目概览

- 前端入口：`Frontend/index.html`
- 前端核心逻辑：`Frontend/js/app.js`
- 前端缓存工具：`Frontend/js/cache.js`
- 探针脑区条带绘制：`Frontend/js/probe-area-strip.js`
- 2D 边界绘制工具：`Frontend/js/slice-boundary.js`
- 前端样式入口：`Frontend/css/styles.css`
- 后端入口：`Backend/main.py`
- 后端配置：`Backend/core/config.py`
- 后端数据加载：`Backend/core/volumes.py`
- 后端探针采样算法：`Backend/core/probe_sampling.py`
- 3D 模型生成脚本：`Backend/make_3d_model.py`
- 静态托管：后端默认从 `Frontend/`、`Data/` 提供前端和模型资源。

## 常用命令

- 启动服务：`python Backend/main.py`
- 默认访问：`http://127.0.0.1:8000`
- 前端语法检查：`node --check Frontend/js/app.js`
- 搜索函数：`rg -n "^function |^async function " Frontend/js/app.js`
- 搜索后端路由：`rg -n "^@app|^def " Backend/main.py`

## 前端 app.js 地图

- 全局状态和 DOM 引用：文件顶部，约 40-100 行。
- 坐标转换和缓存 Key：约 128-232 行。
- 脑区字典加载：`autoLoadDictionary()`。
- Three.js 场景初始化：约 303 行开始。
- 脑模型加载和缩放：`loadBrainModel()`、`applyBrainScale()`。
- 3D 切片面：`updateSlice3dMesh()`、`refreshSlice3D()`。
- 主视图切换和控件事件：`setMainView()` 附近。
- 2D/3D 数据请求：`loadSliceData()`、`updateRegionInfo()`。
- 探针脑区条带：`fetchProbeAreas()`、`drawProbeAreaStrip()`、`updateProbeAreaStripSize()`。
- 运动学主流程：`updateKinematics()`。
- 2D 切片渲染：`getSliceGeometry()`、`drawSliceForPlane()`、`draw2DCanvas()`。

## 前端 CSS 地图

- `Frontend/css/styles.css`：CSS 入口，仅通过 `@import` 组织模块。
- `Frontend/css/tokens.css`：主题变量、颜色、边框、圆角、过渡。
- `Frontend/css/base.css`：`html` / `body` 基础排版和页面 reset。
- `Frontend/css/layout.css`：sidebar、workspace、topBar、toolBar、stage、主视图按钮。
- `Frontend/css/controls.css`：表单标签、数值、checkbox、range slider、精度按钮、图层控制。
- `Frontend/css/views.css`：2D 切片、3D 容器、立体定位控件、脑区名称、切面按钮、加载文字。
- `Frontend/css/probe-strip.css`：探针脑区条带 `#probeAreaStrip`。

## 后端模块地图

- `Backend/main.py`：FastAPI app 初始化、中间件、路由注册、uvicorn 启动。
- `Backend/core/config.py`：项目路径、数据文件路径、HOST/PORT。
- `Backend/core/volumes.py`：Allen CCF `.npy` 文件 mmap 加载。
- `Backend/core/coord.py`：Bregma/CCF 坐标变换、切片网格、体数据采样。
- `Backend/core/probe_sampling.py`：沿探针轨迹采样脑区并压缩为分段。
- `Backend/routes/static.py`：前端页面、favicon、`/models`、`/css`、`/js` 静态资源。
- `Backend/routes/slices.py`：`/get_bregma_slice`、`/get_bregma_annotation_slice`、原始 CCF 切片接口。
- `Backend/routes/regions.py`：`/get_voxel`、`/get_probe_areas` HTTP 路由层。

## 当前重构策略

- 先维护 `AGENTS.md` 和函数地图，减少每次定位成本。
- `app.js` 暂时不一次性大拆，优先拆低耦合模块。
- 已拆出：
  - `Frontend/js/cache.js`：缓存容量常量、`setLruCache()`、`getLruCache()`。
  - `Frontend/js/slice-boundary.js`：2D 脑区边界检测、像素混合、膨胀描边。
  - `Frontend/js/probe-area-strip.js`：探针脑区条带 Canvas 绘制和响应式缩放。
  - `Frontend/css/*.css`：CSS 按 tokens/base/layout/controls/views/probe-strip 拆分，`styles.css` 保持入口。
  - `Backend/core/config.py`：后端路径和运行端口配置。
  - `Backend/core/volumes.py`：后端 atlas 体数据 mmap 加载。
  - `Backend/core/probe_sampling.py`：后端探针轨迹脑区采样算法。
  - `Backend/routes/static.py`：前端和静态资源路由。
- 推荐第一批拆分候选：
  - `probe-areas.js`：探针脑区请求、缓存、条带绘制。
  - `kinematics.js`：坐标变换和 `updateKinematics()` 相关计算。
- 拆分前保持行为不变；每拆一块都运行 `node --check Frontend/js/app.js`。

## 编码注意

- 本项目部分文件曾出现中文注释乱码或非法 UTF-8 字节。修改 JS 时优先使用 ASCII 日志和注释，避免引入新的编码问题。
- 如果浏览器报 `Invalid or unexpected token`，优先检查报错行附近字符串是否闭合，以及是否有替换字符落在字符串内部。
