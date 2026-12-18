from __future__ import annotations

import json
import uuid
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field

from src.core.auth import create_access_token, get_current_user, require_admin
from src.storage.database import (
    generate_gateway_key,
    get_db,
    hash_password,
    mask_api_key,
    utc_now,
    verify_password,
)

router = APIRouter(tags=["auth & users"])


class LoginRequest(BaseModel):
    username: str
    password: str


class CreateUserRequest(BaseModel):
    username: str = Field(min_length=2, max_length=64)
    password: str = Field(min_length=4, max_length=128)
    role: str = Field(default="standard")  # admin / standard / video / vip
    allowed_capabilities: list[str] = Field(default_factory=lambda: ["llm"])
    allowed_models: list[str] = Field(default_factory=lambda: ["*"])
    rpm_limit: int = Field(default=20, ge=1, le=10000)
    max_concurrency: int = Field(default=2, ge=1, le=200)
    balance: float = Field(default=100.0, ge=0.0)
    is_vip: bool = False


class UpdateUserRequest(BaseModel):
    password: str | None = None
    role: str | None = None
    allowed_capabilities: list[str] | None = None
    allowed_models: list[str] | None = None
    rpm_limit: int | None = Field(default=None, ge=1, le=10000)
    max_concurrency: int | None = Field(default=None, ge=1, le=200)
    balance: float | None = Field(default=None, ge=0.0)
    is_vip: bool | None = None
    enabled: bool | None = None


class CreateUserKeyRequest(BaseModel):
    name: str = Field(default="New Key", max_length=64)


@router.post("/api/auth/login")
async def login(body: LoginRequest) -> dict[str, Any]:
    db = await get_db()
    try:
        async with db.execute("SELECT * FROM users WHERE username = ?", (body.username,)) as cur:
            row = await cur.fetchone()
    finally:
        await db.close()

    if not row or not verify_password(body.password, row["password_hash"]):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="用户名或密码错误")
    if not row["enabled"]:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="账号已被禁用")

    token = create_access_token(row["id"], row["username"], row["role"])
    return {
        "access_token": token,
        "token_type": "bearer",
        "user": {
            "id": row["id"],
            "username": row["username"],
            "role": row["role"],
            "allowed_capabilities": json.loads(row["allowed_capabilities"]),
            "allowed_models": json.loads(row["allowed_models"]),
            "rpm_limit": row["rpm_limit"],
            "max_concurrency": row["max_concurrency"],
            "balance": row["balance"],
            "total_spent": row["total_spent"],
            "is_vip": bool(row["is_vip"]),
        },
    }


@router.get("/api/auth/me")
async def me(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    return user


@router.get("/api/gateway/users")
async def list_users(_admin: dict[str, Any] = Depends(require_admin)) -> list[dict[str, Any]]:
    db = await get_db()
    try:
        async with db.execute("SELECT * FROM users ORDER BY created_at ASC") as cur:
            rows = await cur.fetchall()
        result: list[dict[str, Any]] = []
        for r in rows:
            async with db.execute(
                "SELECT * FROM user_api_keys WHERE user_id = ? ORDER BY created_at ASC",
                (r["id"],),
            ) as kcur:
                keys = [
                    {
                        "id": k["id"],
                        "name": k["name"],
                        "api_key": k["api_key"],
                        "api_key_masked": mask_api_key(k["api_key"]),
                        "enabled": bool(k["enabled"]),
                        "created_at": k["created_at"],
                    }
                    for k in await kcur.fetchall()
                ]
            result.append(
                {
                    "id": r["id"],
                    "username": r["username"],
                    "role": r["role"],
                    "allowed_capabilities": json.loads(r["allowed_capabilities"]),
                    "allowed_models": json.loads(r["allowed_models"]),
                    "rpm_limit": r["rpm_limit"],
                    "max_concurrency": r["max_concurrency"],
                    "balance": r["balance"],
                    "total_spent": r["total_spent"],
                    "is_vip": bool(r["is_vip"]),
                    "enabled": bool(r["enabled"]),
                    "created_at": r["created_at"],
                    "api_keys": keys,
                }
            )
    finally:
        await db.close()
    return result


MAX_USERS = 300


@router.post("/api/gateway/users", status_code=201)
async def create_user(
    body: CreateUserRequest,
    _admin: dict[str, Any] = Depends(require_admin),
) -> dict[str, Any]:
    uid = str(uuid.uuid4())
    now = utc_now()
    default_key = generate_gateway_key()
    db = await get_db()
    try:
        async with db.execute("SELECT COUNT(*) AS cnt FROM users") as cur:
            cnt = int((await cur.fetchone())["cnt"])
        if cnt >= MAX_USERS:
            raise HTTPException(
                status_code=400,
                detail=f"已达到最大用户数上限（{MAX_USERS}）",
            )
        try:
            await db.execute(
                """
                INSERT INTO users (
                    id, username, password_hash, role, allowed_capabilities,
                    allowed_models, rpm_limit, max_concurrency, balance, total_spent,
                    is_vip, enabled, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0.0, ?, 1, ?)
                """,
                (
                    uid,
                    body.username,
                    hash_password(body.password),
                    body.role,
                    json.dumps(body.allowed_capabilities),
                    json.dumps(body.allowed_models),
                    body.rpm_limit,
                    body.max_concurrency,
                    body.balance,
                    1 if body.is_vip else 0,
                    now,
                ),
            )
            await db.execute(
                """
                INSERT INTO user_api_keys (id, user_id, name, api_key, enabled, created_at)
                VALUES (?, ?, 'Default Key', ?, 1, ?)
                """,
                (str(uuid.uuid4()), uid, default_key, now),
            )
            await db.commit()
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"创建用户失败（用户名可能已存在）: {exc}") from exc
    finally:
        await db.close()

    return {"id": uid, "username": body.username, "role": body.role, "api_key": default_key}


