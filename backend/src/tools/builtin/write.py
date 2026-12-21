from __future__ import annotations

from pathlib import Path
from typing import Any

from src.tools.base import RiskLevel, Tool, ToolContext, ToolResult


class WriteTool(Tool):
    name = "write"
    description = "创建新文件或完整覆写已有文本文件（父目录不存在时自动创建）。"
    parameters = {
        "type": "object",
        "properties": {
            "path": {"type": "string", "description": "目标文件路径"},
            "content": {"type": "string", "description": "要写入的完整文本内容"},
        },
        "required": ["path", "content"],
    }
    risk_level = RiskLevel.CONFIRM

    async def run(self, context: ToolContext | None = None, **kwargs: Any) -> ToolResult:
        raw_path = str(kwargs.get("path", "")).strip()
        content = str(kwargs.get("content", ""))
        if not raw_path:
            return ToolResult(False, error="缺少 path 参数")

        target = Path(raw_path)
        if not target.is_absolute() and context and context.workspace_root:
            target = context.workspace_root / target
        target = target.resolve()

        existed = target.exists()
        try:
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(content, encoding="utf-8")
        except OSError as exc:
            return ToolResult(False, error=f"写入文件失败：{exc}")

        action = "覆写" if existed else "创建"
        return ToolResult(True, f"已{action}文件 {target}（共 {len(content.splitlines())} 行）。")
