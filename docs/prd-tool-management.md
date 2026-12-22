# 功能细分 PRD 03：工具管理 (Tool Management)

> **所属总纲**：[prd.md](./prd.md)  
> **目标版本**：v0.3  
> **当前状态**：规划中（目录骨架、`Tool` 基类、注册表、加载器与基础权限骨架已落地；细粒度工具集、三态格序权限引擎、调用循环、审批流与管理界面待迭代）  
> **入口位置**：对话流内联工具卡片 + 「设置 → 工具管理」页（不新增独立应用，不占用底部 Apps 栏）  
> **代码归属**：后端 `backend/src/tools/`、路由 `backend/src/api/routes_tools.py`；前端 `frontend/src/renderer/features/tools/`；用户扩展目录 `%APPDATA%\DesktopAgent\`

---

## 1. 模块目的

### 1.1 要解决的问题
当前 Agent 只能「对话」，无法「做事」：不能读取本地文件、搜索代码、执行命令，也无法接入用户已有的外部能力。**工具管理**要让模型在**可控、可见、可审计、省 Token**的前提下调用工具完成真实任务。

### 1.2 核心目标
1. **跨平台细粒度工具集**：开箱提供 `read` / `write` / `edit` / `glob` / `grep` + 跨平台 `shell`（超时自动转后台）等内置工具，屏蔽 Windows / macOS / Linux 命令差异，并支持通过本地文件或 MCP 无缝扩展。
2. **严密且诚实的安全边界**：采用 **三态格序权限（`deny > ask > allow`）+ 单调守卫 + 多词命令两级前缀收窄**；OS 级沙盒遵循 **Fail-Closed 诚实降级**，绝不静默裸跑。
3. **高效上下文与防失控**：大输出统一**首尾截断 + 落盘**（2,000 行 / 50 KiB），引导模型按需翻阅；运行时状态变更采用 **Append-only 追加消息**保护 KV Cache；内置**轻量级死循环保护**避免烧光 Token。
4. **可见可管**：用户能在界面上看到工具清单、来源、风险与沙盒状态，逐个启停，并审计所有调用记录。

### 1.3 非目标（本模块不做）
- 不做工具市场 / 在线下载（仅支持本地文件与 MCP 配置接入）。
- 不做云端沙箱；工具运行在用户本机，安全靠「OS 沙盒（可用时）/ 诚实降级审批 + 三态格序权限 + 单调守卫」保障。
- Multi-Agent 编排与后台预计算上下文压缩属于 v0.4（本模块仅预留 Append-only 运行时上下文契约）。

---

## 2. 核心概念

| 概念 | 说明 |
| :--- | :--- |
| **Tool（工具）** | 模型可调用的最小能力单元：名称 + 说明 + 参数 Schema + 默认权限动作 + 执行函数。 |
| **Tool Source（来源）** | `builtin`（内置）/ `local`（用户本地扩展）/ `mcp`（外部 MCP Server 映射）。三类对模型呈现完全一致。 |
| **MCP Server** | 遵循 Model Context Protocol 的外部进程，其暴露的工具被映射为 `mcp` 来源的 Tool，名称加 `服务名__` 前缀防重名。 |
| **Skill（技能）** | 一段可复用的「任务说明 + 推荐工具组合」（Markdown 规范），用于指导模型完成特定类型任务；**不是可执行代码**，本阶段仅做规范预留，后续迭代加载。 |
| **三态权限动作（Action）** | `allow`（自动放行）/ `ask`（挂起等待人工审批）/ `deny`（硬拒绝）。多规则合并遵循格序 **`deny > ask > allow`**。 |
| **单调守卫（Monotonic Guard）** | 顶层安全红线（如敏感路径、`.git/hooks`、SSRF 内网地址），一旦裁定 `deny`，任何插件、通配符 `*` 或用户“永久允许”均不可放行。 |
| **诚实沙盒（Honest Sandbox）** | 运行时显式区分 `os-sandbox`（已启用系统级沙盒）与 `approval-only`（无可用 OS 沙盒，强制切回审批模式），绝不伪装沙盒或静默裸跑。 |
| **Spill 落盘策略** | 工具输出超过阈值（2,000 行或 50 KiB）时保留首尾预览并将完整内容写入本地临时目录，返回路径供模型用 `read` / `grep` 按需检索。 |
| **工作区（Workspace）** | 当前对话所属项目文件夹；文件类工具默认仅在工作区内自动放行只读操作。 |

---

## 3. 目录与加载

### 3.1 内置工具（随代码发布）
工具是 Agent 运行时的通用能力，不属于垂直业务应用，因此与 `core/`、`api/` 同级，不放入 `apps/`：

```text
backend/src/tools/
├── base.py          # Tool 抽象基类 + RiskLevel + ToolResult
├── registry.py      # 注册表：注册 / 查找 / 启停 / 导出 function-calling schema
├── loader.py        # 统一加载入口：内置 → 本地扩展 → MCP
├── permissions.py   # 三态格序权限引擎 + 单调守卫 + 命令前缀收窄
├── sandbox.py       # 跨平台 OS 沙盒探测与 Fail-Closed 降级管理
├── truncation.py    # 首尾截断 + Spill 落盘与 7 天定时清理
├── loop_guard.py    # 轻量级死循环保护（[3, 5, 8] 渐进提醒与硬拦截）
├── builtin/         # 默认内置工具（read/write/edit/glob/grep/shell/jobs/web_fetch/todo/ask_user）
└── mcp/             # MCP 客户端适配
```

### 3.2 用户扩展与运行时数据（不随仓库发布）
```text
%APPDATA%\DesktopAgent\
├── tools/        # 用户自定义 Python 工具（*.py，以下划线开头的文件忽略）
├── skills/       # Skills 规范文件（预留）
├── tool-output/  # 超长工具输出 Spill 落盘目录（定时清理，默认保留 7 天）
└── mcp.json      # MCP Server 配置
```

### 3.3 加载规则
- 应用启动与「重新加载」操作时执行 `load_all_tools()`，顺序固定：**内置 → 本地 → MCP**，**同名后加载者覆盖先加载者**，覆盖事件写入日志并在管理页标注。
- 单个本地文件或单个 MCP Server 加载失败，只记录日志并在管理页显示错误状态，**不影响**其他工具与服务启动。
- 工具的启停状态持久化在 SQLite，重启后保持。

---

## 4. 默认内置工具清单（分层懒加载架构）

> 采用 **Eager（常驻核心）+ Deferred（按需懒加载）** 两层架构：每次对话默认仅向模型注入 **9 个常驻核心工具** 的 Schema，显著节省 Token 并提升工具选择准确率；其余办公、多媒体、桌面效率、本地扩展与 MCP 工具均归入懒加载层，模型调用 `tool_search(query)` 命中后自动将完整 Schema 动态挂载到当前会话。

### 4.1 常驻核心工具（Eager，9 个）

| 分类 | 工具名 | 核心能力 | 关键参数 | 默认权限策略 |
| :--- | :--- | :--- | :--- | :--- |
| **文件读取** | `read` | 读取文本文件（支持 `offset`/`limit` 分页）或列出目录 | `path`, `offset?`, `limit?` | 工作区内 `allow`；外部 `ask`；敏感 `deny` |
| **文件搜索** | `glob` | 按通配符模式快速查找工作区文件 | `pattern`, `path?` | 工作区内 `allow`；外部 `ask` |
| **内容搜索** | `grep` | 基于 Ripgrep（降级 Python 正则）全文搜索 | `pattern`, `path?`, `include?` | 工作区内 `allow`；外部 `ask` |
| **文件编辑** | `edit` | 精确字符串替换编辑 | `path`, `old_string`, `new_string`, `replace_all?` | `ask`（`.git/` 与敏感路径硬 `deny`） |
| **文件写入** | `write` | 创建新文件或完整覆写文件 | `path`, `content` | `ask`（`.git/` 与敏感路径硬 `deny`） |
| **跨平台 Shell** | `shell` | 统一执行终端命令与管理后台任务（`action: run / status / list / kill`），前台默认 120s 超时自动转后台 | `action?`, `command?`, `job_id?`, `cwd?`, `timeout_ms?`, `background?` | `run` 走 `ask`（两级前缀收窄）；`status`/`list`/`kill` 走 `allow` |
| **网络抓取** | `web_fetch` | 抓取公网 `http/https` 网页正文并转纯文本（SSRF 防护，兼容 Fake-IP） | `url`, `max_chars?` | `allow`（内网/回环硬 `deny`） |
| **人机交互** | `ask_user` | 挂起推理并在输入框上方弹出模型自定义选项卡片，等待用户点击选择 | `question`, `options?` | `allow` |
| **懒加载检索** | `tool_search` | 按关键词检索所有未加载的内置/本地/MCP 工具，命中后自动挂载到当前会话 | `query` | `allow` |

### 4.2 按需懒加载工具（Deferred，9 个内置门类）

| 门类 | 工具名 | 核心能力 | 默认权限策略 |
| :--- | :--- | :--- | :--- |
| **PDF 处理** | `pdf_read` | 按页码范围提取 PDF 文本、获取总页数与元信息 | 读 `safe`（工作区外 `ask`） |
| **表格处理** | `excel_tool` | 读写 `.xlsx` / `.csv`（列出工作表、读取预览、写入/导出表格） | 读 `safe` / 写 `confirm` |
| **Word 文档** | `docx_tool` | 读取 `.docx` 段落与表格，或按文本生成新 Word 文档 | 读 `safe` / 写 `confirm` |
| **图片处理** | `image_tool` | 查看图片元信息（尺寸/格式）、缩放、裁剪、格式转换（PNG/JPG/WEBP） | 读 `safe` / 写 `confirm` |
| **邮件发送/读取** | `email_tool` | 基于本地环境变量 SMTP/IMAP 配置发送邮件或查询最近收件箱摘要 | 读 `confirm` / 发送 `dangerous` |
| **桌面剪贴板** | `clipboard` | 读取或写入系统剪贴板文本 | 读 `safe` / 写 `confirm` |
| **系统打开** | `open_path` | 用系统默认程序打开指定文件、文件夹或公网 URL | `confirm` |
| **压缩包处理** | `archive_tool` | 查看 `.zip` 目录、解压到工作区、打包目录为 `.zip` | 读 `safe` / 写 `confirm` |
| **任务规划** | `todo_write` | 维护复杂多步任务的结构化待办清单 | `safe` |

---

## 5. 统一 Tool 接口约定

| 字段 | 说明 |
| :--- | :--- |
| `name` | 全局唯一，`snake_case` |
| `description` | 面向模型的功能说明，需写清「何时该用、何时不该用」 |
| `parameters` | JSON Schema（OpenAI function-calling 兼容） |
| `risk_level` | `safe`（默认 `allow`）/ `confirm`（默认 `ask`）/ `dangerous`（默认 `ask`，高危样式） |
| `source` | `builtin` / `local` / `mcp`，由加载器自动写入 |
| `run(**kwargs)` | 异步执行入口，返回 `ToolResult(ok, output, error, metadata)`；不得抛出未处理异常 |

### 5.1 本地扩展工具编写示例
把如下文件放入 `%APPDATA%\DesktopAgent\tools\hello.py`，重新加载即生效：

```python
from src.tools.base import RiskLevel, Tool, ToolResult

