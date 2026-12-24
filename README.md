# Desktop Agent

桌面端 AI Agent，采用 **前后端分离（Electron + React / Python FastAPI Sidecar）** 与 **内置模块化应用（`apps/` 同名目录解耦）** 架构。

## 核心特性

### 1. 主界面与聊天体验（v0.2）
- **高效会话与项目组织**：Antigravity 风格两栏布局（`Projects` 项目树 + `Conversations` 独立会话）、草稿态延迟建会话、实时历史搜索、分组折叠、置顶/未读光晕蓝点/AI 运行转圈指示，以及项目与会话的 `⋮` 快捷操作菜单。
- **多模态与专业渲染**：Markdown 流式实时渲染、GFM 表格、KaTeX 数学公式、Thinking 呼吸闪烁动效、图片缩略图 + 灯箱放大、PDF 后端 `pypdf` 干净解析 + 彩色类型徽章附件卡片、`@` 召唤项目文件夹内文件（正文蓝链点击直接调用系统默认程序打开）、`MediaRecorder` 语音转文字与二次确认撤回编辑。
- **常驻实时可观测 HUD**：输入框顶栏右侧常驻显示速率（`tok/s`）、缓存命中率与上下文窗口环形进度（悬停弹出主题自适应详情卡片）；模型选择弹窗支持红/绿/黄状态圆点与小闪电 ⚡ 一键 `1-token` 实测探活。

### 2. 独立内置应用：AI 网关（v0.1）
- 已完整解耦为独立全屏应用（位于聊天输入框下方 **「应用（Apps）」→「AI 网关」**，仅管理员可见）。
- **多厂商统一注册表**：内置 DeepSeek（默认关闭思考模式）、豆包（火山方舟）、通义千问（DashScope）、智谱 GLM、OpenAI、Gemini、Claude、OpenRouter、NVIDIA NIM、xAI Grok 与 Ollama 本地模型。
- **高可用与安全护栏**：全局复用 `httpx.AsyncClient` 连接池、Full Jitter 指数退避重试、Pre-Flight 降级铁律与 `fallback_model_id` 容灾、虚拟 API Key 鉴权、模型白名单与多模态权限隔离、余额硬顶熔断、PII 自动脱敏与回填（`core/pii.py`）。
- **可观测与压测**：概览 KPI/趋势/Top5 排行、Request Logs 分页（20 条/页，最多保留 2000 条 FIFO 自动清理）、用户管理（独立钥匙弹窗管理 API Keys）、以及支持多模态与最高 500 并发的接口压测台。

### 3. 工具管理与懒加载体系（v0.3）
- **分层工具架构（9 常驻 + 9 按需懒加载）**：
  - 常驻核心：`read`、`write`、`edit`、`glob`、`grep`、`shell`（统一命令执行与后台任务管理，超时自动转后台）、`web_fetch`（SSRF 防护，兼容代理 Fake-IP）、`ask_user`（支持模型自定义选项卡片）、`tool_search`（按需懒加载入口）。
  - 按需懒加载：`pdf_read`、`excel_tool`（`.xlsx`/`.csv`）、`docx_tool`、`image_tool`（信息/缩放/裁剪/转格式）、`email_tool`（SMTP/IMAP）、`clipboard`、`open_path`、`archive_tool`（`.zip`）、`todo_write`。
- **企业级运行时策略**：三态格序权限（`deny > ask > allow`）+ 单调守卫（`.git/` 只读保护、敏感目录与内网拦截）+ 多词命令两级前缀收窄 + 诚实沙盒降级（Fail-Closed）+ 首尾截断落盘（2,000 行 / 50 KiB，7 天清理）+ `[3, 5, 8]` 轻量级死循环保护 + KV Cache 优先的 Append-only 上下文。
- **可视化审批与管理**：输入框正上方居中审批/自定义选项卡片（支持 `↑`/`↓`/`Enter`/`Esc`）、对话内按时间顺序穿插的可折叠工具步骤胶囊（持久化至 SQLite），以及 **设置 → 工具管理**（支持在线新建 `.py` 本地工具、打开工具目录、重载与启停）。

