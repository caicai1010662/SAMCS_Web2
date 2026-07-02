# SAMCS Web - AI 编程助手指南

> 每次修改前必须阅读。本项目含大量中文注释与 Windows 文件操作，编码安全是强制要求。

## 强制编码规则

所有文本源码（`*.py|*.js|*.html|*.css|*.md|*.txt|*.csv`）必须保存为 **UTF-8 无 BOM**。

编辑包含中文的文件前：

1. 确认 UTF-8 可正常读取。
2. 若看到乱码字符 `鈥灏鑴锛涓鎺鍚绔鏂闈姣浣`，立即从 git 恢复，不可继续编辑。
3. 不用 `Get-Content | Set-Content` 重写含中文文件；小改动优先 patch 相关行。

```powershell
# 快速语法检查
python -m py_compile backend\main.py backend\core\*.py backend\routes\*.py
node --check frontend\js\*.js
git diff --check

# 乱码扫描
rg "鈥|灏|鑴|锛|涓|鎺|鍚|绔|鏂|闈|姣|浣" -n --glob "*.py" --glob "*.js" --glob "*.html" --glob "*.css" --glob "*.md"
```

## 项目定位

基于 Allen CCF v3 小鼠脑图谱的脑立体定位导航 Web 应用。后端 FastAPI + numpy，前端 Three.js + Canvas 2D，体素 10μm，维度 `(1320, 800, 1140)`。

## 项目结构

```text
backend/
  main.py              FastAPI 入口、端口管理
  make_3d_model.py     GLB 模型离线生成
  core/
    config.py          路径与端口
    volumes.py         体数据全量加载 (~4.5 GB RAM)
    coord.py           Bregma/CCF 坐标变换与切片采样
    probe_sampling.py  探针脑区采样与 ContactPoint 搜索
    slice_rendering.py 切片 RGBA 渲染与轮廓提取
  routes/
    static.py          静态资源
    slices.py          切片 API (10 个业务端点)
    regions.py         脑区/探针 API (3 个业务端点)

frontend/
  index.html           页面骨架
  css/                 5 个样式模块
  js/                  18 个 ES Module
    app.js             应用编排入口
    coords.js          Bregma/CCF 变换 (前端版)
    probe-state.js     探针位姿派生 (纯函数)
    probe-input-state.js 探针输入模式 (Manual/External)
    collision-detect.js ContactPoint 检测与标记
    slice-2d.js        2D 切片渲染管线 (含内联边界检测)
    slice-labels.js    脑区标签放置
    slice-viewport.js  缩放/平移视口
    slice-3d.js        3D 切片平面 (Canvas→Texture)
    data-fetch.js      数据请求编排 (LRU+AbortController)
    probe-areas.js     探针脑区条带状态与绘制调度
    probe-area-strip.js 条带 Canvas 渲染
    probe-axis-cache.js 高频率 Depth O(1) 查表缓存
    brain-model.js     GLB 脑模型加载
    probe-model.js     3D 探针模型
    three-scene.js     场景/相机/光照/坐标轴
    cache.js           LRU 缓存
    ui-state.js        UI 文本更新

docs/                 7 份参考文档 (架构/坐标/API/数据/轮廓/标签/验收清单)
data/                 GLB 模型 + CSV 字典 (.npy 在 C:/SAMCS_Data/)
```

## 坐标关键常量

前后端必须保持一致 (`coord.py` ↔ `coords.js` + `probe-state.js`)：

| 常量 | 值 |
|------|-----|
| `BREGMA_CCF` | `(520, 44, 570.5)` |
| `STD_BREGMA_LAMBDA_DISTANCE` | `4.1` |
| 体素尺寸 | `0.01 mm` |
| 图谱旋转角 | `5°` |
| Three.js 映射 | `X=AP, Y=-DV, Z=ML` |

修改坐标逻辑时，必须测试 `Pitch=90°`（此时电极切片 ≈ 冠状切片）。

## ContactPoint 显示规则

ContactPoint = 探针轴线首次进入脑表面的点。**强制规则：**

- 3D 标记点：**蓝色**
- 3D 连接线：探针末端→ContactPoint **蓝色虚线**
- 2D 电极切片：ContactPoint→TargetPoint **蓝色虚线**
- 右上角信息面板：仅显示 Bregma AP/ML/DV，**不显示 CCF 坐标**
- 右侧控制面板：**不能出现** ContactPoint 字段
- 后端过期响应必须丢弃，不覆盖最新位姿
- ContactPoint 检测失败不能阻断探针位姿、切片、渲染等其他模块

## 性能与代码规则

- 拖动滑块不能每帧请求后端；复用 `cache.js` 的 LRU + AbortController 去重。
- 改动聚焦当前任务，不顺手重构无关模块，不随意删除旧行为。
- 包含中文的文件不整文件重写，优先 `Edit` 小范围 patch。
- JS：ES Module 风格，可选 DOM 元素空值保护。
- Python：路由层保持轻量，算法放在 `core/`。合理用 numpy 但不让启动变慢。
- 注释用简体中文，解释非显然决策的原因；避免花式 Unicode 分隔线。

## 完成前检查

1. `python -m py_compile backend\*.py backend\core\*.py backend\routes\*.py`
2. `node --check frontend\js\*.js`
3. `git diff --check`
4. 改后端 → 至少启动一次 `python backend\main.py`
5. ContactPoint 规则复核：蓝点蓝虚线、不显示 CCF、不显示在控制面板

## 已知坑点

- 终端显示乱码 ≠ 文件已损坏，人工检查后再下结论。
- `HEAD /` 返回 405；测试首页用 `GET /`。
- 后端启动必须先释放端口，再加载 4.5 GB 数据。
