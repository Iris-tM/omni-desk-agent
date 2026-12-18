from __future__ import annotations

import os
import re
from typing import Any

# 默认启用 PII 脱敏与回填，可通过 .env 中 ENABLE_PII_MASKING=false 关闭
PII_ENABLED = os.getenv("ENABLE_PII_MASKING", "true").lower() not in ("0", "false", "no")

_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    # 中国大陆 18 位身份证号
    ("ID", re.compile(r"\b[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx]\b")),
    # 中国大陆 11 位手机号
    ("PHONE", re.compile(r"(?<!\d)1[3-9]\d{9}(?!\d)")),
    # 电子邮箱
    ("EMAIL", re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")),
    # 银行卡号（16-19 位连续数字）
    ("CARD", re.compile(r"(?<!\d)(?:62|4|5)\d{15,18}(?!\d)")),
]


class PIISanitizer:
    """会话级 PII 脱敏与回填器：发往上游前替换为占位符，返回给用户前无损还原。"""

    def __init__(self, enabled: bool | None = None) -> None:
        self.enabled = PII_ENABLED if enabled is None else enabled
        self._value_to_token: dict[str, str] = {}
        self._token_to_value: dict[str, str] = {}
        self._counters: dict[str, int] = {}

    def mask_text(self, text: str) -> str:
        if not self.enabled or not text:
            return text
        result = text
        for label, pattern in _PATTERNS:
            def _repl(match: re.Match[str], _label: str = label) -> str:
                raw = match.group(0)
                if raw in self._value_to_token:
                    return self._value_to_token[raw]
                idx = self._counters.get(_label, 0) + 1
                self._counters[_label] = idx
                token = f"[PII_{_label}_{idx}]"
                self._value_to_token[raw] = token
                self._token_to_value[token] = raw
                return token

            result = pattern.sub(_repl, result)
        return result

    def mask_messages(self, messages: list[dict[str, Any]]) -> list[dict[str, Any]]:
        if not self.enabled:
            return messages
        masked: list[dict[str, Any]] = []
        for m in messages:
            content = m.get("content")
            if isinstance(content, str):
                masked.append({**m, "content": self.mask_text(content)})
            elif isinstance(content, list):
                new_parts = []
                for part in content:
                    if isinstance(part, dict) and part.get("type") == "text" and isinstance(part.get("text"), str):
                        new_parts.append({**part, "text": self.mask_text(part["text"])})
                    else:
                        new_parts.append(part)
                masked.append({**m, "content": new_parts})
            else:
                masked.append(m)
        return masked

    def unmask_text(self, text: str) -> str:
        if not self.enabled or not self._token_to_value or not text:
            return text
        result = text
        for token, raw in self._token_to_value.items():
            if token in result:
                result = result.replace(token, raw)
        return result

    @property
    def masked_count(self) -> int:
        return len(self._token_to_value)
