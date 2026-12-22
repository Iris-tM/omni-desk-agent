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

    def list_for_session(self, active_deferred: set[str] | None = None) -> list[Tool]:
        """仅返回常驻核心工具（deferred=False）以及当前会话已按需激活的懒加载工具。"""
        active = active_deferred or set()
        return [
            t
            for t in self.list_enabled()
            if not t.deferred or t.name in active
        ]

    def search_deferred(self, query: str, limit: int = 8) -> list[Tool]:
        """按名称、标签与描述关键词检索懒加载工具。"""
        tokens = [tok.strip().lower() for tok in query.replace(",", " ").split() if tok.strip()]
        candidates = [t for t in self.list_enabled() if t.deferred]
        if not tokens:
            return candidates[:limit]

        scored: list[tuple[int, Tool]] = []
        for tool in candidates:
            name_l = tool.name.lower()
            desc_l = tool.description.lower()
            tags_l = " ".join(tool.tags).lower()
            score = 0
            for tok in tokens:
                if tok == name_l:
                    score += 10
                elif tok in name_l:
                    score += 6
                if tok in tags_l:
                    score += 5
                if tok in desc_l:
                    score += 2
            if score > 0:
                scored.append((score, tool))
        scored.sort(key=lambda item: (-item[0], item[1].name))
        return [t for _, t in scored[:limit]]

    def export_schemas(self, active_deferred: set[str] | None = None) -> list[dict[str, Any]]:
        return [t.to_function_schema() for t in self.list_for_session(active_deferred)]

    def clear(self) -> None:
        self._tools.clear()


_registry = ToolRegistry()


def get_registry() -> ToolRegistry:
    return _registry
