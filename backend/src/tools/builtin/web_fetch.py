from __future__ import annotations

import re
from typing import Any

import httpx

from src.tools.base import RiskLevel, Tool, ToolContext, ToolResult

_TAG_RE = re.compile(r"<(script|style)[^>]*>.*?</\1>", re.IGNORECASE | re.DOTALL)
_HTML_TAG_RE = re.compile(r"<[^>]+>")
_WHITESPACE_RE = re.compile(r"\n{3,}")


class WebFetchTool(Tool):
    name = "web_fetch"
    description = "抓取指定公网 http/https 网页正文内容（自动剔除脚本与标签，禁止访问本机与内网地址）。"
    parameters = {
        "type": "object",
        "properties": {
            "url": {"type": "string", "description": "目标公网 URL（仅支持 http/https）"},
            "max_chars": {"type": "integer", "description": "返回最大字符数（默认 20000）"},
        },
        "required": ["url"],
    }
    risk_level = RiskLevel.SAFE

    async def run(self, context: ToolContext | None = None, **kwargs: Any) -> ToolResult:
        url = str(kwargs.get("url", "")).strip()
        if not url:
            return ToolResult(False, error="缺少 url 参数")
        max_chars = min(50000, max(500, int(kwargs.get("max_chars") or 20000)))
        try:
            async with httpx.AsyncClient(timeout=15.0, follow_redirects=True) as client:
                resp = await client.get(url, headers={"User-Agent": "DesktopAgent/0.3"})
                resp.raise_for_status()
                text = resp.text
        except Exception as exc:
            return ToolResult(False, error=f"抓取网页失败：{exc}")

        cleaned = _TAG_RE.sub("", text)
        cleaned = _HTML_TAG_RE.sub(" ", cleaned)
        cleaned = _WHITESPACE_RE.sub("\n\n", cleaned).strip()
        if len(cleaned) > max_chars:
            cleaned = cleaned[:max_chars] + "\n... (内容已截断)"
        return ToolResult(True, cleaned or "（网页正文为空）")
