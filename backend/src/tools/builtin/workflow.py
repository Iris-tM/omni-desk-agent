from __future__ import annotations

from typing import Any

from src.tools.base import RiskLevel, Tool, ToolContext, ToolResult
from src.tools.registry import get_registry


class ToolSearchTool(Tool):
    name = "tool_search"
    description = (
        "按需懒加载检索工具。当你需要处理 PDF、Excel/CSV、Word(docx)、图片处理、邮件、剪贴板、"
        "压缩包(zip)、打开系统文件、任务清单(todo) 或外部 MCP/本地扩展工具时，"
        "先调用本工具按关键词搜索，命中后系统会自动把这些工具挂载到当前会话供你直接调用。"
    )
    parameters = {
        "type": "object",
        "properties": {
            "query": {
                "type": "string",
                "description": "检索关键词（支持空格分隔多个词），例如 'pdf'、'excel csv'、'image'、'email'、'clipboard'；留空列出所有可用扩展工具",
            }
        },
        "required": ["query"],
    }
    risk_level = RiskLevel.SAFE
    deferred = False

    async def run(self, context: ToolContext | None = None, **kwargs: Any) -> ToolResult:
        query = str(kwargs.get("query") or "").strip()
        registry = get_registry()
        matched = registry.search_deferred(query, limit=8)
        if not matched:
            return ToolResult(True, f"未找到匹配 `{query}` 的扩展工具。", metadata={"activated_tools": []})
        lines = [f"- `{t.name}` ({t.risk_level.value}): {t.description}" for t in matched]
        names = [t.name for t in matched]
        return ToolResult(
            True,
            "已为你按需加载以下工具（下一轮可直接调用）：\n" + "\n".join(lines),
            metadata={"activated_tools": names},
        )


class TodoWriteTool(Tool):
    name = "todo_write"
    description = "维护当前会话的结构化任务清单，用于复杂多步骤任务规划与进度跟踪。"
    parameters = {
        "type": "object",
        "properties": {
            "todos": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "id": {"type": "string"},
                        "content": {"type": "string"},
                        "status": {"type": "string", "enum": ["pending", "in_progress", "completed"]},
                    },
                    "required": ["id", "content", "status"],
                },
            }
        },
        "required": ["todos"],
    }
    risk_level = RiskLevel.SAFE
    deferred = True
    tags = ("todo", "plan", "task", "checklist", "任务", "清单", "规划")

    async def run(self, context: ToolContext | None = None, **kwargs: Any) -> ToolResult:
        todos = kwargs.get("todos") or []
        if not isinstance(todos, list):
            return ToolResult(False, error="todos 必须是数组")
        lines = [f"- [{t.get('status', 'pending')}] {t.get('content', '')}" for t in todos if isinstance(t, dict)]
        return ToolResult(True, "任务清单已更新：\n" + ("\n".join(lines) if lines else "（空）"), metadata={"todos": todos})


class AskUserTool(Tool):
    name = "ask_user"
    description = "当需求存在歧义或需要用户做方案决策时，向用户发起带自定义选项的结构化提问并等待点击选择。"
    parameters = {
        "type": "object",
        "properties": {
            "question": {"type": "string", "description": "要向用户提出的问题"},
            "options": {
                "type": "array",
                "items": {"type": "string"},
                "description": "可选的候选项列表",
            },
            "multi_select": {"type": "boolean", "description": "是否允许多选（默认 false）"},
        },
        "required": ["question"],
    }
    risk_level = RiskLevel.SAFE
    deferred = False

    async def run(self, context: ToolContext | None = None, **kwargs: Any) -> ToolResult:
        question = str(kwargs.get("question", "")).strip()
        options = kwargs.get("options") or []
        if not question:
            return ToolResult(False, error="缺少 question 参数")
        opt_text = ("\n候选项：\n" + "\n".join(f"- {o}" for o in options)) if options else ""
        return ToolResult(
            True,
            f"已向用户展示问题：{question}{opt_text}",
            metadata={"question": question, "options": options},
        )
