from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass
from enum import Enum
from typing import Any


class RiskLevel(str, Enum):
    SAFE = "safe"  # 自动执行
    CONFIRM = "confirm"  # 执行前需用户确认
    DANGEROUS = "dangerous"  # 强制二次确认


@dataclass
class ToolResult:
    ok: bool
    output: str = ""
    error: str = ""


class Tool(ABC):
    """所有工具（内置 / 本地扩展 / MCP 映射）的统一基类。"""

    name: str = ""
    description: str = ""
    parameters: dict[str, Any] = {"type": "object", "properties": {}}
    risk_level: RiskLevel = RiskLevel.SAFE
    source: str = "builtin"  # builtin / local / mcp

    @abstractmethod
    async def run(self, **kwargs: Any) -> ToolResult:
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
