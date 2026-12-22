from __future__ import annotations

import asyncio
import ipaddress
import os
import re
import shlex
import socket
import uuid
from dataclasses import dataclass, field
from enum import Enum
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from src.tools.base import RiskLevel, Tool, ToolContext
from src.tools.sandbox import is_git_metadata_path


class PermissionAction(str, Enum):
    ALLOW = "allow"
    ASK = "ask"
    DENY = "deny"


# 格序优先级：deny > ask > allow
_ACTION_ORDER = {
    PermissionAction.ALLOW: 0,
    PermissionAction.ASK: 1,
    PermissionAction.DENY: 2,
}

# 角色 → 允许使用的最高风险等级
_ROLE_MAX_RISK: dict[str, int] = {
    "standard": 0,  # 仅 safe
    "video": 0,
    "vip": 2,
    "admin": 2,
}
_RISK_ORDER = {RiskLevel.SAFE: 0, RiskLevel.CONFIRM: 1, RiskLevel.DANGEROUS: 2}

# 多词命令：收窄“不再询问”规则时必须保留两级子命令前缀
TWO_WORD_COMMANDS = {
    "git",
    "docker",
    "npm",
    "pnpm",
    "yarn",
    "bun",
    "python",
    "python3",
    "py",
    "pip",
    "pip3",
    "uv",
    "poetry",
    "cargo",
    "go",
    "kubectl",
    "helm",
    "terraform",
    "aws",
    "gcloud",
    "az",
    "gh",
    "systemctl",
    "service",
    "winget",
    "choco",
    "brew",
    "apt",
    "apt-get",
}

# 不可静态分析的危险 Shell 语法（存在时禁止保存“不再询问”）
_OPAQUE_SHELL_PATTERNS = [
    re.compile(r"(^|[\s;|&])eval(\s|$)", re.IGNORECASE),
    re.compile(r"\$\("),
    re.compile(r"`"),
    re.compile(r"[;&|]{1,2}"),
    re.compile(r"[<>]"),
    re.compile(r"[\r\n]"),
]


@dataclass
class PermissionDecision:
    action: PermissionAction
    reason: str = ""
    is_monotonic_deny: bool = False
    suggested_pattern: str | None = None  # 收窄后的前缀或路径（None 表示禁止保存“不再询问”）


def combine_actions(*actions: PermissionAction) -> PermissionAction:
    """三态格序合并：deny > ask > allow。"""
    if not actions:
        return PermissionAction.ASK
    return max(actions, key=lambda a: _ACTION_ORDER[a])


def is_tool_allowed(role: str, tool: Tool) -> bool:
    return _RISK_ORDER[tool.risk_level] <= _ROLE_MAX_RISK.get(role, 0)


def needs_approval(tool: Tool) -> bool:
    return tool.risk_level in (RiskLevel.CONFIRM, RiskLevel.DANGEROUS)


def _get_app_data_dir() -> Path:
    if os.name == "nt":
        base = Path(os.getenv("APPDATA", Path.home() / "AppData" / "Roaming"))
    else:
        base = Path.home() / ".local" / "share"
    return (base / "DesktopAgent").resolve()


def _is_sensitive_path(target: Path) -> str | None:
    """单调守卫：敏感目录硬禁止。"""
    resolved = target.resolve()
    resolved_str = str(resolved).lower()

    app_data = _get_app_data_dir()
    tool_output = (app_data / "tool-output").resolve()
    # 允许模型读取 tool-output 落盘文件，但禁止访问 DesktopAgent 其余目录（数据库/密钥/日志）
    try:
        resolved.relative_to(tool_output)
        return None
    except ValueError:
        pass

    try:
        resolved.relative_to(app_data)
        return "禁止访问应用内部数据目录（含数据库、密钥与日志）"
    except ValueError:
        pass

    ssh_dir = (Path.home() / ".ssh").resolve()
    try:
        resolved.relative_to(ssh_dir)
        return "禁止访问用户 .ssh 密钥目录"
    except ValueError:
        pass

    if os.name == "nt":
        sys_roots = ("c:\\windows\\system32", "c:\\windows\\syswow64")
        if any(resolved_str.startswith(r) for r in sys_roots):
            return "禁止访问 Windows 系统关键目录"
    else:
        if resolved_str in ("/etc/shadow", "/etc/sudoers") or resolved_str.startswith("/etc/sudoers.d"):
            return "禁止访问系统凭据文件"

    return None