class HelloTool(Tool):
    name = "hello"
    description = "向指定的人打招呼。"
    parameters = {
        "type": "object",
        "properties": {"who": {"type": "string"}},
        "required": ["who"],
    }
    risk_level = RiskLevel.SAFE

    async def run(self, **kwargs):
        return ToolResult(True, f"你好，{kwargs.get('who')}！")
```

### 5.2 MCP 配置格式（`mcp.json`）
```json
{
  "servers": {
    "filesystem": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-filesystem", "D:/work"],
      "env": {},
      "enabled": true,
      "risk_level": "confirm"
    }
  }
}
```
- 仅支持本地 `stdio` 方式启动的 MCP Server。
- MCP 工具的风险等级默认 `confirm`（即默认 `ask`），可在配置里按 Server 覆盖；管理页显示该 Server 的连接状态与工具数。
- Server 启动失败或中途退出时标记为「已断开」，并支持手动重连。

---

## 6. 工具调用流程（Agent 循环与运行时策略）

### 6.1 执行管线
1. **请求装配（KV Cache 优先）**：对话请求到达 `/api/chat/stream`，后端按当前角色取出已启用工具的 schema 随请求发给模型。**任何运行时状态变更（如审批模式切换、工作区变更、工具启停）均以 Append-only 运行时上下文消息追加到对话流中，不修改 System Prompt 头部**，最大化复用厂商 KV Cache。
2. **轻量级死循环保护（Loop Guard）**：模型返回 `tool_call` 后，对 `(tool_name, normalized_args_hash)` 进行连续重复计数（排除 `todo_write` 等记账工具；在 `ask_user` / `job_output` 后重置）：
   - 连续重复达到 **3 次 / 5 次**：在 `tool_result` 尾部注入渐进提醒，引导模型更换思路；
   - 达到 **8 次**：直接硬拦截并返回错误，防止模型无限循环烧光 Token。
3. **权限与单调守卫评估**：按 `deny > ask > allow` 裁决。
   - `deny`：直接向模型返回拒绝原因；
   - `ask`：通过 SSE 推送 `tool_approval` 事件，挂起循环等待前端 `POST /api/tools/approvals/{id}`（允许 / 拒绝 / 按收窄规则不再询问），超时（默认 120 秒）视为拒绝；
   - `allow`：直接进入执行。
4. **沙盒执行与超时转后台**：`shell` 默认前台超时 **120 秒**，超时自动转入后台运行并返回 `job_id` 与落盘输出路径，引导模型通过 `job_output` / `job_kill` 管理，而非直接强杀或轮询。
5. **大输出“首尾截断 + 落盘”（Spill Policy）**：
   - 统一阈值：**`2,000` 行** 或 **`50 KiB`**（约 12k tokens）。
   - 超限时保留**首部与尾部预览**，将完整输出写入 `%APPDATA%\DesktopAgent\tool-output\tool_<id>.txt`（后台定时清理，保留 **7 天**），并在返回给模型的消息中给出文件路径，提示使用 `read(offset, limit)` 或 `grep` 按需翻阅。
6. **循环终止与停止**：重复直至模型给出最终回答，或触发单轮上限（默认最多 **20 轮**工具调用）。用户点击「停止」时立即终止循环并清理正在运行的子进程树。

新增 SSE 事件：`tool_call`（开始调用）、`tool_approval`（等待审批）、`tool_result`（执行结束）。

---

## 7. 权限模型、沙盒策略与安全边界

### 7.1 三态格序权限与单调守卫
- **三态格序**：规则动作统一为 `deny` / `ask` / `allow`，多条规则合并时严格遵循 **`deny > ask > allow`**。
- **规则层级**：`单调守卫 (不可覆盖) → 角色/管理员策略 → 项目级持久化规则 (fallback 仅消解 ask) → 工具默认风险等级`。
- **单调守卫（Monotonic Guards）**：以下硬红线恒定返回 `deny`，任何插件、通配符 `*` 或用户“永久允许”均无法放行：
  - 读写 `%APPDATA%\DesktopAgent\`（含 SQLite 数据库、密钥与日志）、系统关键目录、用户 `.ssh` 目录；
  - 写入/修改工作区内的 **`.git/`** 目录（尤其是 `.git/hooks`），防止通过 Git Hook 提权；
  - `web_fetch` 访问 `localhost`、回环地址（`127.0.0.0/8`、`::1`）与内网网段。

### 7.2 多词命令两级前缀收窄
- 在审批 `shell` 命令时，若用户选择「本次会话/项目不再询问」，系统对命令进行静态词法解析：
  - 对 `git`、`docker`、`npm`、`pnpm`、`yarn`、`python`、`pip`、`pytest`、`cargo`、`kubectl` 等多词命令，**强制收窄为两级子命令前缀**（如 `git status`、`npm test`），避免批准一次即放行整个 `git` 或 `docker`。
  - 遇到含 `eval`、反引号/子命令替换、重定向到外部路径或无法静态分析的命令时，**禁止保存“不再询问”**（仅允许单次放行或拒绝）。

### 7.3 诚实沙盒降级（Fail-Closed）
- 系统启动时探测当前平台的 OS 级沙盒能力（macOS Seatbelt / Linux `bwrap`+Landlock / Windows Restricted Token）：
  - **`os-sandbox` 模式**：在工作区可写、`.git` 只读的沙盒内执行命令；若命中沙盒拒绝，可向用户展示拒绝原因并支持**二次审批提权重试**。
  - **`approval-only` 降级模式（Fail-Closed）**：若当前环境无法启用 OS 级沙盒，**绝不静默裸跑**——显式标记为 `approval-only` 状态，强制所有写操作与 Shell 命令走人工审批流，并在界面状态栏诚实提示用户。

### 7.4 审批展示与角色权限
| 动作 / 风险 | 行为 | 前端展示 |
| :--- | :--- | :--- |
| `allow`（`safe`） | 自动执行 | 内联工具卡片（名称、参数摘要、耗时、结果摘要，可展开完整内容） |
| `ask`（`confirm`） | 执行前确认 | 卡片内显示「允许 / 拒绝」；支持按收窄前缀/路径「本次会话不再询问」 |
| `ask`（`dangerous`） | 强制二次确认 | 红色色块展示完整命令/参数，不可分析命令**每次必须确认** |

| 角色 | 可用工具 |
| :--- | :--- |
| `admin` / `vip` | 全部已启用工具（`ask` 类仍需审批） |
| `standard` / `video` | 仅 `safe`（只读）工具 |

管理员可在管理页对单个工具设置「仅管理员可用」。所有工具输出回传模型前复用 `core/pii.py` 脱敏（遵循 `ENABLE_PII_MASKING` 开关），所有调用（含拒绝）写入 `tool_call_logs`。

---

## 8. 界面设计

遵循 [ui-design-rules.md](../.agent/rules/ui-design-rules.md)：无细线边框、纯色块、主题适配、紧凑表格、列表超过 10 行分页。

### 8.1 对话内联工具卡片
- 嵌入助手消息流，按时间顺序与文本交替出现；状态：`执行中`（转圈）/ `后台运行中` / `成功` / `失败` / `等待确认` / `已拒绝`。
- 默认折叠，仅显示「图标 + 工具名 + 关键参数 + 耗时」；点击展开完整入参、截断提示/落盘路径与结果。
- 审批卡片使用醒目的纯色块按钮（允许 / 拒绝 / 按前缀不再询问），`dangerous` 使用红色色块并展示完整命令。

### 8.2 设置 → 工具管理页
- **顶部**：搜索框 + 来源筛选（全部 / 内置 / 本地 / MCP）+ 风险筛选 + **当前沙盒状态徽章**（`OS 沙盒` / `仅审批模式`）+ 紧凑图标按钮（重新加载、打开扩展目录）。
- **工具表格**（无细线、悬浮柔和色块、每页 10 行）：

  | 列 | 内容 |
  | :--- | :--- |
  | 启用 | 开关 |
  | 名称 | 工具名 + 一句话描述 |
  | 来源 | `内置` / `本地` / `MCP·服务名` |
  | 风险 | `safe` 绿 / `confirm` 黄 / `dangerous` 红 色块标签 |
  | 权限 | 全部角色 / 仅管理员 |
  | 操作 | 详情（参数 Schema、来源文件）、试运行（仅 `safe` 工具，管理员） |

- **MCP 子区块**：Server 列表（名称、状态、工具数、重连 / 启停），配置文件入口「打开 mcp.json」。
- **加载错误**：本地文件或 MCP Server 加载失败时，在对应行展示红色状态与错误摘要。
- **规则说明**：`!` 图标按钮弹出三态格序权限、单调守卫与沙盒降级说明（表格形式）。

---

## 9. 数据模型 (SQLite)

- **`tool_settings`**：`name`（PK）、`enabled`（INTEGER）、`admin_only`（INTEGER）、`updated_at`。
- **`tool_permission_rules`**：`id`、`scope`（`session` / `project`）、`scope_id`、`tool_name`、`pattern`（收窄后的路径或两级命令前缀）、`action`（`allow` / `deny`）、`created_at`。
- **`tool_call_logs`**：`id`、`conversation_id`、`user_id`、`tool_name`、`source`、`risk_level`、`arguments_json`、`result_summary`、`spill_path`、`status`（`success` / `error` / `denied` / `timeout` / `loop_blocked`）、`approved_by_user`（INTEGER）、`duration_ms`、`created_at`。

### 9.1 容量上限
- `tool_call_logs` 最大保留 **5,000 条**，超出按 `created_at` FIFO 清理。
- `tool-output/` 落盘文件后台定时清理，默认保留 **7 天**。
- 单个用户目录下本地扩展工具最多加载 **100** 个；MCP Server 最多 **20** 个。

---

## 10. 后端接口

| 方法 | 路径 | 权限 | 说明 |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/tools` | 登录用户 | 返回当前角色可见的工具列表（含来源、风险、启停、加载错误、当前沙盒模式） |
| `PUT` | `/api/tools/{name}` | 管理员 | 更新启用状态与「仅管理员」开关 |
| `POST` | `/api/tools/reload` | 管理员 | 重新加载内置 / 本地 / MCP |
| `POST` | `/api/tools/{name}/test` | 管理员 | 试运行 `safe` 工具 |
| `POST` | `/api/tools/approvals/{id}` | 登录用户 | 提交审批结果（允许 / 拒绝 / 按收窄规则不再询问） |
| `GET` | `/api/tools/mcp` | 管理员 | MCP Server 列表与连接状态 |
| `POST` | `/api/tools/mcp/{server}/reconnect` | 管理员 | 手动重连 |

