from __future__ import annotations

from typing import Any

from src.tools.base import RiskLevel, Tool, ToolContext, ToolResult


class TodoWriteTool(Tool):
    name = "todo_write"
    description = "维护当前会话的结构化任务清单，用于多步骤任务规划与进度跟踪。"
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

    async def run(self, context: ToolContext | None = None, **kwargs: Any) -> ToolResult:
        todos = kwargs.get("todos") or []
        if not isinstance(todos, list):
            return ToolResult(False, error="todos 必须是数组")
        lines = [f"- [{t.get('status', 'pending')}] {t.get('content', '')}" for t in todos if isinstance(t, dict)]
        return ToolResult(True, "任务清单已更新：\n" + ("\n".join(lines) if lines else "（空）"), metadata={"todos": todos})


class AskUserTool(Tool):
    name = "ask_user"
    description = "当需求存在歧义或需要用户做方案决策时，向用户发起结构化提问并暂停等待回答。"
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

    async def run(self, context: ToolContext | None = None, **kwargs: Any) -> ToolResult:
        question = str(kwargs.get("question", "")).strip()
        options = kwargs.get("options") or []
        if not question:
            return ToolResult(False, error="缺少 question 参数")
        opt_text = ("\n候选项：\n" + "\n".join(f"- {o}" for o in options)) if options else ""
        return ToolResult(
            True,
            f"已向用户展示问题：{question}{opt_text}\n请直接等待用户在下一条消息中回复。",
            metadata={"question": question, "options": options, "multi_select": bool(kwargs.get("multi_select", False))},
        )
