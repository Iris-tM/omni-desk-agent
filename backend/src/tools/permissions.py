from __future__ import annotations

from src.tools.base import RiskLevel, Tool

# 角色 → 允许使用的最高风险等级
_ROLE_MAX_RISK: dict[str, int] = {
    "standard": 0,  # 仅 safe
    "video": 0,
    "vip": 2,
    "admin": 2,
}
_RISK_ORDER = {RiskLevel.SAFE: 0, RiskLevel.CONFIRM: 1, RiskLevel.DANGEROUS: 2}


def is_tool_allowed(role: str, tool: Tool) -> bool:
    return _RISK_ORDER[tool.risk_level] <= _ROLE_MAX_RISK.get(role, 0)


def needs_approval(tool: Tool) -> bool:
    return tool.risk_level in (RiskLevel.CONFIRM, RiskLevel.DANGEROUS)
