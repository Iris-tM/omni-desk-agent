from __future__ import annotations

import fnmatch
from pathlib import Path
from typing import Any

from src.tools.base import RiskLevel, Tool, ToolContext, ToolResult

_SKIP_DIRS = {".git", "node_modules", "__pycache__", ".venv", "venv", "dist", "dist-electron", ".idea", ".vscode"}
_MAX_RESULTS = 200


class GlobTool(Tool):
    name = "glob"
    description = "按通配符模式（如 `**/*.py`、`src/**/*.ts`）查找工作区内的文件，自动忽略常见构建与依赖目录。"
    parameters = {
        "type": "object",
        "properties": {
            "pattern": {"type": "string", "description": "glob 匹配模式，例如 **/*.py"},
            "path": {"type": "string", "description": "搜索根目录（默认当前工作区）"},
        },
        "required": ["pattern"],
    }
    risk_level = RiskLevel.SAFE

    async def run(self, context: ToolContext | None = None, **kwargs: Any) -> ToolResult:
        pattern = str(kwargs.get("pattern", "")).strip()
        if not pattern:
            return ToolResult(False, error="缺少 pattern 参数")

        raw_root = kwargs.get("path")
        if raw_root:
            root = Path(str(raw_root))
            if not root.is_absolute() and context and context.workspace_root:
                root = context.workspace_root / root
        elif context and context.workspace_root:
            root = context.workspace_root
        else:
            return ToolResult(False, error="当前会话未绑定项目文件夹，请先选择项目目录。")
        root = root.resolve()

        if not root.exists() or not root.is_dir():
            return ToolResult(False, error=f"目录不存在：{root}")

        matches: list[str] = []
        try:
            for dirpath, dirnames, filenames in root.walk():
                dirnames[:] = [d for d in sorted(dirnames) if d not in _SKIP_DIRS]
                for fname in sorted(filenames):
                    full = dirpath / fname
                    rel = full.relative_to(root).as_posix()
                    if fnmatch.fnmatch(rel, pattern) or fnmatch.fnmatch(fname, pattern):
                        matches.append(rel)
                        if len(matches) >= _MAX_RESULTS:
                            break
                if len(matches) >= _MAX_RESULTS:
                    break
        except OSError as exc:
            return ToolResult(False, error=f"搜索文件失败：{exc}")

        if not matches:
            return ToolResult(True, f"未找到匹配 `{pattern}` 的文件。")
        suffix = f"\n... (已达上限 {_MAX_RESULTS} 条)" if len(matches) >= _MAX_RESULTS else ""
        return ToolResult(True, "\n".join(matches) + suffix)
