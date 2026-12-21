from __future__ import annotations

import asyncio
import fnmatch
import re
import shutil
from pathlib import Path
from typing import Any

from src.tools.base import RiskLevel, Tool, ToolContext, ToolResult

_SKIP_DIRS = {".git", "node_modules", "__pycache__", ".venv", "venv", "dist", "dist-electron", ".idea", ".vscode"}
_MAX_MATCHES = 100


class GrepTool(Tool):
    name = "grep"
    description = "在工作区文件中按正则表达式搜索文本内容（优先使用 ripgrep，不可用时自动降级 Python 搜索）。"
    parameters = {
        "type": "object",
        "properties": {
            "pattern": {"type": "string", "description": "搜索关键词或正则表达式"},
            "path": {"type": "string", "description": "搜索目录或文件（默认当前工作区）"},
            "include": {"type": "string", "description": "可选的文件名过滤，如 *.py 或 *.ts"},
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

        if not root.exists():
            return ToolResult(False, error=f"路径不存在：{root}")

        include = str(kwargs.get("include") or "").strip()
        rg_bin = shutil.which("rg")
        if rg_bin:
            args = [rg_bin, "--line-number", "--no-heading", "--color", "never", "--max-count", "20"]
            if include:
                args.extend(["--glob", include])
            args.extend([pattern, str(root)])
            try:
                proc = await asyncio.create_subprocess_exec(
                    *args,
                    stdout=asyncio.subprocess.PIPE,
                    stderr=asyncio.subprocess.PIPE,
                )
                stdout, stderr = await asyncio.wait_for(proc.communicate(), timeout=20.0)
                if proc.returncode in (0, 1):
                    out = stdout.decode("utf-8", errors="replace").strip()
                    if not out:
                        return ToolResult(True, f"未找到匹配 `{pattern}` 的内容。")
                    lines = out.splitlines()
                    if len(lines) > _MAX_MATCHES:
                        out = "\n".join(lines[:_MAX_MATCHES]) + f"\n... (已达上限 {_MAX_MATCHES} 条)"
                    return ToolResult(True, out)
            except Exception:
                pass  # 降级到 Python 正则搜索

        try:
            regex = re.compile(pattern)
        except re.error as exc:
            return ToolResult(False, error=f"无效的正则表达式：{exc}")

        hits: list[str] = []
        files = [root] if root.is_file() else self._iter_files(root, include)
        for fpath in files:
            try:
                if fpath.stat().st_size > 2 * 1024 * 1024:
                    continue
                text = fpath.read_text(encoding="utf-8", errors="ignore")
            except OSError:
                continue
            for idx, line in enumerate(text.splitlines(), start=1):
                if regex.search(line):
                    rel = fpath.relative_to(root).as_posix() if root.is_dir() else fpath.name
                    hits.append(f"{rel}:{idx}: {line.strip()[:200]}")
                    if len(hits) >= _MAX_MATCHES:
                        return ToolResult(True, "\n".join(hits) + f"\n... (已达上限 {_MAX_MATCHES} 条)")

        return ToolResult(True, "\n".join(hits) if hits else f"未找到匹配 `{pattern}` 的内容。")

    @staticmethod
    def _iter_files(root: Path, include: str) -> list[Path]:
        result: list[Path] = []
        for dirpath, dirnames, filenames in root.walk():
            dirnames[:] = [d for d in sorted(dirnames) if d not in _SKIP_DIRS]
            for fname in sorted(filenames):
                if include and not fnmatch.fnmatch(fname, include):
                    continue
                result.append(dirpath / fname)
        return result
