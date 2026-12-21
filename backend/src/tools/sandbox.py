from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class SandboxStatus:
    mode: str  # "os-sandbox" | "approval-only"
    network_policy: str  # "restricted" | "unverified"
    reason: str


def detect_sandbox_status() -> SandboxStatus:
    """
    诚实沙盒状态探测（Fail-Closed 原则）：
    当前本地 Sidecar 尚未集成原生 OS 级强沙盒 Runner，
    绝不静默裸跑或伪造强沙盒，显式降级为 approval-only 模式。
    """
    return SandboxStatus(
        mode="approval-only",
        network_policy="unverified",
        reason="当前环境未启用 OS 级强沙盒，已按 Fail-Closed 原则降级为仅审批模式（所有写操作与 Shell 命令必须人工审批）。",
    )


def is_git_metadata_path(target: Path, workspace_root: Path | None = None) -> bool:
    """判断路径是否指向 .git 元数据目录（防止篡改 .git/hooks 提权）。"""
    parts = [p.lower() for p in target.resolve().parts]
    if ".git" in parts:
        return True
    if workspace_root is not None:
        try:
            rel = target.resolve().relative_to(workspace_root.resolve())
            if any(p.lower() == ".git" for p in rel.parts):
                return True
        except ValueError:
            pass
    return False
