# 功能细分 PRD 03：工具管理 (Tool Management)

> **所属总纲**：[prd.md](./prd.md)  
> **目标版本**：v0.3  
> **当前状态**：规划中（目录骨架、`Tool` 基类、注册表、加载器与风险权限策略已落地；工具调用循环、审批流、管理界面待迭代）  
> **入口位置**：对话流内联工具卡片 + 「设置 → 工具管理」页（不新增独立应用，不占用底部 Apps 栏）  
> **代码归属**：后端 `backend/src/tools/`、路由 `backend/src/api/routes_tools.py`；前端 `frontend/src/renderer/features/tools/`；用户扩展目录 `%APPDATA%\DesktopAgent\`

---

## 1. 模块目的

### 1.1 要解决的问题
当前 Agent 只能「对话」，无法「做事」：不能读取本地文件、搜索代码、执行命令，也无法接入用户已有的外部能力。**工具管理**要让模型在**可控、可见、可审计**的前提下调用工具完成真实任务。

### 1.2 核心目标
1. **让模型能做事**：向模型暴露一组统一的工具（function calling），由 Agent 循环「模型决策 → 工具执行 → 结果回传 → 继续推理」直至任务完成。
2. **默认够用，扩展方便**：开箱即有一组默认工具；用户无需改源码即可通过本地文件或 MCP 接入新工具。
3. **安全可控**：每个工具有风险等级；高危操作必须由用户在对话内审批；不同角色拥有不同工具权限；所有调用留有审计记录。
4. **可见可管**：用户能在界面上看到有哪些工具、来自哪里、风险多高，并能逐个启停。

### 1.3 非目标（本模块不做）
- 不做工具市场 / 在线下载（仅支持本地文件与 MCP 配置接入）。
- 不做云端沙箱；工具直接运行在用户本机，安全靠「风险分级 + 审批 + 工作区范围限制」保障。
- Multi-Agent 编排与上下文压缩属于 v0.4，不在本模块范围。

---

## 2. 核心概念

| 概念 | 说明 |
| :--- | :--- |
| **Tool（工具）** | 模型可调用的最小能力单元：名称 + 说明 + 参数 Schema + 风险等级 + 执行函数。 |
| **Tool Source（来源）** | `builtin`（内置）/ `local`（用户本地扩展）/ `mcp`（外部 MCP Server 映射）。三类对模型呈现完全一致。 |
| **MCP Server** | 遵循 Model Context Protocol 的外部进程，其暴露的工具被映射为 `mcp` 来源的 Tool，名称加 `服务名__` 前缀防重名。 |
| **Skill（技能）** | 一段可复用的「任务说明 + 推荐工具组合」（Markdown 规范），用于指导模型完成特定类型任务；**不是可执行代码**，本阶段仅做规范预留，后续迭代加载。 |
| **Risk Level（风险等级）** | `safe` 自动执行 / `confirm` 执行前确认 / `dangerous` 强制二次确认并展示完整参数。 |
| **工作区（Workspace）** | 当前对话所属项目文件夹；文件类工具默认只允许访问工作区内路径。 |

---

## 3. 目录与加载

### 3.1 内置工具（随代码发布）
工具是 Agent 运行时的通用能力，不属于垂直业务应用，因此与 `core/`、`api/` 同级，不放入 `apps/`：

```text
backend/src/tools/
├── base.py          # Tool 抽象基类 + RiskLevel + ToolResult
├── registry.py      # 注册表：注册 / 查找 / 启停 / 导出 function-calling schema
├── loader.py        # 统一加载入口：内置 → 本地扩展 → MCP
├── permissions.py   # 风险分级与角色权限策略
├── builtin/         # 默认工具（每个文件一个或多个 Tool 子类）
└── mcp/             # MCP 客户端适配
```

### 3.2 用户扩展（不随仓库发布）
```text
%APPDATA%\DesktopAgent\
├── tools/        # 用户自定义 Python 工具（*.py，以下划线开头的文件忽略）
├── skills/       # Skills 规范文件（预留）
└── mcp.json      # MCP Server 配置
```

### 3.3 加载规则
- 应用启动与「重新加载」操作时执行 `load_all_tools()`，顺序固定：**内置 → 本地 → MCP**，**同名后加载者覆盖先加载者**，覆盖事件写入日志并在管理页标注。
- 单个本地文件或单个 MCP Server 加载失败，只记录日志并在管理页显示错误状态，**不影响**其他工具与服务启动。
- 工具的启停状态持久化在 SQLite，重启后保持。

---

## 4. 默认内置工具清单

| 工具名 | 作用 | 风险等级 | 说明 |
| :--- | :--- | :---: | :--- |
| `fs_read` | 读取文本文件 / 列出目录 | `safe` | 默认限制在工作区内；单次最多返回 20,000 字符，超出截断并提示 |
| `code_search` | 在目录下按关键字搜索文本 | `safe` | 自动跳过 `.git`、`node_modules`、`dist` 等目录；最多 100 条匹配 |
| `web_fetch` | 抓取网页正文 | `safe` | 仅 `http/https`，超时与大小受限，禁止访问本机与内网地址 |
| `fs_write` | 创建 / 覆盖 / 追加文本文件 | `confirm` | 仅限工作区内；确认卡片展示目标路径与内容摘要（覆盖时展示 diff） |
| `shell_exec` | 执行终端命令 | `dangerous` | 工作目录为工作区；强制二次确认并展示完整命令；超时强杀；输出截断 |

> 已落地：`fs_read`、`code_search`。其余工具随审批流一起交付，**未做审批流前不得上线 `confirm` / `dangerous` 级工具**。

---

## 5. 统一 Tool 接口约定

| 字段 | 说明 |
| :--- | :--- |
| `name` | 全局唯一，`snake_case` |
| `description` | 面向模型的功能说明，需写清「何时该用、何时不该用」 |
| `parameters` | JSON Schema（OpenAI function-calling 兼容） |
| `risk_level` | `safe` / `confirm` / `dangerous` |
| `source` | `builtin` / `local` / `mcp`，由加载器自动写入 |
| `run(**kwargs)` | 异步执行入口，返回 `ToolResult(ok, output, error)`；不得抛出未处理异常 |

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
- MCP 工具的风险等级默认 `confirm`，可在配置里按 Server 覆盖；管理页显示该 Server 的连接状态与工具数。
- Server 启动失败或中途退出时标记为「已断开」，并支持手动重连。

---

## 6. 工具调用流程（Agent 循环）

1. 对话请求到达 `/api/chat/stream`，后端按当前用户角色取出**已启用且有权限**的工具，导出 schema 随请求发给模型。
2. 模型返回 `tool_call`：
   - `safe`：自动执行；
   - `confirm` / `dangerous`：通过 SSE 推送 `tool_approval` 事件，**挂起循环**等待前端 `POST /api/tools/approvals/{id}`（允许 / 拒绝），超时（默认 120 秒）视为拒绝。
3. 工具执行结果（或拒绝/错误原因）作为 `tool` 消息回传模型，继续推理。
4. 重复直至模型给出最终回答，或触发上限：**单轮对话最多 10 轮工具调用**、**单次工具执行超时 60 秒**（`shell_exec` 可配置）、**单次结果最大 20,000 字符**。
5. 用户点击「停止」时，终止循环并强杀正在运行的工具进程。

新增 SSE 事件：`tool_call`（开始调用）、`tool_approval`（等待审批）、`tool_result`（执行结束）。

---

## 7. 风险分级、审批与权限

### 7.1 审批规则
| 风险等级 | 行为 | 前端展示 |
| :--- | :--- | :--- |
| `safe` | 自动执行 | 内联工具卡片（名称、参数摘要、耗时、结果摘要，可展开完整内容） |
| `confirm` | 执行前确认 | 卡片内显示「允许 / 拒绝」；可选「本次对话内不再询问该工具」 |
| `dangerous` | 强制二次确认 | 展示完整命令/参数，**每次调用都必须确认**，不提供「不再询问」 |

### 7.2 角色权限
| 角色 | 可用工具 |
| :--- | :--- |
| `admin` / `vip` | 全部已启用工具（`confirm`、`dangerous` 仍需审批） |
| `standard` / `video` | 仅 `safe` 工具 |

管理员可在管理页对单个工具设置「仅管理员可用」。

### 7.3 运行时安全约束
- **路径范围**：文件类工具默认只能访问当前工作区；访问工作区外路径一律升级为 `confirm`。
- **敏感路径黑名单**：禁止读写 `%APPDATA%\DesktopAgent\`（含数据库与日志）、系统目录、用户 `.ssh` 目录。
- **网络范围**：`web_fetch` 禁止访问 `localhost`、回环与内网网段。
- **输出脱敏**：工具结果回传模型前，复用 `core/pii.py` 的脱敏能力（遵循 `ENABLE_PII_MASKING` 开关）。
- **审计**：所有调用（含被拒绝的）写入 `tool_call_logs`。

---

## 8. 界面设计

遵循 [ui-design-rules.md](../.agent/rules/ui-design-rules.md)：无细线边框、纯色块、主题适配、紧凑表格、列表超过 10 行分页。

### 8.1 对话内联工具卡片
- 嵌入助手消息流，按时间顺序与文本交替出现；状态：`执行中`（转圈）/ `成功` / `失败` / `等待确认` / `已拒绝`。
- 默认折叠，仅显示「图标 + 工具名 + 关键参数 + 耗时」；点击展开完整入参与结果。
- 审批卡片使用醒目的纯色块按钮（允许 / 拒绝），`dangerous` 使用红色色块并展示完整命令。

### 8.2 设置 → 工具管理页
- **顶部**：搜索框 + 来源筛选（全部 / 内置 / 本地 / MCP）+ 风险筛选 + 紧凑图标按钮（重新加载、打开扩展目录）。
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
- **规则说明**：`!` 图标按钮弹出风险等级与角色权限说明（表格形式）。

---

## 9. 数据模型 (SQLite)

- **`tool_settings`**：`name`（PK）、`enabled`（INTEGER）、`admin_only`（INTEGER）、`updated_at`。
- **`tool_call_logs`**：`id`、`conversation_id`、`user_id`、`tool_name`、`source`、`risk_level`、`arguments_json`、`result_summary`、`status`（`success` / `error` / `denied` / `timeout`）、`approved_by_user`（INTEGER）、`duration_ms`、`created_at`。

### 9.1 容量上限
- `tool_call_logs` 最大保留 **5,000 条**，超出按 `created_at` FIFO 清理。
- 单个用户目录下本地扩展工具最多加载 **100** 个；MCP Server 最多 **20** 个。

---

## 10. 后端接口

| 方法 | 路径 | 权限 | 说明 |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/tools` | 登录用户 | 返回当前角色可见的工具列表（含来源、风险、启停、加载错误） |
| `PUT` | `/api/tools/{name}` | 管理员 | 更新启用状态与「仅管理员」开关 |
| `POST` | `/api/tools/reload` | 管理员 | 重新加载内置 / 本地 / MCP |
| `POST` | `/api/tools/{name}/test` | 管理员 | 试运行 `safe` 工具 |
| `POST` | `/api/tools/approvals/{id}` | 登录用户 | 提交审批结果（允许 / 拒绝 / 本次对话不再询问） |
| `GET` | `/api/tools/mcp` | 管理员 | MCP Server 列表与连接状态 |
| `POST` | `/api/tools/mcp/{server}/reconnect` | 管理员 | 手动重连 |

