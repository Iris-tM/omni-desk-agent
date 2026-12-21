# 架构总览

## 1. 整体分层

- **前端桌面壳 (`frontend/`)**：基于 Electron + React + TypeScript，负责窗口管理、核心对话界面、权限确认弹窗，以及内置应用页面（`frontend/src/renderer/apps/`）。
- **后端核心 (`backend/`)**：基于 Python FastAPI，作为本地 Sidecar 进程运行，负责 Agent 推理循环、模型路由、记忆管理、电脑操作工具、权限拦截、本地数据持久化（SQLite，数据文件存放在系统 AppData 目录），以及内置应用逻辑（`backend/src/apps/`）。

## 2. 内置应用扩展方式

新增内置应用 `xxx` 时，按同名目录隔离，不修改底座核心逻辑：
1. **前端页面**：在 `frontend/src/renderer/apps/xxx/` 编写页面，并在导航路由中注册。
2. **后端能力**：在 `backend/src/apps/xxx/` 编写 FastAPI Router 与 Agent Tools，并在主服务中挂载。

## 3. Agent 工具层

工具是 Agent 运行时的通用能力，位于 `backend/src/tools/`（与 `core/`、`api/` 同级，不放入 `apps/`）：
- **内置默认工具**：`tools/builtin/`，随应用发布（P0：`read`/`write`/`edit`/`glob`/`grep`/`shell`/`job_*`/`web_fetch`；P1：`todo_write`/`ask_user`）。
- **本地扩展工具**：用户数据目录 `%APPDATA%\DesktopAgent\tools\`，启动时自动扫描加载。
- **MCP 接入**：读取 `%APPDATA%\DesktopAgent\mcp.json`，外部工具映射为统一 `Tool` 接口。
- **执行管线与核心策略**：`Loop Guard（[3, 5, 8] 死循环保护）` → `三态格序权限引擎（deny > ask > allow + 单调守卫 + 两级命令前缀收窄）` → `诚实沙盒（os-sandbox / Fail-Closed 降级 approval-only + .git 只读保护）` → `Spill 截断落盘（2,000 行 / 50 KiB，存至 tool-output/ 保留 7 天）`。
- **KV Cache 优先**：运行时模式/权限/工具变更采用 Append-only 消息追加，不修改 System Prompt 头部。详见 [prd-tool-management.md](./prd-tool-management.md)。

## 4. 通信方式

- **普通请求**：Frontend → Backend（Local HTTP REST）
- **流式输出与实时交互**：Frontend ↔ Backend（WebSocket / SSE，用于流式文本、工具调用进度、高危操作人工确认）
- **工具扩展协议**：Backend ↔ 外部/本地工具（MCP）
- **实时指标与上下文查询**：`backend/src/apps/ai_gateway/pricing.py` 维护模型计价与上下文窗口表，`/api/chat/stream` 在 SSE `usage` 事件中下发 `tokens_per_sec`、`ttft_ms`、`tpot_ms`、`cache_hit_tokens`、`context_window`、`context_remaining`
- **内置应用解耦**：AI 网关按同名目录规范独立封装在 `frontend/src/renderer/apps/ai-gateway/`（通过 `apps/registry.ts` 接入底部应用切换栏）与 `backend/src/apps/ai_gateway/`
- **语音转写链路**：Frontend `MediaRecorder` → `POST /api/audio/transcribe` → 已配置语音模型，规避 Electron Chromium 缺失 Google Speech API Key 的限制
- **前端构建分包**：Vite `manualChunks` 拆分 `vendor-react`、`vendor-markdown`、`vendor-icons`
- **登录令牌密钥**：JWT 签名密钥优先读取环境变量 `JWT_SECRET`；未配置时首次启动自动生成 64 位随机密钥并保存到数据目录的 `jwt_secret.key`（`core/auth.py` 的 `get_jwt_secret()`，运行时读取，保证 `.env` 加载后生效），避免使用公开默认密钥