_FAKE_IP_NET = ipaddress.ip_network("198.18.0.0/15")


def _is_private_or_local_url(url: str) -> str | None:
    """单调守卫：web_fetch 禁止访问 localhost、回环与内网网段（兼容代理 TUN/Fake-IP 198.18.0.0/15）。"""
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https"):
        return f"仅允许 http/https 协议，拒绝：{parsed.scheme}"
    host = (parsed.hostname or "").strip().lower()
    if not host:
        return "无效的 URL 主机名"
    if host in ("localhost", "localhost.localdomain") or host.endswith(".local"):
        return f"禁止访问本机或局域网地址：{host}"
    try:
        ip = ipaddress.ip_address(host)
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast:
            return f"禁止访问内网或回环 IP：{host}"
    except ValueError:
        # 域名解析检查（防止 DNS 指向回环/内网；放行代理软件 Fake-IP 网段 198.18.0.0/15）
        try:
            infos = socket.getaddrinfo(host, None)
            for info in infos:
                addr = info[4][0]
                ip = ipaddress.ip_address(addr)
                if ip.version == 4 and ip in _FAKE_IP_NET:
                    continue
                if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved:
                    return f"域名 {host} 解析到内网/回环地址 {addr}，已拦截"
        except OSError:
            pass
    return None


def extract_command_prefix(command: str) -> str | None:
    """
    多词命令两级前缀收窄：
    - 若包含 eval / 子命令替换 / 管道 / 重定向 / 换行等不可静态分析语法，返回 None（禁止保存“不再询问”）。
    - 对 git/docker/npm 等多词命令保留两级前缀（如 `git status`），其余保留一级命令名。
    """
    cmd = command.strip()
    if not cmd:
        return None
    for pat in _OPAQUE_SHELL_PATTERNS:
        if pat.search(cmd):
            return None
    try:
        tokens = shlex.split(cmd, posix=(os.name != "nt"))
    except ValueError:
        return None
    if not tokens:
        return None
    first = Path(tokens[0]).stem.lower()
    if first in TWO_WORD_COMMANDS:
        if len(tokens) >= 2 and not tokens[1].startswith("-"):
            return f"{first} {tokens[1].lower()}"
        return None  # 缺少子命令时不予放行整个多词工具
    return first


def _is_inside_workspace(target: Path, workspace_root: Path | None) -> bool:
    if workspace_root is None:
        return False
    try:
        target.resolve().relative_to(workspace_root.resolve())
        return True
    except ValueError:
        return False