---

## 11. 可观测性
- 加载过程、覆盖事件、加载失败、沙盒探测与降级状态、死循环拦截、MCP 连接与断开均写入 `backend.log`。
- 工具调用审计可在「设置 → 工具管理 → 调用记录」中分页查看（每页 20 条）。

---

## 12. 分阶段交付

| 阶段 | 交付内容 | 状态 |
| :--- | :--- | :---: |
| **M1 骨架** | `base` / `registry` / `loader` / `permissions` 骨架（旧 `fs_read`、`code_search` 后续迁移） | 已完成 |
| **M2 策略与循环** | 三态格序权限 + 单调守卫、`truncation`（首尾截断+落盘）、`loop_guard`（`[3,5,8]`）、Append-only 运行时上下文、`/api/chat/stream` 工具循环与内联卡片 | 待开发 |
| **M3 P0 工具与审批** | 迁移/实现 `read`/`glob`/`grep`/`edit`/`write`/`shell`（超时转后台）/`job_*`/`web_fetch`、两级前缀收窄审批、诚实沙盒降级、`tool_call_logs` | 待开发 |
| **M4 P1 工具与管理页** | `todo_write`、`ask_user`、设置 → 工具管理页、`tool_settings`、重新加载、试运行、调用记录 | 待开发 |
| **M5 MCP** | `mcp.json` 解析、stdio 客户端、工具映射、连接状态与重连 | 待开发 |
| **M6 Skills** | `skills/` 规范与加载、在对话中按任务推荐 | 待规划 |