### 4. 独立内置应用：知识库问答（RAG + Qdrant，v0.5）
- 位于聊天输入框下方 **「应用（Apps）」→「知识库」**，完全本地化零额外服务依赖（基于 **Qdrant 本地嵌入式** + **BM25 RRF 混合检索**）。
- **核心能力**：多知识库隔离、PDF / Word / Excel / CSV / Markdown / TXT 解析分块入库、文档预览（提取内容 / 向量分块）、意图路由与带 `[1][2]` 引用角标的流式问答、**RAG 探索链路图谱**与 **链路 JSON** 调试面板、以及 4 页知识库设置（模型配置 / 6 套可自定义提示词 / OCR 解析 / 存储与一键重建向量索引）。

### 5. 系统运行日志
- 后端轮转日志与全局异常堆栈自动写入 `%APPDATA%\DesktopAgent\logs\backend.log`（5MB × 5 份）。
- Electron 主进程与 Python Sidecar `stdout/stderr` 实时写入 `%APPDATA%\DesktopAgent\logs\electron.log`。
- 支持在 **设置 → 通用 → 系统运行日志** 一键打开日志目录。

---

## 目录结构

```text
.
├── .agent/                          # AI 编程助手工作区规则 (.agent/rules/)
├── frontend/                        # 桌面端外壳 (Electron + React + TypeScript)
│   └── src/
│       ├── main/                    # 主进程、Sidecar 管理与系统 IPC（文件打开/日志目录）
│       ├── preload/                 # IPC 安全桥接层
│       └── renderer/                # React UI 层
│           ├── apps/                # 【内置应用】registry.ts + ai-gateway/ + knowledge-base/
│           ├── components/          # 通用 UI 组件（设置、登录、主题画布、自定义弹窗等）
│           ├── features/            # 核心对话界面（chat/）与工具审批/管理组件（tools/）
│           ├── stores/              # 主题与国际化状态管理
│           └── services/            # 后端 REST & SSE 客户端
├── backend/                         # 本地 Agent 运行时 (Python FastAPI Sidecar)
│   └── src/
│       ├── api/                     # 对话流、文件解析、语音转写与认证路由
│       ├── apps/                    # 【内置应用】ai_gateway/（网关）、knowledge_base/（Qdrant RAG 知识库）
│       ├── core/                    # 鉴权、PII 脱敏回填 (pii.py)、轮转日志 (logger.py)
│       ├── storage/                 # 本地持久化层 (SQLite)
│       ├── memory/                  # 记忆模块（v0.4）
│       └── tools/                   # Agent 工具层：base/registry/loader/permissions + builtin/ 默认工具（扩展目录见 docs/prd-tool-management.md）
├── docs/                            # 架构说明与功能细分 PRD
├── tests/                           # 集成冒烟测试与评测集
└── start-desktop-agent.bat          # Windows 一键启动脚本（激活 desktop 环境并启动）
```

---

## 快速启动

### 环境要求
- **Python**：3.12+（建议使用 conda / venv 创建独立虚拟环境，名称任意）
- **Node.js**：18+

### 安装依赖
```powershell
# 1. 后端：在你自己的 Python 虚拟环境中安装依赖
pip install -r backend/requirements.txt

# 2. 前端
cd frontend
npm install
```

### 启动
激活你的 Python 虚拟环境后，在 `frontend/` 目录启动即可（Electron 会自动拉起后端，使用当前环境里的 `python`）：

```powershell
cd frontend
npm start
```

- 如需指定其他解释器，可设置环境变量 `PYTHON_EXECUTABLE` 指向 `python.exe` 的完整路径。
- Windows 也可使用 [start-desktop-agent.bat](./start-desktop-agent.bat) 一键启动：先把脚本里的 `CONDA_ENV` 改成你自己的 conda 环境名。

> 默认管理员账号：`admin` / `admin123`（首次登录建议在 AI 网关 → 用户管理中修改密码）。

---

## 文档索引

- 架构设计：[docs/architecture.md](./docs/architecture.md)
- 产品需求总纲（五阶段路线图）：[docs/prd.md](./docs/prd.md)
  - 01 AI 网关：[docs/prd-ai-gateway.md](./docs/prd-ai-gateway.md)
  - 02 桌面端主界面与聊天体验：[docs/prd-chat-ui.md](./docs/prd-chat-ui.md)
  - 03 工具管理：[docs/prd-tool-management.md](./docs/prd-tool-management.md)
  - 05 知识库问答（RAG + Qdrant）：[docs/prd-knowledge-base.md](./docs/prd-knowledge-base.md)