---

## 11. 可观测性
- 加载过程、覆盖事件、加载失败、MCP 连接与断开均写入 `backend.log`。
- 工具调用审计可在「设置 → 工具管理 → 调用记录」中分页查看（每页 20 条）。

---

## 12. 分阶段交付

| 阶段 | 交付内容 | 状态 |
| :--- | :--- | :---: |
| **M1 骨架** | `base` / `registry` / `loader` / `permissions` + 内置 `fs_read`、`code_search` | 已完成 |
| **M2 调用循环** | `/api/chat/stream` 接入 tool-calling 循环、SSE 事件、对话内联工具卡片、停止即终止 | 待开发 |
| **M3 审批与写操作** | 审批流（`tool_approval`）、`fs_write`、`shell_exec`、路径范围与黑名单、`tool_call_logs` | 待开发 |
| **M4 管理页** | 设置 → 工具管理页、`tool_settings`、重新加载、试运行、调用记录 | 待开发 |
| **M5 MCP** | `mcp.json` 解析、stdio 客户端、工具映射、连接状态与重连 | 待开发 |
| **M6 Skills** | `skills/` 规范与加载、在对话中按任务推荐 | 待规划 |

---

## 13. 验收标准

- [ ] **工具加载**：内置、本地扩展、MCP 三类工具均能被发现；同名按后者覆盖；单个来源加载失败不影响其他工具与服务启动，并在管理页可见错误。
- [ ] **调用循环**：模型可连续调用多个工具并基于结果继续回答；触发 10 轮、60 秒、20,000 字符任一上限时能安全终止并向模型说明原因；点击停止可立即终止并清理子进程。
- [ ] **审批与权限**：`confirm` / `dangerous` 工具未经用户允许绝不执行，超时视为拒绝；`standard` / `video` 角色无法调用非 `safe` 工具；工作区外路径与敏感路径被拦截。
- [ ] **管理页**：可按来源与风险筛选、逐项启停并持久化、重新加载、试运行；列表无细线、超过 10 行自动分页。
- [ ] **审计与容量**：所有调用（含拒绝）均有记录，日志超过 5,000 条按 FIFO 清理。
