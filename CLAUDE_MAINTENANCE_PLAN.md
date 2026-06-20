# SAMCS Web 科研级项目维护执行方案

本文档供 Claude Code 执行一次系统性项目维护时使用。目标是提升项目的可读性、可靠性、可复现性和长期可维护性，同时严格保护现有科研功能不被破坏。

执行原则：先审计，后分阶段小步修改；每个阶段都必须可验证、可回退、可说明。

## 0. 最高优先级约束

在开始任何改动前，先阅读：

- `CLAUDE.md`
- `README.md`
- `requirements.txt`
- `Backend/main.py`
- `Backend/core/coord.py`
- `Backend/core/probe_sampling.py`
- `Frontend/js/app.js`
- `Frontend/js/coords.js`
- `Frontend/js/collision-detect.js`
- `Frontend/js/slice-2d.js`

必须遵守：

1. 不得破坏现有核心功能。
2. 不得一次性整仓库重写。
3. 不得为了“整理代码”改变坐标数学、采样语义或 UI 行为。
4. 不得覆盖用户已有改动。
5. 所有文本源码保持 UTF-8 无 BOM。
6. 所有注释和项目说明使用简体中文。
7. 每个阶段完成后必须运行检查并提交阶段总结。

如果遇到疑似乱码、坐标含义不清、算法行为不确定，先停止该处修改，记录问题，不要猜测式重写。

## 1. 维护总目标

本次维护应达到以下目标：

- 项目结构清晰，模块职责明确。
- 前后端坐标体系、探针位姿、切片逻辑有统一说明。
- 关键科研算法有简体中文注释与文档解释。
- 异步请求、缓存、渲染、碰撞检测之间解耦明确。
- 启动、依赖、数据准备、验证流程可复现。
- 保留当前 ContactPoint、TargetPoint、3D 脑模型、2D 切片、电极切片、脑区条带等功能。
- 新增或整理必要的开发者文档，方便后续科研复现实验与论文级追溯。

## 2. 禁止事项

以下行为禁止执行：

- 不要删除或大幅改写 `Data/`、`C:/SAMCS_Data/` 中的大体数据。
- 不要修改 `.npy` 体数据格式。
- 不要引入大型前端框架，例如 React、Vue、Angular。
- 不要更换 Three.js 主版本。
- 不要更换 FastAPI/uvicorn 架构。
- 不要把所有逻辑合并到单个文件。
- 不要把坐标变换改成“看起来更简洁”的新公式，除非有完整数值验证。
- 不要在拖动滑块时引入高频无缓存后端请求。
- 不要在右侧控制面板恢复 ContactPoint 字段。
- 不要在右上角脑区信息面板显示 CCF 坐标。
- 不要把中文注释改成英文。

## 3. 阶段一：项目审计

目标：形成对现状的准确认识，不做功能性修改。

执行内容：

1. 读取项目结构。
2. 梳理后端路由与核心算法。
3. 梳理前端模块依赖关系。
4. 梳理坐标系统：
   - Bregma 毫米坐标
   - CCF 体素坐标
   - B-L 缩放
   - 图谱旋转
   - 3D 渲染坐标
   - 2D Canvas 像素坐标
5. 梳理核心用户流程：
   - 启动后端
   - 加载 3D 脑模型
   - 拖动探针参数
   - 更新 TargetPoint
   - 加载 2D 切片
   - 加载电极切片
   - 更新脑区条带
   - 更新 ContactPoint
6. 记录当前存在的技术债：
   - 模块过大
   - 命名不清
   - 重复逻辑
   - 注释缺失
   - 错误处理不一致
   - 缓存与异步请求耦合

产出：

- 新建或更新 `docs/maintenance_audit.md`
- 内容包括模块图、数据流、风险点、建议改动顺序

验收：

```powershell
git diff --check
```

阶段一不应产生功能代码改动。

## 4. 阶段二：编码与注释维护

目标：统一简体中文注释风格，修复乱码风险，提高代码可读性。

执行内容：

