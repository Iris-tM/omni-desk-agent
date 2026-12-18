from __future__ import annotations

from pathlib import Path
from typing import Any

from src.tools.base import RiskLevel, Tool, ToolResult

SKIP_DIRS = {".git", "node_modules", "__pycache__", ".venv", "dist", "dist-electron"}
MAX_RESULTS = 100


class CodeSearchTool(Tool):
    name = "code_search"
    description = "在指定目录下按关键字搜索文本文件内容，返回匹配的文件、行号与行内容。"
    parameters = {
        "type": "object",
        "properties": {
            "root": {"type": "string", "description": "搜索根目录的绝对路径"},
            "query": {"type": "string", "description": "要搜索的关键字（不区分大小写）"},
        },
        "required": ["root", "query"],
    }
    risk_level = RiskLevel.SAFE

    async def run(self, **kwargs: Any) -> ToolResult:
        root = Path(str(kwargs.get("root", "")))
        query = str(kwargs.get("query", "")).lower()
        if not root.is_dir() or not query:
            return ToolResult(False, error="root 必须是有效目录且 query 不能为空")
        hits: list[str] = []
        for f in root.rglob("*"):
            if len(hits) >= MAX_RESULTS:
                break
            if not f.is_file() or any(part in SKIP_DIRS for part in f.parts):
                continue
            try:
                for i, line in enumerate(f.read_text(encoding="utf-8").splitlines(), 1):
                    if query in line.lower():
                        hits.append(f"{f}:{i}: {line.strip()[:200]}")
                        if len(hits) >= MAX_RESULTS:
                            break
            except (OSError, UnicodeDecodeError):
                continue
        return ToolResult(True, "\n".join(hits) if hits else "无匹配结果")
