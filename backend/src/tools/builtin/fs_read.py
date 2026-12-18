from __future__ import annotations

from pathlib import Path
from typing import Any

from src.tools.base import RiskLevel, Tool, ToolResult

MAX_CHARS = 20000


class FsReadTool(Tool):
    name = "fs_read"
    description = "读取指定文本文件内容，或列出目录下的文件。"
    parameters = {
        "type": "object",
        "properties": {"path": {"type": "string", "description": "文件或目录的绝对路径"}},
        "required": ["path"],
    }
    risk_level = RiskLevel.SAFE

    async def run(self, **kwargs: Any) -> ToolResult:
        p = Path(str(kwargs.get("path", "")))
        if not p.exists():
            return ToolResult(False, error=f"路径不存在: {p}")
        if p.is_dir():
            names = sorted(x.name + ("/" if x.is_dir() else "") for x in p.iterdir())
            return ToolResult(True, "\n".join(names[:500]))
        try:
            text = p.read_text(encoding="utf-8", errors="replace")
        except OSError as exc:
            return ToolResult(False, error=str(exc))
        return ToolResult(True, text[:MAX_CHARS])