1. 扫描疑似 mojibake：

```powershell
rg "鈥|灏|鑴|锛|涓|鎺|鍚|绔|鏂|闈|姣|浣" -n --glob "*.py" --glob "*.js" --glob "*.html" --glob "*.css" --glob "*.md"
```

2. 只修复真实乱码，不修改文档中故意保留的乱码示例。
3. 为关键模块补充文件级简体中文说明：
   - 模块职责
   - 输入输出
   - 关键坐标约定
   - 主要副作用
4. 为关键科研算法补充简体中文注释：
   - 坐标变换
   - 切片采样
   - 探针轴线计算
   - ContactPoint 搜索
   - 2D 电极切片渲染
5. 删除无意义注释，例如“i 加 1”。
6. 避免花式 Unicode 分隔符，优先 ASCII 分隔符。

重点文件：

- `Backend/core/coord.py`
- `Backend/core/probe_sampling.py`
- `Backend/routes/slices.py`
- `Backend/routes/regions.py`
- `Frontend/js/coords.js`
- `Frontend/js/app.js`
- `Frontend/js/collision-detect.js`
- `Frontend/js/slice-2d.js`

验收：

```powershell
python -m py_compile Backend\main.py
node --check Frontend\js\app.js
node --check Frontend\js\collision-detect.js
node --check Frontend\js\slice-2d.js
git diff --check
```

## 5. 阶段三：前端解耦整理

目标：降低 `app.js` 的编排压力，让 UI、状态、数据请求和渲染职责更清晰。

执行原则：

- 小步迁移。
- 每次只移动一类职责。
- 移动前后行为必须一致。
- 先提取纯函数，再提取有副作用模块。

建议方向：

1. 提取探针状态读取与派生计算。
   - 当前滑块值读取
   - EntryPoint
   - TargetPoint
   - 探针方向向量
   - 当前 B-L 缩放

   建议文件：

   ```text
   Frontend/js/probe-state.js
   ```

2. 提取 UI DOM 更新。
   - 滑块数值显示
   - TargetPoint 显示
   - 右上角脑区信息显示
   - ContactPoint 文本显示

   建议文件：

   ```text
   Frontend/js/ui-state.js
   ```

3. 保持 `app.js` 作为 orchestrator。
   - 负责事件绑定
   - 调用状态计算
   - 调用渲染和数据请求
   - 不承载复杂数学细节

4. 保持 `collision-detect.js` 独立。
   - 负责 ContactPoint 请求、缓存、过期响应保护、3D 红点和红虚线
   - 不直接修改右侧控制面板

5. 保持 `slice-2d.js` 只负责绘图。
   - 输入 render options
   - 绘制灰度、边界、十字线、探针叠加、ContactPoint-to-TargetPoint 虚线
   - 不直接读取滑块 DOM

验收重点：

- 拖动任意滑块，3D 探针实时更新。
- TargetPoint 数值同步。
- 2D 电极切片仍能显示。
- ContactPoint 红点不消失。
- 红虚线与探针轴线同步。
- 右侧面板无 ContactPoint 字段。
- 右上角无 CCF 坐标。

必须检查：

```powershell
node --check Frontend\js\app.js
node --check Frontend\js\probe-state.js
node --check Frontend\js\ui-state.js
node --check Frontend\js\collision-detect.js
node --check Frontend\js\slice-2d.js
git diff --check
```

## 6. 阶段四：后端整理

目标：让后端启动、路由、坐标采样和碰撞检测职责清晰，便于科研复现。

建议方向：

1. 保持 `Backend/main.py` 只负责：
   - FastAPI app 初始化
   - CORS/GZip
   - 路由注册
   - 端口释放
   - 启动服务

2. 保持 `Backend/core/volumes.py` 只负责：
   - 体数据加载
   - 数据形状与内存信息报告
   - RAM/mmap 模式说明

3. 保持 `Backend/core/coord.py` 只负责：
   - Bregma/CCF 坐标转换
   - 切片网格生成
   - 体素采样
   - 坐标边界校验

