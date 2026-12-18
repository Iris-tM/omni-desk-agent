# Desktop Agent

桌面端 AI Agent，采用 **前后端分离（Electron + React / Python FastAPI Sidecar）** 与 **内置模块化应用（`apps/` 同名目录解耦）** 架构。

## 核心特性

### 1. 主界面与聊天体验（v0.2）
- **经典 Apple 白/黑默认 UI + 7 套主题体系**：默认采用实色极简的 **Classic White / Classic Black**（无液态玻璃模糊与背景粒子），同时内置 **Glacial Snow、Vermilion Seal、Astrolabe、Pine Noel、Starlight Tree** 5 套 Prism Alabaster 主题，支持白天/黑夜/跟随系统与中英文纯语言切换。
- **高效会话与项目组织**：Antigravity 风格两栏布局（`Projects` 项目树 + `Conversations` 独立会话）、草稿态延迟建会话、实时历史搜索、分组折叠、置顶/未读光晕蓝点/AI 运行转圈指示，以及项目与会话的 `⋮` 快捷操作菜单。
- **多模态与专业渲染**：Markdown 流式实时渲染、GFM 表格、KaTeX 数学公式、Thinking 呼吸闪烁动效、图片缩略图 + 灯箱放大、PDF 后端 `pypdf` 干净解析 + 彩色类型徽章附件卡片、`@` 召唤项目文件夹内文件（正文蓝链点击直接调用系统默认程序打开）、`MediaRecorder` 语音转文字与二次确认撤回编辑。
- **常驻实时可观测 HUD**：输入框顶栏右侧常驻显示速率（`tok/s`）、缓存命中率与上下文窗口环形进度（悬停弹出主题自适应详情卡片）；模型选择弹窗支持红/绿/黄状态圆点与小闪电 ⚡ 一键 `1-token` 实测探活。

### 2. 独立内置应用：AI 网关（v0.1）
- 已完整解耦为独立全屏应用（位于聊天输入框下方 **「应用（Apps）」→「AI 网关」**，仅管理员可见）。
- **多厂商统一注册表**：内置 DeepSeek（默认关闭思考模式）、豆包（火山方舟）、通义千问（DashScope）、智谱 GLM、OpenAI、Gemini、Claude、OpenRouter、NVIDIA NIM、xAI Grok 与 Ollama 本地模型。
- **高可用与安全护栏**：全局复用 `httpx.AsyncClient` 连接池、Full Jitter 指数退避重试、Pre-Flight 降级铁律与 `fallback_model_id` 容灾、虚拟 API Key 鉴权、模型白名单与多模态权限隔离、余额硬顶熔断、PII 自动脱敏与回填（`core/pii.py`）。
- **可观测与压测**：概览 KPI/趋势/Top5 排行、Request Logs 分页（20 条/页，最多保留 2000 条 FIFO 自动清理）、用户管理（独立钥匙弹窗管理 API Keys）、以及支持多模态与最高 500 并发的接口压测台。

### 3. 系统运行日志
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
│           ├── apps/                # 【内置应用】registry.ts + ai-gateway/
│           ├── components/          # 通用 UI 组件（设置、登录、主题画布、自定义弹窗等）
│           ├── features/chat/       # 核心对话界面（ChatView）
│           ├── stores/              # 主题与国际化状态管理
│           └── services/            # 后端 REST & SSE 客户端
├── backend/                         # 本地 Agent 运行时 (Python FastAPI Sidecar)
│   └── src/
│       ├── api/                     # 对话流、文件解析、语音转写与认证路由
│       ├── apps/                    # 【内置应用】ai_gateway/（网关路由、OpenAI 兼容接口、调度与计价）
│       ├── core/                    # 鉴权、PII 脱敏回填 (pii.py)、轮转日志 (logger.py)
│       ├── storage/                 # 本地持久化层 (SQLite)
│       ├── memory/                  # 记忆模块（v0.4）
│       └── tools/                   # 电脑端操作与 MCP 客户端（v0.3）
├── docs/                            # 架构说明与功能细分 PRD
├── tests/                           # 集成冒烟测试与评测集
└── start-desktop-agent.bat          # Windows 一键启动脚本（激活 desktop 环境并启动）
```

---

## 快速启动

### 环境要求
- **Python**：Miniconda `desktop` 环境（Python 3.12）
- **Node.js**：18+

### 一键启动（Windows）
双击项目根目录的 [start-desktop-agent.bat](./start-desktop-agent.bat) 或桌面快捷方式 `Desktop Agent.lnk`，或在终端执行：

```powershell
conda activate desktop
cd frontend
npm start
```

> 默认管理员账号：`admin` / `admin123`（首次登录建议在 AI 网关 → 用户管理中修改密码）。

---

## 文档索引

- 架构设计：[docs/architecture.md](./docs/architecture.md)
- 产品需求总纲（五阶段路线图）：[docs/prd.md](./docs/prd.md)
  - 01 AI 网关：[docs/prd-ai-gateway.md](./docs/prd-ai-gateway.md)
  - 02 桌面端主界面与聊天体验：[docs/prd-chat-ui.md](./docs/prd-chat-ui.md)
- AI 编码规范：[.agent/rules/coding-rules.md](./.agent/rules/coding-rules.md)
