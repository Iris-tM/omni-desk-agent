from __future__ import annotations

import asyncio
import os
import time
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from src.tools.base import RiskLevel, Tool, ToolContext, ToolResult
from src.tools.truncation import get_tool_output_dir


@dataclass
class BackgroundJob:
    job_id: str
    conversation_id: str
    command: str
    cwd: str
    output_file: Path
    process: asyncio.subprocess.Process
    started_at: float = field(default_factory=time.time)
    finished_at: float | None = None
    exit_code: int | None = None
    _reader_task: asyncio.Task[None] | None = None

    @property
    def is_running(self) -> bool:
        return self.process.returncode is None


class JobManager:
    def __init__(self) -> None:
        self._jobs: dict[str, BackgroundJob] = {}

    async def start(
        self,
        command: str,
        cwd: Path,
        conversation_id: str,
    ) -> BackgroundJob:
        job_id = f"job_{uuid.uuid4().hex[:8]}"
        output_file = get_tool_output_dir() / f"tool_shell_{job_id}.txt"
        output_file.write_text("", encoding="utf-8")

        if os.name == "nt":
            proc = await asyncio.create_subprocess_exec(
                "powershell.exe",
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                command,
                cwd=str(cwd),
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.STDOUT,
            )
        else:
            proc = await asyncio.create_subprocess_exec(
                "/bin/bash",
                "-lc",
                command,
                cwd=str(cwd),
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.STDOUT,
            )

        job = BackgroundJob(
            job_id=job_id,
            conversation_id=conversation_id,
            command=command,
            cwd=str(cwd),
            output_file=output_file,
            process=proc,
        )
        job._reader_task = asyncio.create_task(self._pump_output(job))
        self._jobs[job_id] = job
        return job

    async def _pump_output(self, job: BackgroundJob) -> None:
        assert job.process.stdout is not None
        try:
            with job.output_file.open("ab") as fp:
                while True:
                    chunk = await job.process.stdout.read(4096)
                    if not chunk:
                        break
                    fp.write(chunk)
                    fp.flush()
        finally:
            await job.process.wait()
            job.exit_code = job.process.returncode
            job.finished_at = time.time()

    def get(self, job_id: str) -> BackgroundJob | None:
        return self._jobs.get(job_id)

    def list_for_conversation(self, conversation_id: str) -> list[BackgroundJob]:
        if not conversation_id:
            return list(self._jobs.values())
        return [j for j in self._jobs.values() if j.conversation_id == conversation_id]

    async def kill(self, job_id: str) -> bool:
        job = self._jobs.get(job_id)
        if not job:
            return False
        if job.is_running:
            try:
                job.process.kill()
                await asyncio.wait_for(job.process.wait(), timeout=5.0)
            except Exception:
                pass
            job.exit_code = job.process.returncode
            job.finished_at = time.time()
        return True


_job_manager = JobManager()


def get_job_manager() -> JobManager:
    return _job_manager