---

## 13. 验收标准

- [ ] **工具集与加载**：10 个 P0 工具 + 2 个 P1 工具均按规范工作；内置、本地扩展、MCP 同名后者覆盖；单个来源加载失败不影响其他工具启动。
- [ ] **权限与单调守卫**：`deny > ask > allow` 严格生效；敏感路径、`.git/` 写入与 SSRF 内网请求不可被任何规则或通配符绕过；多词命令“不再询问”正确收窄为两级前缀，不可分析命令禁止保存。
- [ ] **诚实沙盒降级**：无法启用 OS 沙盒时显式进入 `approval-only` 并在 UI 提示，绝不静默裸跑。
- [ ] **截断与落盘**：工具输出超过 2,000 行或 50 KiB 时保留首尾并将完整文件落盘至 `tool-output/`，模型可通过 `read(offset, limit)` 翻阅完整内容；7 天自动清理。
- [ ] **KV Cache 与死循环保护**：运行时状态变更采用追加消息，不破坏 System Prompt 前缀；相同工具+参数连续重复 3/5 次注入提醒，第 8 次硬拦截。
- [ ] **管理页与审计**：支持筛选、启停、重载、试运行与分页；所有调用（含拒绝与死循环拦截）写入 `tool_call_logs`，超 5,000 条 FIFO 清理。
