# Desktop Agent 产品需求文档（总纲）

> **当前阶段**：v0.2（AI 网关底座已落地，主界面聊天体验持续优化中）  
> **技术栈**：Electron + React + TypeScript（前端） / Python FastAPI + SQLite（本地后端 Sidecar）  
> **文档模式**：总纲 + 按演进顺序划分的功能细分 PRD

---

## 1. 产品定位与目标

打造一款运行在个人电脑上的**桌面端 AI Agent 底座**：
- **核心底座**：内置可独立解耦的 **AI 网关**，屏蔽多模型厂商差异，提供高可用容灾、安全护栏与可观测性。
- **核心入口**：经典 Apple 极简白/黑默认 UI 的对话式总界面，流畅支持多模态、公式、语音、项目上下文与历史检索。
- **演进方向**：按「**网关底座 → 聊天体验打磨 → 工具/MCP/Skill 接入 → Multi-Agent 与上下文工程 → 垂直应用生态**」的顺序分阶段演进。

---

## 2. 版本规划与板块划分 (Roadmap)

按任务量与依赖顺序划分为五大核心板块：

| 阶段 | 板块名称 | 任务量 | 状态 | 核心能力与交付内容 |
| :--- | :--- | :---: | :---: | :--- |
| **v0.1** | **板块 01：AI 网关底座 (AI Gateway)** | ★★★★☆ | 已完成 | 独立全屏应用解耦至 `apps/ai-gateway/`；多厂商注册表（DeepSeek/豆包/通义千问/智谱/OpenAI/Gemini/Claude/OpenRouter/Ollama）、别名映射、Full Jitter 重试与 Pre-Flight Fallback 降级、虚拟 Key/白名单/余额熔断/PII 脱敏、资源配额硬上限（用户≤300、模型≤500、厂商≤50、单厂商Key≤30）、列表与日志分页（日志 2000 条 FIFO 上限）、高并发压测。 |
| **v0.2** | **板块 02：主界面聊天功能优化 (Chat UI)** | ★★★☆☆ | 进行中 | 经典 Apple 白/黑实色默认 UI（无液态玻璃）+ 多主题切换、草稿态延迟建会话、历史搜索、多模态图片/PDF 解析/语音转写、KaTeX 公式、常驻 Token/缓存/上下文 HUD、撤回编辑、Antigravity 风格项目树与模型实测探活。 |
| **v0.3** | **板块 03：工具管理 (Tool Management)** | ★★★★★ | 规划中 | 细粒度跨平台内置工具集（`read`/`write`/`edit`/`glob`/`grep`/`shell` 超时转后台/`job_*`/`web_fetch`/`todo_write`/`ask_user`）、本地扩展与标准 **MCP** 接入；**三态格序权限（`deny > ask > allow`）+ 单调守卫 + 两级命令前缀收窄**、**诚实沙盒降级（Fail-Closed）**、**首尾截断+落盘**、**KV Cache 追加消息**与**轻量级死循环保护**；对话内联工具卡片与「设置 → 工具管理」页，预留 **Skills** 规范。 |
| **v0.4** | **板块 04：多智能体与上下文工程 (Multi-Agent & Context)** | ★★★★★ | 待规划 | **Multi-Agent** 任务拆解与异步子代理协作编排（主 Agent + 专用 Subagent）、长对话**后台预计算上下文自动压缩（Background Precompute Compaction）**、跨会话长期记忆存储与语义**召回（Retrieval）**。 |
| **v0.5+** | **板块 05：内置专用应用扩展 (Built-in Apps)** | ★★★☆☆ | 待规划 | 基于 `apps/` 同名目录解耦规范与底部「应用（Apps）」切换栏（`apps/registry.ts`），按业务场景持续扩展独立垂直工作台应用。 |

---

## 3. 整体界面与架构约束

### 3.1 桌面端总界面布局（两栏极简布局）
- **左侧栏（可拖动调宽/折叠）**：聚焦会话管理（草稿态新建、实时历史搜索、项目树分组、重命名、删除）与底部用户信息/「设置」入口。
- **右侧主区**：流式对话区（Markdown、KaTeX 公式、代码高亮、Thinking 呼吸动效、v0.3 内联工具执行卡片、停止/撤回/重新生成）+ 纯色块叠块多行输入区（顶部无边框项目切换 + 常驻 Token HUD，底部快捷模型切换与圆形发送按钮）；**输入框下方提供「应用（Apps）」切换栏**，按角色权限动态加载内置应用（如管理员专属 AI 网关）。

### 3.2 核心架构约束
1. **前后端解耦**：Electron 主进程自动拉起/关闭本地 FastAPI Sidecar（全局复用 `httpx.AsyncClient` 连接池），前端通过 HTTP + SSE 通信。
2. **内置应用解耦**：所有内置应用按同名目录分别放入 `frontend/src/renderer/apps/<app-name>/`（经 `apps/registry.ts` 注册）与 `backend/src/apps/<app_name>/`。
3. **Agent 工具层**：工具位于 `backend/src/tools/`（与 `core/`、`api/` 同级）。内置默认工具在 `tools/builtin/`，用户扩展工具放在 `%APPDATA%\DesktopAgent\tools\`，MCP 通过 `%APPDATA%\DesktopAgent\mcp.json` 接入；统一 `Tool` 接口 + 风险分级，详见 [prd-tool-management.md](./prd-tool-management.md)。
4. **本地数据隔离与容量治理**：SQLite 数据文件与轮转日志（`backend.log` / `electron.log`）统一存放在系统 AppData 目录（Windows `%APPDATA%\DesktopAgent\` / macOS `~/Library/Application Support/DesktopAgent/`）；内置核心资源硬上限（用户 ≤ 300、模型 ≤ 500、厂商 ≤ 50、单厂商 Key ≤ 30、请求日志 ≤ 2,000 条 FIFO），兼顾中小团队需求与本地单机存储性能。

---

## 4. 功能细分文档索引

| 编号 | 板块名称 | 阶段 | 状态 | 文档链接 |
| :--- | :--- | :--- | :--- | :--- |
| 01 | **AI 网关 (AI Gateway)** | v0.1 | 已完成 | [prd-ai-gateway.md](./prd-ai-gateway.md) |
| 02 | **主界面聊天功能优化 (Chat UI)** | v0.2 | 进行中 | [prd-chat-ui.md](./prd-chat-ui.md) |
| 03 | **工具管理 (Tool Management)** | v0.3 | 规划中（骨架已落地） | [prd-tool-management.md](./prd-tool-management.md) |
| 04 | **多智能体与上下文工程 (Multi-Agent & Context)** | v0.4 | 待规划 | `prd-multi-agent-context.md`（待创建） |
| 05 | **内置专用应用框架与扩展 (Built-in Apps)** | v0.5+ | 进行中 | [prd-knowledge-base.md](./prd-knowledge-base.md)（知识库 RAG） |
