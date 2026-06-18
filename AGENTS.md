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
- 前端样式：`Frontend/css/styles.css`
- 后端入口：`Backend/main.py`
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

## 后端 main.py 地图

- FastAPI app、中间件、静态目录挂载：文件顶部。
- 前端与 favicon：`serve_frontend()`、`serve_favicon()`。
- 原始 CCF 查询：`get_voxel()`、`get_slice()`、`get_annotation_slice()`。
- Bregma/CCF 坐标变换：`_bregma_to_ccf()`、`_ccf_to_bregma()`。
- Bregma 对齐切片：`_bregma_slice_grid()`、`_get_bregma_aligned_slice()`。
- 前端使用的切片接口：`get_bregma_slice()`、`get_bregma_annotation_slice()`。
- 探针经过脑区采样：`get_probe_areas()`。
- 启动前端口检查：`_ensure_port_free()`。

## 当前重构策略

- 先维护 `AGENTS.md` 和函数地图，减少每次定位成本。
- `app.js` 暂时不一次性大拆，优先拆低耦合模块。
- 已拆出：
  - `Frontend/js/cache.js`：缓存容量常量、`setLruCache()`、`getLruCache()`。
  - `Frontend/js/slice-boundary.js`：2D 脑区边界检测、像素混合、膨胀描边。
  - `Frontend/js/probe-area-strip.js`：探针脑区条带 Canvas 绘制和响应式缩放。
- 推荐第一批拆分候选：
  - `probe-areas.js`：探针脑区请求、缓存、条带绘制。
  - `kinematics.js`：坐标变换和 `updateKinematics()` 相关计算。
- 拆分前保持行为不变；每拆一块都运行 `node --check Frontend/js/app.js`。

## 编码注意

- 本项目部分文件曾出现中文注释乱码或非法 UTF-8 字节。修改 JS 时优先使用 ASCII 日志和注释，避免引入新的编码问题。
- 如果浏览器报 `Invalid or unexpected token`，优先检查报错行附近字符串是否闭合，以及是否有替换字符落在字符串内部。
