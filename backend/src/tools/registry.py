from __future__ import annotations

from typing import Any

from src.tools.base import Tool


class ToolRegistry:
    def __init__(self) -> None:
        self._tools: dict[str, Tool] = {}
        self._disabled: set[str] = set()

    def register(self, tool: Tool) -> None:
        """同名工具后注册者覆盖先注册者。"""
        self._tools[tool.name] = tool

    def get(self, name: str) -> Tool | None:
        if name in self._disabled:
            return None
        return self._tools.get(name)

    def set_enabled(self, name: str, enabled: bool) -> None:
        if enabled:
            self._disabled.discard(name)
        else:
            self._disabled.add(name)

    def list_all(self) -> list[Tool]:
        return list(self._tools.values())

    def list_enabled(self) -> list[Tool]:
        return [t for n, t in self._tools.items() if n not in self._disabled]

    def export_schemas(self) -> list[dict[str, Any]]:
        return [t.to_function_schema() for t in self.list_enabled()]

    def clear(self) -> None:
        self._tools.clear()


_registry = ToolRegistry()


def get_registry() -> ToolRegistry:
    return _registry
