from __future__ import annotations

import os
import re
import subprocess
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel

from src.core.auth import get_current_user, require_admin
from src.tools.loader import get_user_tools_dir, load_all_tools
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


class CreateLocalToolRequest(BaseModel):
    name: str
    description: str
    risk_level: str = "safe"  # safe | confirm | dangerous
    deferred: bool = True
    code: str = ""


_VALID_TOOL_NAME = re.compile(r"^[a-z][a-z0-9_]{1,40}$")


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
                "deferred": tool.deferred,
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


@router.post("/open-folder")
async def open_tools_folder(_admin: dict[str, Any] = Depends(require_admin)) -> dict[str, Any]:
    folder = get_user_tools_dir()
    try:
        if os.name == "nt":
            os.startfile(str(folder))  # type: ignore[attr-defined]
        elif os.uname().sysname == "Darwin":  # type: ignore[attr-defined]
            subprocess.Popen(["open", str(folder)])
        else:
            subprocess.Popen(["xdg-open", str(folder)])
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"打开工具目录失败：{exc}") from exc
    return {"ok": True, "path": str(folder)}


@router.post("/local")
async def create_local_tool(
    body: CreateLocalToolRequest,
    _admin: dict[str, Any] = Depends(require_admin),
) -> dict[str, Any]:
    name = body.name.strip().lower()
    if not _VALID_TOOL_NAME.match(name):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="工具名需为小写字母开头的 snake_case（2-41 位，仅含字母/数字/下划线）",
        )
    desc = body.description.strip() or f"自定义本地工具：{name}"
    risk_map = {"safe": "RiskLevel.SAFE", "confirm": "RiskLevel.CONFIRM", "dangerous": "RiskLevel.DANGEROUS"}
    risk_enum = risk_map.get(body.risk_level.strip().lower(), "RiskLevel.SAFE")
    class_name = "".join(part.capitalize() for part in name.split("_")) + "Tool"

    custom_code = body.code.strip()
    if custom_code:
        file_content = custom_code + "\n"
    else:
        file_content = (
            "from __future__ import annotations\n\n"
            "from typing import Any\n"
            "from src.tools.base import RiskLevel, Tool, ToolContext, ToolResult\n\n\n"
            f"class {class_name}(Tool):\n"
            f'    name = "{name}"\n'
            f'    description = {desc!r}\n'
            '    parameters = {\n'
            '        "type": "object",\n'
            '        "properties": {\n'
            '            "input": {"type": "string", "description": "输入参数"},\n'
            '        },\n'
            '    }\n'
            f"    risk_level = {risk_enum}\n"
            f"    deferred = {bool(body.deferred)}\n"
            f"    tags = ({name!r},)\n\n"
            "    async def run(self, context: ToolContext | None = None, **kwargs: Any) -> ToolResult:\n"
            '        val = str(kwargs.get("input", ""))\n'
            f'        return ToolResult(True, f"[{name}] 收到输入：{{val}}")\n'
        )

    target = get_user_tools_dir() / f"{name}.py"
    if target.exists():
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"本地工具文件 {target.name} 已存在，请更换名称或打开目录直接编辑。",
        )
    target.write_text(file_content, encoding="utf-8")
    registry = load_all_tools()
    return {"ok": True, "name": name, "path": str(target), "total": len(registry.list_all())}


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
