from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from typing import Any

# 不计入死循环重复统计的记账类工具
_EXEMPT_TOOLS = {"todo_write"}
# 触发重置连续重复计数的交互/等待类工具
_RESET_TOOLS = {"ask_user", "job_output", "job_list"}

REMIND_THRESHOLDS = (3, 5)
BLOCK_THRESHOLD = 8


@dataclass
class LoopCheckResult:
    blocked: bool = False
    reminder: str | None = None
    repeat_count: int = 0


class LoopGuard:
    """
    轻量级死循环保护（[3, 5, 8] 渐进提醒与硬拦截）：
    对 (tool_name, normalized_args_hash) 统计连续重复次数，避免模型烧光 Token。
    """

    def __init__(self) -> None:
        self._last_sig: str | None = None
        self._repeat_count: int = 0

    def _signature(self, tool_name: str, arguments: dict[str, Any]) -> str:
        canonical = json.dumps(arguments, sort_keys=True, ensure_ascii=False, default=str)
        digest = hashlib.sha256(f"{tool_name}:{canonical}".encode("utf-8")).hexdigest()[:16]
        return f"{tool_name}:{digest}"

    def check(self, tool_name: str, arguments: dict[str, Any]) -> LoopCheckResult:
        if tool_name in _RESET_TOOLS:
            self._last_sig = None
            self._repeat_count = 0
            return LoopCheckResult()

        if tool_name in _EXEMPT_TOOLS:
            return LoopCheckResult()

        sig = self._signature(tool_name, arguments)
        if sig == self._last_sig:
            self._repeat_count += 1
        else:
            self._last_sig = sig
            self._repeat_count = 1

        if self._repeat_count >= BLOCK_THRESHOLD:
            return LoopCheckResult(
                blocked=True,
                reminder=(
                    f"[LoopGuard 已拦截] 你已连续 {self._repeat_count} 次以完全相同的参数调用 `{tool_name}`。"
                    f"该调用已被硬拦截以防止死循环，请立即更换思路、调整参数或向用户汇报当前阻塞点。"
                ),
                repeat_count=self._repeat_count,
            )

        if self._repeat_count in REMIND_THRESHOLDS:
            return LoopCheckResult(
                blocked=False,
                reminder=(
                    f"\n\n[LoopGuard 提醒] 你已连续 {self._repeat_count} 次以相同参数调用 `{tool_name}`。"
                    f"如果结果未达预期，请尝试更换工具、调整参数或缩小问题范围（达到 {BLOCK_THRESHOLD} 次将被拦截）。"
                ),
                repeat_count=self._repeat_count,
            )

        return LoopCheckResult(repeat_count=self._repeat_count)