class ShellTool(Tool):
    name = "shell"
    description = (
        "在工作区执行跨平台终端命令（Windows 使用 PowerShell，Unix 使用 Bash）。"
        "前台默认等待 120 秒，超时后自动转入后台运行并返回 job_id 与输出文件路径。"
    )
    parameters = {
        "type": "object",
        "properties": {
            "command": {"type": "string", "description": "要执行的终端命令"},
            "cwd": {"type": "string", "description": "可选工作目录（默认当前工作区）"},
            "timeout_ms": {"type": "integer", "description": "前台等待超时毫秒数（默认 120000，最大 600000）"},
            "background": {"type": "boolean", "description": "是否立即后台运行（默认 false）"},
        },
        "required": ["command"],
    }
    risk_level = RiskLevel.DANGEROUS

    async def run(self, context: ToolContext | None = None, **kwargs: Any) -> ToolResult:
        command = str(kwargs.get("command", "")).strip()
        if not command:
            return ToolResult(False, error="缺少 command 参数")

        raw_cwd = kwargs.get("cwd")
        if raw_cwd:
            cwd = Path(str(raw_cwd))
            if not cwd.is_absolute() and context and context.workspace_root:
                cwd = context.workspace_root / cwd
        elif context and context.workspace_root:
            cwd = context.workspace_root
        else:
            return ToolResult(False, error="当前会话未绑定项目文件夹，请先选择项目目录。")
        cwd = cwd.resolve()

        if not cwd.exists() or not cwd.is_dir():
            return ToolResult(False, error=f"工作目录不存在：{cwd}")

        timeout_s = min(600.0, max(1.0, float(kwargs.get("timeout_ms") or 120000) / 1000.0))
        background = bool(kwargs.get("background", False))
        conv_id = context.conversation_id if context else ""

        mgr = get_job_manager()
        try:
            job = await mgr.start(command=command, cwd=cwd, conversation_id=conv_id)
        except OSError as exc:
            return ToolResult(False, error=f"启动命令失败：{exc}")

        if background:
            return ToolResult(
                True,
                f"命令已在后台启动。\njob_id: {job.job_id}\n输出文件: {job.output_file}\n可使用 `job_output` 查看输出或 `job_kill` 终止。",
                metadata={"job_id": job.job_id, "background": True, "output_file": str(job.output_file)},
            )

        assert job._reader_task is not None
        try:
            await asyncio.wait_for(asyncio.shield(job._reader_task), timeout=timeout_s)
        except asyncio.TimeoutError:
            return ToolResult(
                True,
                (
                    f"命令前台等待超时（{int(timeout_s)}s），已自动转入后台继续运行。\n"
                    f"job_id: {job.job_id}\n输出文件: {job.output_file}\n"
                    f"请使用 `job_output(job_id='{job.job_id}')` 查看进展，或 `job_kill` 终止。"
                ),
                metadata={"job_id": job.job_id, "background": True, "output_file": str(job.output_file)},
            )

        output_text = job.output_file.read_text(encoding="utf-8", errors="replace")
        exit_code = job.exit_code if job.exit_code is not None else -1
        header = f"[exit_code={exit_code}]\n"
        return ToolResult(
            ok=(exit_code == 0),
            output=header + output_text,
            error="" if exit_code == 0 else f"命令退出码非零 ({exit_code})",
            metadata={"exit_code": exit_code, "job_id": job.job_id},
        )


class JobOutputTool(Tool):
    name = "job_output"
    description = "读取后台 Shell 任务的输出内容与运行状态。"
    parameters = {
        "type": "object",
        "properties": {
            "job_id": {"type": "string", "description": "后台任务 ID"},
            "offset": {"type": "integer", "description": "起始行号（1-indexed，默认 1）", "minimum": 1},
            "limit": {"type": "integer", "description": "最多读取行数（默认 200）", "minimum": 1},
        },
        "required": ["job_id"],
    }
    risk_level = RiskLevel.SAFE

    async def run(self, context: ToolContext | None = None, **kwargs: Any) -> ToolResult:
        job_id = str(kwargs.get("job_id", "")).strip()
        job = get_job_manager().get(job_id)
        if not job:
            return ToolResult(False, error=f"未找到后台任务：{job_id}")
        status = "running" if job.is_running else f"exited (code={job.exit_code})"
        text = job.output_file.read_text(encoding="utf-8", errors="replace") if job.output_file.exists() else ""
        lines = text.splitlines()
        offset = max(1, int(kwargs.get("offset") or 1))
        limit = min(2000, max(1, int(kwargs.get("limit") or 200)))
        chunk = "\n".join(lines[offset - 1 : offset - 1 + limit])
        return ToolResult(True, f"[job_id={job_id} | status={status} | total_lines={len(lines)}]\n{chunk}")


class JobListTool(Tool):
    name = "job_list"
    description = "列出当前会话中所有后台 Shell 任务及其运行状态。"
    parameters = {"type": "object", "properties": {}}
    risk_level = RiskLevel.SAFE

    async def run(self, context: ToolContext | None = None, **kwargs: Any) -> ToolResult:
        conv_id = context.conversation_id if context else ""
        jobs = get_job_manager().list_for_conversation(conv_id)
        if not jobs:
            return ToolResult(True, "当前会话没有后台任务。")
        lines = []
        for j in jobs:
            st = "running" if j.is_running else f"exited({j.exit_code})"
            lines.append(f"- {j.job_id} [{st}] `{j.command}`")
        return ToolResult(True, "\n".join(lines))


class JobKillTool(Tool):
    name = "job_kill"
    description = "终止指定的后台 Shell 任务。"
    parameters = {
        "type": "object",
        "properties": {"job_id": {"type": "string", "description": "要终止的后台任务 ID"}},
        "required": ["job_id"],
    }
    risk_level = RiskLevel.SAFE

    async def run(self, context: ToolContext | None = None, **kwargs: Any) -> ToolResult:
        job_id = str(kwargs.get("job_id", "")).strip()
        ok = await get_job_manager().kill(job_id)
        if not ok:
            return ToolResult(False, error=f"未找到后台任务：{job_id}")
        return ToolResult(True, f"已终止后台任务 {job_id}。")