@router.put("/api/gateway/users/{user_id}")
async def update_user(
    user_id: str,
    body: UpdateUserRequest,
    _admin: dict[str, Any] = Depends(require_admin),
) -> dict[str, Any]:
    fields: list[str] = []
    values: list[Any] = []
    if body.password is not None and body.password.strip():
        fields.append("password_hash = ?")
        values.append(hash_password(body.password))
    if body.role is not None:
        fields.append("role = ?")
        values.append(body.role)
    if body.allowed_capabilities is not None:
        fields.append("allowed_capabilities = ?")
        values.append(json.dumps(body.allowed_capabilities))
    if body.allowed_models is not None:
        fields.append("allowed_models = ?")
        values.append(json.dumps(body.allowed_models))
    if body.rpm_limit is not None:
        fields.append("rpm_limit = ?")
        values.append(body.rpm_limit)
    if body.max_concurrency is not None:
        fields.append("max_concurrency = ?")
        values.append(body.max_concurrency)
    if body.balance is not None:
        fields.append("balance = ?")
        values.append(body.balance)
    if body.is_vip is not None:
        fields.append("is_vip = ?")
        values.append(1 if body.is_vip else 0)
    if body.enabled is not None:
        fields.append("enabled = ?")
        values.append(1 if body.enabled else 0)

    if not fields:
        return {"updated": False}

    values.append(user_id)
    db = await get_db()
    try:
        await db.execute(f"UPDATE users SET {', '.join(fields)} WHERE id = ?", values)
        await db.commit()
    finally:
        await db.close()
    return {"updated": True}


@router.delete("/api/gateway/users/{user_id}")
async def delete_user(
    user_id: str,
    admin: dict[str, Any] = Depends(require_admin),
) -> dict[str, Any]:
    if user_id == admin["id"]:
        raise HTTPException(status_code=400, detail="不能删除当前登录的管理员账号")
    db = await get_db()
    try:
        await db.execute("DELETE FROM users WHERE id = ?", (user_id,))
        await db.commit()
    finally:
        await db.close()
    return {"deleted": True}


@router.post("/api/gateway/users/{user_id}/keys", status_code=201)
async def create_user_key(
    user_id: str,
    body: CreateUserKeyRequest,
    _admin: dict[str, Any] = Depends(require_admin),
) -> dict[str, Any]:
    kid = str(uuid.uuid4())
    key_val = generate_gateway_key()
    now = utc_now()
    db = await get_db()
    try:
        await db.execute(
            """
            INSERT INTO user_api_keys (id, user_id, name, api_key, enabled, created_at)
            VALUES (?, ?, ?, ?, 1, ?)
            """,
            (kid, user_id, body.name, key_val, now),
        )
        await db.commit()
    finally:
        await db.close()
    return {
        "id": kid,
        "name": body.name,
        "api_key": key_val,
        "api_key_masked": mask_api_key(key_val),
    }


@router.delete("/api/gateway/users/{user_id}/keys/{key_id}")
async def delete_user_key(
    user_id: str,
    key_id: str,
    _admin: dict[str, Any] = Depends(require_admin),
) -> dict[str, Any]:
    db = await get_db()
    try:
        await db.execute(
            "DELETE FROM user_api_keys WHERE id = ? AND user_id = ?",
            (key_id, user_id),
        )
        await db.commit()
    finally:
        await db.close()
    return {"deleted": True}
