from __future__ import annotations

import json
import os
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any

import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from src.storage.database import get_app_data_dir, get_db

JWT_ALGORITHM = "HS256"
JWT_EXPIRE_HOURS = 24 * 7
_PLACEHOLDER_SECRETS = {"", "change-me-to-a-random-string", "desktop-agent-local-secret-change-me"}
_jwt_secret_cache: str | None = None


def get_jwt_secret() -> str:
    """优先使用环境变量 JWT_SECRET；未配置（或仍是占位值）时，首次启动自动生成随机密钥并保存到数据目录。"""
    global _jwt_secret_cache
    if _jwt_secret_cache:
        return _jwt_secret_cache
    env_secret = os.getenv("JWT_SECRET", "").strip()
    if env_secret not in _PLACEHOLDER_SECRETS:
        _jwt_secret_cache = env_secret
        return env_secret
    key_file = get_app_data_dir() / "jwt_secret.key"
    if key_file.exists():
        stored = key_file.read_text(encoding="utf-8").strip()
        if stored:
            _jwt_secret_cache = stored
            return stored
    generated = secrets.token_hex(32)
    key_file.write_text(generated, encoding="utf-8")
    _jwt_secret_cache = generated
    return generated

bearer_scheme = HTTPBearer(auto_error=False)


def create_access_token(user_id: str, username: str, role: str) -> str:
    now = datetime.now(timezone.utc)
    payload = {
        "sub": user_id,
        "username": username,
        "role": role,
        "iat": now,
        "exp": now + timedelta(hours=JWT_EXPIRE_HOURS),
    }
    return jwt.encode(payload, get_jwt_secret(), algorithm=JWT_ALGORITHM)


def decode_access_token(token: str) -> dict[str, Any]:
    try:
        return jwt.decode(token, get_jwt_secret(), algorithms=[JWT_ALGORITHM])
    except jwt.PyJWTError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="登录凭证无效或已过期",
        ) from exc


async def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
) -> dict[str, Any]:
    if not credentials or not credentials.credentials:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="未提供认证令牌",
        )
    payload = decode_access_token(credentials.credentials)
    user_id = payload.get("sub")
    if not user_id:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="无效令牌")

    db = await get_db()
    try:
        async with db.execute("SELECT * FROM users WHERE id = ?", (user_id,)) as cur:
            row = await cur.fetchone()
    finally:
        await db.close()

    if not row or not row["enabled"]:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="用户不存在或已被禁用",
        )

    return {
        "id": row["id"],
        "username": row["username"],
        "role": row["role"],
        "allowed_capabilities": json.loads(row["allowed_capabilities"]),
        "max_concurrency": row["max_concurrency"],
        "is_vip": bool(row["is_vip"]),
        "enabled": bool(row["enabled"]),
    }


async def require_admin(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    if user["role"] != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="仅管理员可执行此操作",
        )
    return user