4. 保持 `Backend/core/probe_sampling.py` 只负责：
   - 探针方向计算
   - 探针脑区采样
   - ContactPoint 搜索

5. 路由层只做：
   - 参数读取
   - 参数校验
   - 调用 core 函数
   - 返回 JSON

不要在路由层直接写复杂采样算法。

验收：

```powershell
python -m py_compile Backend\main.py
python -m py_compile Backend\core\coord.py
python -m py_compile Backend\core\probe_sampling.py
python -m py_compile Backend\routes\slices.py
python -m py_compile Backend\routes\regions.py
git diff --check
```

功能验收：

```powershell
python Backend\main.py
```

后端应成功启动，并自动释放旧的 `8000` 端口进程。

## 7. 阶段五：文档维护

目标：让项目具备科研复现级说明。

建议新增或更新：

```text
docs/
  architecture.md            项目架构与模块职责
  coordinate_system.md       Bregma/CCF/渲染坐标体系
  api.md                     后端 API 参数与返回值
  data_preparation.md        数据文件来源、路径、大小、加载模式
  validation_checklist.md    手动验收清单
  maintenance_audit.md       阶段一审计结果
```

README 应面向普通使用者：

- 项目简介
- 环境要求
- 数据准备
- 安装依赖
- 启动方式
- 常见问题

CLAUDE.md 应面向 AI 助手：

- 编码规则
- 项目约定
- 修改限制
- 验收规则

不要把 README 写成过长的内部实现文档；内部细节放到 `docs/`。

## 8. 阶段六：验证与回归测试

每轮维护后必须执行以下最小回归：

后端：

```powershell
python -m py_compile Backend\main.py
python -m py_compile Backend\core\coord.py
python -m py_compile Backend\core\probe_sampling.py
python -m py_compile Backend\routes\slices.py
python -m py_compile Backend\routes\regions.py
```

前端：

```powershell
node --check Frontend\js\app.js
node --check Frontend\js\coords.js
node --check Frontend\js\collision-detect.js
node --check Frontend\js\slice-2d.js
```

通用：

```powershell
git diff --check
```

手动功能检查：

1. 打开 `http://127.0.0.1:8000`。
2. 3D 脑模型能显示。
3. 拖动 AP/ML/DV/Pitch/Rot/B-L/Depth，探针响应正常。
4. TargetPoint 数值更新正常。
5. 冠状、矢状、水平切片能正常切换。
6. 电极切片能正常显示，且无明显畸变。
7. ContactPoint 红点显示正常。
8. 3D 红虚线连接 ContactPoint 与探针末端，并与探针轴线同步。
9. 2D 电极切片显示 ContactPoint 到 TargetPoint 的红色虚线。
10. 右侧控制面板不显示 ContactPoint。
11. 右上角脑区信息面板不显示 CCF。

## 9. 建议提交节奏

不要一次提交所有维护内容。建议分为：

1. `docs: add maintenance audit`
2. `docs: document coordinate system and APIs`
3. `refactor(frontend): extract probe state helpers`
4. `refactor(frontend): extract UI update helpers`
5. `refactor(backend): clarify sampling and route boundaries`
6. `docs: update README and Claude guide`

每个提交必须能独立通过基础检查。

## 10. 阶段总结模板

每完成一个阶段，输出以下总结：

```text
阶段：
改动范围：
主要改动：
未改动但观察到的问题：
验证命令：
验证结果：
风险与后续建议：
```

如果某阶段无法完成，说明阻塞原因，不要强行继续。

## 11. 最终交付标准

最终交付时，项目应满足：

- 核心功能未回退。
- 关键模块职责清晰。
- 注释为简体中文，且无真实乱码。
- README 面向使用者清晰可读。
- `docs/` 包含架构、坐标、API、数据、验收说明。
- 前端异步请求和 ContactPoint 更新没有明显竞态问题。
- 后端启动逻辑稳定，不再需要手动杀端口。
- 所有执行过的验证命令和结果有记录。
