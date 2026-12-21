from __future__ import annotations

from pathlib import Path
from typing import Any

from src.tools.base import RiskLevel, Tool, ToolContext, ToolResult

_SKIP_DIRS = {".git", "node_modules", "__pycache__", ".venv", "venv", "dist", "dist-electron"}


def _resolve_path(raw_path: str, context: ToolContext | None) -> Path:
    p = Path(raw_path)
    if not p.is_absolute() and context and context.workspace_root:
        p = context.workspace_root / p
    return p.resolve()


class ReadTool(Tool):
    name = "read"
    description = (
        "读取本地文本文件（支持 offset/limit 按行分页，用于翻阅大文件或截断落盘文件）或列出目录内容。"
    )
    parameters = {
        "type": "object",
        "properties": {
            "path": {"type": "string", "description": "相对工作区路径或绝对路径"},
            "offset": {"type": "integer", "description": "起始行号（1-indexed，默认 1）", "minimum": 1},
            "limit": {"type": "integer", "description": "最多读取行数（默认 500，最大 2000）", "minimum": 1},
        },
        "required": ["path"],
    }
    risk_level = RiskLevel.SAFE

    async def run(self, context: ToolContext | None = None, **kwargs: Any) -> ToolResult:
        raw_path = str(kwargs.get("path", "")).strip()
        if not raw_path:
            return ToolResult(False, error="缺少 path 参数")
        target = _resolve_path(raw_path, context)
        if not target.exists():
            return ToolResult(False, error=f"路径不存在：{target}")

        if target.is_dir():
            try:
                entries = sorted(target.iterdir(), key=lambda x: (not x.is_dir(), x.name.lower()))
                lines = []
                for entry in entries:
                    if entry.name in _SKIP_DIRS:
                        continue
                    tag = "[DIR]" if entry.is_dir() else "[FILE]"
                    lines.append(f"{tag} {entry.name}{'/' if entry.is_dir() else ''}")
                return ToolResult(True, "\n".join(lines) if lines else "（空目录）")
            except PermissionError:
                return ToolResult(False, error=f"无权限读取目录：{target}")

        offset = max(1, int(kwargs.get("offset") or 1))
        limit = min(2000, max(1, int(kwargs.get("limit") or 500)))
        try:
            raw = target.read_bytes()
        except OSError as exc:
            return ToolResult(False, error=f"读取文件失败：{exc}")

        try:
            text = raw.decode("utf-8")
        except UnicodeDecodeError:
            text = raw.decode("gb18030", errors="replace")

        all_lines = text.splitlines()
        total = len(all_lines)
        start_idx = offset - 1
        end_idx = min(total, start_idx + limit)
        if start_idx >= total and total > 0:
            return ToolResult(True, f"（文件共 {total} 行，offset={offset} 超出范围）")

        numbered = [f"{i + 1}: {all_lines[i]}" for i in range(start_idx, end_idx)]
        header = f"# {target} (第 {offset}-{end_idx} 行，共 {total} 行)\n"
        return ToolResult(True, header + "\n".join(numbered))
