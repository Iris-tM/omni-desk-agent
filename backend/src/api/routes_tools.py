from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel

from src.core.auth import get_current_user, require_admin
from src.tools.loader import load_all_tools
from src.tools.permissions import get_approval_manager, is_tool_allowed
from src.tools.registry import get_registry
from src.tools.sandbox import detect_sandbox_status

router = APIRouter(prefix="/api/tools", tags=["tools"])


class ApprovalDecisionRequest(BaseModel):
    approved: bool
    remember: bool = False
    feedback: str = ""


class UpdateToolRequest(BaseModel):
    enabled: bool


@router.get("")
async def list_tools(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    registry = get_registry()
    sandbox = detect_sandbox_status()
    items = []
    for tool in registry.list_all():
        if not is_tool_allowed(user["role"], tool) and user["role"] != "admin":
            continue
        items.append(
            {
                "name": tool.name,
                "description": tool.description,
                "source": tool.source,
                "risk_level": tool.risk_level.value,
                "enabled": registry.get(tool.name) is not None,
            }
        )
    return {
        "sandbox": {
            "mode": sandbox.mode,
            "network_policy": sandbox.network_policy,
            "reason": sandbox.reason,
        },
        "tools": items,
    }


@router.put("/{name}")
async def update_tool(
    name: str,
    body: UpdateToolRequest,
    _admin: dict[str, Any] = Depends(require_admin),
) -> dict[str, Any]:
    registry = get_registry()
    if not any(t.name == name for t in registry.list_all()):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"工具不存在：{name}")
    registry.set_enabled(name, body.enabled)
    return {"ok": True, "name": name, "enabled": body.enabled}


@router.post("/reload")
async def reload_tools(_admin: dict[str, Any] = Depends(require_admin)) -> dict[str, Any]:
    registry = load_all_tools()
    return {"ok": True, "count": len(registry.list_all())}


@router.post("/approvals/{approval_id}")
async def resolve_approval(
    approval_id: str,
    body: ApprovalDecisionRequest,
    _user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    ok = get_approval_manager().resolve(
        approval_id=approval_id,
        approved=body.approved,
        remember=body.remember,
        feedback=body.feedback,
    )
    if not ok:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="审批请求不存在或已超时",
        )
    return {"ok": True, "approval_id": approval_id, "approved": body.approved}