def evaluate_permission(
    tool: Tool,
    arguments: dict[str, Any],
    context: ToolContext,
    session_allow_rules: set[tuple[str, str]] | None = None,
) -> PermissionDecision:
    """
    三态格序权限评估：
    单调守卫 (DENY) > 角色限制 (DENY) > 路径/命令边界 (ASK) > 会话级收窄规则 (fallback 仅消解 ASK) > 工具默认风险等级。
    """
    session_rules = session_allow_rules or set()

    # 1. 单调守卫（不可被任何规则覆盖）
    _FILE_READ_TOOLS = ("read", "glob", "grep", "pdf_read")
    _FILE_WRITE_TOOLS = ("write", "edit")
    _HYBRID_FILE_TOOLS = ("excel_tool", "docx_tool", "image_tool", "archive_tool")
    _WRITE_ACTIONS = {"write", "create", "resize", "crop", "convert", "extract", "pack"}
    action_arg = str(arguments.get("action") or "").strip().lower()

    if tool.name in (*_FILE_READ_TOOLS, *_FILE_WRITE_TOOLS, *_HYBRID_FILE_TOOLS):
        for p_key in ("path", "output_path", "dest"):
            raw_path = arguments.get(p_key)
            if not raw_path:
                continue
            target = Path(str(raw_path))
            if not target.is_absolute() and context.workspace_root:
                target = context.workspace_root / target
            sensitive_reason = _is_sensitive_path(target)
            if sensitive_reason:
                return PermissionDecision(PermissionAction.DENY, sensitive_reason, is_monotonic_deny=True)
            is_write_op = tool.name in _FILE_WRITE_TOOLS or (
                tool.name in _HYBRID_FILE_TOOLS and (p_key in ("output_path", "dest") or action_arg in _WRITE_ACTIONS)
            )
            if is_write_op and is_git_metadata_path(target, context.workspace_root):
                return PermissionDecision(
                    PermissionAction.DENY,
                    "单调守卫拦截：禁止通过文件工具修改 .git 元数据目录（防止 Git Hook 提权）",
                    is_monotonic_deny=True,
                )

    if tool.name == "web_fetch":
        url = str(arguments.get("url", ""))
        ssrf_reason = _is_private_or_local_url(url)
        if ssrf_reason:
            return PermissionDecision(PermissionAction.DENY, ssrf_reason, is_monotonic_deny=True)

    # 1.5 未绑定项目文件夹（workspace_root is None）时的边界拦截
    if context.workspace_root is None:
        if tool.name in (*_FILE_READ_TOOLS, *_FILE_WRITE_TOOLS, *_HYBRID_FILE_TOOLS):
            raw_path = str(arguments.get("path") or "").strip()
            if not raw_path or not Path(raw_path).is_absolute():
                return PermissionDecision(
                    PermissionAction.DENY,
                    "当前会话未绑定项目文件夹，请先在输入框上方选择项目目录后再执行本地文件操作。",
                    is_monotonic_deny=True,
                )
        elif tool.name == "shell" and (not action_arg or action_arg == "run"):
            raw_cwd = str(arguments.get("cwd") or "").strip()
            if not raw_cwd or not Path(raw_cwd).is_absolute():
                return PermissionDecision(
                    PermissionAction.DENY,
                    "当前会话未绑定项目文件夹，请先在输入框上方选择项目目录后再执行终端命令。",
                    is_monotonic_deny=True,
                )

    # 2. 角色权限上限
    if not is_tool_allowed(context.role, tool):
        return PermissionDecision(
            PermissionAction.DENY,
            f"当前角色 ({context.role}) 无权调用 {tool.risk_level.value} 级别工具 `{tool.name}`",
            is_monotonic_deny=True,
        )

    # 3. 计算基础动作与收窄模式
    base_action = PermissionAction.ALLOW if tool.risk_level == RiskLevel.SAFE else PermissionAction.ASK
    suggested_pattern: str | None = None
    reason = ""

    if tool.name in _FILE_READ_TOOLS:
        raw_path = arguments.get("path")
        if raw_path:
            target = Path(str(raw_path))
            if not target.is_absolute() and context.workspace_root:
                target = context.workspace_root / target
            app_tool_output = (_get_app_data_dir() / "tool-output").resolve()
            is_spill = False
            try:
                target.resolve().relative_to(app_tool_output)
                is_spill = True
            except ValueError:
                pass
            if not is_spill and (context.workspace_root is None or not _is_inside_workspace(target, context.workspace_root)):
                base_action = combine_actions(base_action, PermissionAction.ASK)
                reason = f"访问工作区外路径：{target}"
                suggested_pattern = str(target.resolve().parent)

    elif tool.name in _HYBRID_FILE_TOOLS:
        raw_path = str(arguments.get("output_path") or arguments.get("dest") or arguments.get("path") or "")
        target = Path(raw_path) if raw_path else None
        if target and not target.is_absolute() and context.workspace_root:
            target = context.workspace_root / target
        if action_arg in _WRITE_ACTIONS:
            base_action = PermissionAction.ASK
            reason = f"{tool.name} ({action_arg})：{target}"
            suggested_pattern = str(target.resolve().parent) if target else None
        else:
            base_action = PermissionAction.ALLOW
            if target and (context.workspace_root is None or not _is_inside_workspace(target, context.workspace_root)):
                base_action = PermissionAction.ASK
                reason = f"读取工作区外文件：{target}"
                suggested_pattern = str(target.resolve().parent)

    elif tool.name == "clipboard":
        if action_arg == "write":
            base_action = PermissionAction.ASK
            reason = "写入系统剪贴板"
            suggested_pattern = "clipboard:write"
        else:
            base_action = PermissionAction.ALLOW

    elif tool.name == "open_path":
        base_action = PermissionAction.ASK
        reason = f"用系统默认程序打开：{arguments.get('target', '')}"
        suggested_pattern = None

    elif tool.name == "email_tool":
        base_action = PermissionAction.ASK
        reason = f"邮件操作 ({action_arg or 'send'})：{arguments.get('to', '')}"
        suggested_pattern = None

    elif tool.name in ("write", "edit"):
        raw_path = str(arguments.get("path", ""))
        target = Path(raw_path)
        if not target.is_absolute() and context.workspace_root:
            target = context.workspace_root / target
        suggested_pattern = str(target.resolve().parent)
        if tool.name == "write":
            reason = f"覆盖已有文件：{target}" if target.exists() else f"创建新文件：{target}"
        else:
            reason = f"编辑文件：{target}"

    elif tool.name == "shell":
        if action_arg in ("status", "list", "kill"):
            base_action = PermissionAction.ALLOW
        else:
            cmd = str(arguments.get("command", ""))
            suggested_pattern = extract_command_prefix(cmd)
            reason = f"执行命令：{cmd}"

    # 4. 会话级“不再询问”规则（fallback：仅消解 ASK，绝不覆盖 DENY）
    if base_action == PermissionAction.ASK and suggested_pattern:
        if (tool.name, suggested_pattern) in session_rules:
            return PermissionDecision(
                PermissionAction.ALLOW,
                reason=f"命中本次会话已批准的收窄规则：{tool.name} ({suggested_pattern})",
                suggested_pattern=suggested_pattern,
            )

    return PermissionDecision(
        action=base_action,
        reason=reason,
        suggested_pattern=suggested_pattern,
    )


