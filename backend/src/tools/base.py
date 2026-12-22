from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from enum import Enum
from pathlib import Path
from typing import Any


class RiskLevel(str, Enum):
    SAFE = "safe"  # 默认 allow（只读/无副作用）
    CONFIRM = "confirm"  # 默认 ask（写操作/受控修改）
    DANGEROUS = "dangerous"  # 默认 ask（高危命令，红色提示）


@dataclass
class ToolContext:
    """单次工具调用的运行时上下文。"""

    conversation_id: str = ""
    user_id: str = ""
    role: str = "standard"
    workspace_root: Path | None = None
    sandbox_mode: str = "approval-only"  # os-sandbox | approval-only


@dataclass
class ToolResult:
    ok: bool
    output: str = ""
    error: str = ""
    metadata: dict[str, Any] = field(default_factory=dict)


class Tool(ABC):
    """所有工具（内置 / 本地扩展 / MCP 映射）的统一基类。"""

    name: str = ""
    description: str = ""
    parameters: dict[str, Any] = {"type": "object", "properties": {}}
    risk_level: RiskLevel = RiskLevel.SAFE
    source: str = "builtin"  # builtin / local / mcp
    deferred: bool = False  # True 表示懒加载工具，需通过 tool_search 按需挂载
    tags: tuple[str, ...] = ()  # 供 tool_search 检索的关键词标签

    @abstractmethod
    async def run(self, context: ToolContext | None = None, **kwargs: Any) -> ToolResult:
        raise NotImplementedError

    def to_function_schema(self) -> dict[str, Any]:
        """导出 OpenAI function-calling 兼容 schema。"""
        return {
            "type": "function",
            "function": {
                "name": self.name,
                "description": self.description,
                "parameters": self.parameters,
            },
        }
