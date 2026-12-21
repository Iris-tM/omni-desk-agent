from __future__ import annotations

import logging
import os
import time
import uuid
from dataclasses import dataclass
from pathlib import Path

logger = logging.getLogger("desktop_agent")

MAX_OUTPUT_LINES = 2000
MAX_OUTPUT_BYTES = 50 * 1024  # 50 KiB (~12k tokens)
HEAD_BYTES = 20 * 1024
TAIL_BYTES = 20 * 1024
RETENTION_SECONDS = 7 * 24 * 3600  # 7 days


@dataclass
class TruncationOutcome:
    text: str
    truncated: bool
    spill_path: str | None = None
    original_lines: int = 0
    original_bytes: int = 0


def get_tool_output_dir() -> Path:
    if os.name == "nt":
        base = Path(os.getenv("APPDATA", Path.home() / "AppData" / "Roaming"))
    else:
        base = Path.home() / ".local" / "share"
    d = base / "DesktopAgent" / "tool-output"
    d.mkdir(parents=True, exist_ok=True)
    return d


def cleanup_expired_tool_outputs(max_age_seconds: int = RETENTION_SECONDS) -> int:
    """清理超过保留期限的落盘工具输出文件。"""
    out_dir = get_tool_output_dir()
    now = time.time()
    removed = 0
    for item in out_dir.glob("tool_*.txt"):
        try:
            if now - item.stat().st_mtime > max_age_seconds:
                item.unlink(missing_ok=True)
                removed += 1
        except OSError:
            continue
    if removed:
        logger.info("Cleaned up %d expired tool-output files", removed)
    return removed


def truncate_and_spill(
    text: str,
    tool_name: str = "tool",
    max_lines: int = MAX_OUTPUT_LINES,
    max_bytes: int = MAX_OUTPUT_BYTES,
) -> TruncationOutcome:
    """
    大输出统一策略：超过 2,000 行或 50 KiB 时，
    保留首尾预览并将完整输出落盘至 tool-output/，引导模型用 read(offset, limit) 或 grep 按需翻阅。
    """
    raw_bytes = text.encode("utf-8", errors="replace")
    total_bytes = len(raw_bytes)
    lines = text.splitlines()
    total_lines = len(lines)

    if total_lines <= max_lines and total_bytes <= max_bytes:
        return TruncationOutcome(
            text=text,
            truncated=False,
            original_lines=total_lines,
            original_bytes=total_bytes,
        )

    spill_file = get_tool_output_dir() / f"tool_{tool_name}_{uuid.uuid4().hex[:10]}.txt"
    try:
        spill_file.write_text(text, encoding="utf-8", errors="replace")
        spill_path_str = str(spill_file)
    except OSError as exc:
        logger.warning("Failed to spill tool output: %s", exc)
        spill_path_str = None

    if total_bytes > max_bytes:
        head = raw_bytes[:HEAD_BYTES].decode("utf-8", errors="ignore")
        tail = raw_bytes[-TAIL_BYTES:].decode("utf-8", errors="ignore")
    else:
        half = max(1, max_lines // 4)
        head = "\n".join(lines[:half])
        tail = "\n".join(lines[-half:])

    notice = (
        f"\n\n... [输出已截断：原始共 {total_lines} 行 / {total_bytes:,} 字节，已保留首尾预览] ...\n"
    )
    if spill_path_str:
        notice += (
            f"完整输出已落盘至：{spill_path_str}\n"
            f"请使用 `read(path=..., offset=..., limit=...)` 或 `grep` 按需翻阅，切勿重复执行相同命令。\n\n"
        )

    return TruncationOutcome(
        text=f"{head}{notice}{tail}",
        truncated=True,
        spill_path=spill_path_str,
        original_lines=total_lines,
        original_bytes=total_bytes,
    )
