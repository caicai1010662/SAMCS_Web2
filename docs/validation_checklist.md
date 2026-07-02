# SAMCS Web 验收清单

> 最后更新：2026-06-30  
> 用途：区分自动化科研基准检查和浏览器手动验收。

## 自动化基准

提交行为变更前运行：

```powershell
powershell -ExecutionPolicy Bypass -File scripts/check.ps1
```

脚本必须通过：

- `backend/**/*.py` 的 Python 语法检查
- `frontend/js/*.js` 的 JavaScript 语法检查
- 源码和文档的 UTF-8 BOM 检查
- Markdown UTF-8 可读性检查
- 核心真理源文档存在性检查
- 科研基准测试

## 科研正确性检查

自动化测试覆盖：

- Bregma 原点能映射到配置的 CCF Bregma 点。
- Bregma 切片网格保持冠状、矢状、水平三个切面的稳定尺寸。
- 探针方向公式保持 `pitch` / `rotation` 语义。
- annotation 渲染 alpha 基于 `annotation > 1`。
- template 渲染不改变 annotation 身份。
- 标签连通域只暴露连通分量元数据。
- API 接口保持基础二进制和 JSON 合同。

这些测试不能替代真实 atlas 目视复核；它们是防止科学语义意外漂移的回归护栏。

## 浏览器手动验收

启动后端：

```powershell
python backend/main.py
```

然后打开 `http://127.0.0.1:8000`。

### 3D 视图

- 脑模型显示正常，可以旋转和平移。
- 探针位姿跟随 AP、ML、DV、pitch、rotation、depth 控件。
- ContactPoint 只在存在有效脑表面接触点时显示。
- 快速拖动后，脑区信息不会被过期响应覆盖。

### 2D 切片视图

- 冠状、矢状、水平和探针切片能正确打开和关闭。
- Template 模式显示灰度/template 数据，不显示脑区标签。
- Annotation 模式显示 Allen 着色脑区和原始 annotation 邻接轮廓。
- 放大后轮廓仍保持细线，并忠实 annotation。
- 密集 annotation 斑点保持可见；它们是 annotation 数据，不是噪声。
- 交互时标签隐藏，停止后重新显示。
- 低倍使用 Clean 标签密度，高倍使用 Dense 标签密度。
- 所有标签使用统一字号和普通字重。
- 标签不能明显落在错误脑区内。

### 探针脑区条带

- 探针脑区条带能打开并显示彩色分段。
- 分段标签与当前探针采样路径一致。
- 拖动探针控件后，条带刷新且不堆积过期请求。

## 文档验收

- `docs/coordinate_system.md` 与后端 `core/coord.py`、前端 `coords.js` 一致。
- `docs/api.md` 与 FastAPI 路由一致。
- `docs/slice_labels_design.md` 与当前标签实现一致。
- `docs/architecture.md` 记录当前缓存归属。
- Markdown 文件在 IDE 和仓库预览中显示为可读简体中文。

## 发布规则

如果代码修改了科学行为，必须在同一次改动中更新对应真理源文档。如果文档和代码不一致，应先把不一致当作风险处理。
