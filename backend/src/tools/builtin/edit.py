from __future__ import annotations

from pathlib import Path
from typing import Any

from src.tools.base import RiskLevel, Tool, ToolContext, ToolResult


class EditTool(Tool):
    name = "edit"
    description = "精确替换文件中的指定文本（推荐用于局部代码修改，避免整文件覆写出错）。"
    parameters = {
        "type": "object",
        "properties": {
            "path": {"type": "string", "description": "目标文件路径"},
            "old_string": {"type": "string", "description": "待替换的精确原文"},
            "new_string": {"type": "string", "description": "替换后的新文本"},
            "replace_all": {"type": "boolean", "description": "是否替换所有匹配项（默认 false，要求唯一匹配）"},
        },
        "required": ["path", "old_string", "new_string"],
    }
    risk_level = RiskLevel.CONFIRM

    async def run(self, context: ToolContext | None = None, **kwargs: Any) -> ToolResult:
        raw_path = str(kwargs.get("path", "")).strip()
        old_str = str(kwargs.get("old_string", ""))
        new_str = str(kwargs.get("new_string", ""))
        replace_all = bool(kwargs.get("replace_all", False))

        if not raw_path or not old_str:
            return ToolResult(False, error="缺少 path 或 old_string 参数")

        target = Path(raw_path)
        if not target.is_absolute() and context and context.workspace_root:
            target = context.workspace_root / target
        target = target.resolve()

        if not target.exists() or not target.is_file():
            return ToolResult(False, error=f"文件不存在：{target}")

        try:
            content = target.read_text(encoding="utf-8")
        except OSError as exc:
            return ToolResult(False, error=f"读取文件失败：{exc}")

        count = content.count(old_str)
        if count == 0:
            return ToolResult(False, error="未在文件中找到完全匹配的 old_string，请先使用 read 核对原文。")
        if count > 1 and not replace_all:
            return ToolResult(
                False,
                error=f"old_string 在文件中出现了 {count} 次，请提供更多上下文使其唯一，或设置 replace_all=true。",
            )

        updated = content.replace(old_str, new_str) if replace_all else content.replace(old_str, new_str, 1)
        try:
            target.write_text(updated, encoding="utf-8")
        except OSError as exc:
            return ToolResult(False, error=f"写入文件失败：{exc}")

        replaced_n = count if replace_all else 1
        return ToolResult(True, f"已成功修改 {target}（替换 {replaced_n} 处）。")