@dataclass
class PendingApproval:
    approval_id: str
    conversation_id: str
    tool_name: str
    arguments: dict[str, Any]
    risk_level: str
    reason: str
    suggested_pattern: str | None
    future: asyncio.Future[tuple[bool, bool, str]] = field(default_factory=lambda: asyncio.get_running_loop().create_future())


class ApprovalManager:
    """管理挂起中的工具审批请求与会话级收窄规则。"""

    def __init__(self) -> None:
        self._pending: dict[str, PendingApproval] = {}
        self._session_rules: dict[str, set[tuple[str, str]]] = {}

    def get_session_rules(self, conversation_id: str) -> set[tuple[str, str]]:
        return self._session_rules.setdefault(conversation_id, set())

    def create(
        self,
        conversation_id: str,
        tool_name: str,
        arguments: dict[str, Any],
        risk_level: str,
        reason: str,
        suggested_pattern: str | None,
    ) -> PendingApproval:
        approval_id = f"apr_{uuid.uuid4().hex[:12]}"
        pending = PendingApproval(
            approval_id=approval_id,
            conversation_id=conversation_id,
            tool_name=tool_name,
            arguments=arguments,
            risk_level=risk_level,
            reason=reason,
            suggested_pattern=suggested_pattern,
        )
        self._pending[approval_id] = pending
        return pending

    def resolve(self, approval_id: str, approved: bool, remember: bool = False, feedback: str = "") -> bool:
        pending = self._pending.pop(approval_id, None)
        if pending is None:
            return False
        if approved and remember and pending.suggested_pattern:
            self.get_session_rules(pending.conversation_id).add((pending.tool_name, pending.suggested_pattern))
        if not pending.future.done():
            pending.future.set_result((approved, remember, feedback.strip()))
        return True

    async def wait(self, pending: PendingApproval, timeout: float = 120.0) -> tuple[bool, bool, str]:
        try:
            return await asyncio.wait_for(pending.future, timeout=timeout)
        except asyncio.TimeoutError:
            self._pending.pop(pending.approval_id, None)
            return (False, False, "")


_approval_manager = ApprovalManager()


def get_approval_manager() -> ApprovalManager:
    return _approval_manager
