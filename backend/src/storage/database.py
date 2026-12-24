from __future__ import annotations

import hashlib
import json
import os
import secrets
import uuid
from datetime import datetime, timezone
from pathlib import Path

import aiosqlite


def get_app_data_dir() -> Path:
    custom = os.getenv("APP_DATA_DIR", "").strip()
    if custom:
        base = Path(custom)
    elif os.name == "nt":
        appdata = os.getenv("APPDATA") or str(Path.home() / "AppData" / "Roaming")
        base = Path(appdata) / "DesktopAgent"
    else:
        base = Path.home() / ".local" / "share" / "DesktopAgent"
    base.mkdir(parents=True, exist_ok=True)
    return base


def get_db_path() -> Path:
    return get_app_data_dir() / "desktop_agent.db"


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def hash_password(password: str) -> str:
    salt = secrets.token_hex(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 120_000)
    return f"{salt}${dk.hex()}"


def verify_password(password: str, stored: str) -> bool:
    try:
        salt, expected_hex = stored.split("$", 1)
    except ValueError:
        return False
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 120_000)
    return secrets.compare_digest(dk.hex(), expected_hex)


def mask_api_key(key: str) -> str:
    if not key:
        return ""
    if len(key) <= 10:
        return "****"
    return f"{key[:6]}****{key[-4:]}"


def generate_gateway_key() -> str:
    return f"sk-agent-{secrets.token_hex(16)}"


SCHEMA_SQL = """
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'standard',
    allowed_capabilities TEXT NOT NULL DEFAULT '["llm"]',
    allowed_models TEXT NOT NULL DEFAULT '["*"]',
    rpm_limit INTEGER NOT NULL DEFAULT 20,
    max_concurrency INTEGER NOT NULL DEFAULT 2,
    balance REAL NOT NULL DEFAULT 100.0,
    total_spent REAL NOT NULL DEFAULT 0.0,
    is_vip INTEGER NOT NULL DEFAULT 0,
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS user_api_keys (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    name TEXT NOT NULL DEFAULT '默认密钥',
    api_key TEXT UNIQUE NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS providers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    type TEXT NOT NULL,
    base_url TEXT,
    enabled INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS provider_keys (
    id TEXT PRIMARY KEY,
    provider_id TEXT NOT NULL,
    api_key TEXT NOT NULL,
    weight INTEGER NOT NULL DEFAULT 1,
    max_concurrency INTEGER NOT NULL DEFAULT 5,
    status TEXT NOT NULL DEFAULT 'healthy',
    cooldown_until TEXT,
    created_at TEXT NOT NULL,
    FOREIGN KEY (provider_id) REFERENCES providers(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS models (
    id TEXT PRIMARY KEY,
    provider_id TEXT NOT NULL,
    alias TEXT,
    model_id TEXT NOT NULL,
    display_name TEXT NOT NULL,
    capability TEXT NOT NULL DEFAULT 'llm',
    fallback_model_id TEXT,
    supports_thinking INTEGER NOT NULL DEFAULT 0,
    temperature REAL NOT NULL DEFAULT 0.7,
    max_tokens INTEGER,
    input_price_per_m REAL NOT NULL DEFAULT 0.0,
    output_price_per_m REAL NOT NULL DEFAULT 0.0,
    system_prompt TEXT,
    is_default INTEGER NOT NULL DEFAULT 0,
    enabled INTEGER NOT NULL DEFAULT 1,
    FOREIGN KEY (provider_id) REFERENCES providers(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS request_logs (
    id TEXT PRIMARY KEY,
    user_id TEXT,
    username TEXT,
    user_key_id TEXT,
    exposed_alias TEXT NOT NULL,
    real_model TEXT NOT NULL,
    provider_id TEXT,
    provider_name TEXT,
    status_code INTEGER NOT NULL DEFAULT 200,
    input_tokens INTEGER NOT NULL DEFAULT 0,
    output_tokens INTEGER NOT NULL DEFAULT 0,
    ttft_ms INTEGER NOT NULL DEFAULT 0,
    latency_ms INTEGER NOT NULL DEFAULT 0,
    tokens_per_sec REAL NOT NULL DEFAULT 0.0,
    cost REAL NOT NULL DEFAULT 0.0,
    dispatch_params_json TEXT,
    request_json TEXT,
    response_json TEXT,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS conversations (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    title TEXT NOT NULL,
    model_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    thinking TEXT,
    tool_steps TEXT,
    model_id TEXT,
    input_tokens INTEGER NOT NULL DEFAULT 0,
    output_tokens INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
);
"""


async def _ensure_column(db: aiosqlite.Connection, table: str, column: str, definition: str) -> None:
    async with db.execute(f"PRAGMA table_info({table})") as cur:
        cols = {row["name"] for row in await cur.fetchall()}
    if column not in cols:
        await db.execute(f"ALTER TABLE {table} ADD COLUMN {column} {definition}")


async def get_db() -> aiosqlite.Connection:
    db = await aiosqlite.connect(get_db_path())
    db.row_factory = aiosqlite.Row
    await db.execute("PRAGMA foreign_keys = ON;")
    return db


async def init_db() -> None:
    db = await get_db()
    try:
        await db.executescript(SCHEMA_SQL)

        # 幂等迁移已有本地数据库
        await _ensure_column(db, "users", "allowed_models", "TEXT NOT NULL DEFAULT '[\"*\"]'")
        await _ensure_column(db, "users", "rpm_limit", "INTEGER NOT NULL DEFAULT 20")
        await _ensure_column(db, "users", "balance", "REAL NOT NULL DEFAULT 100.0")
        await _ensure_column(db, "users", "total_spent", "REAL NOT NULL DEFAULT 0.0")

        await _ensure_column(db, "models", "alias", "TEXT")
        await _ensure_column(db, "models", "input_price_per_m", "REAL NOT NULL DEFAULT 0.0")
        await _ensure_column(db, "models", "output_price_per_m", "REAL NOT NULL DEFAULT 0.0")
        await _ensure_column(db, "models", "system_prompt", "TEXT")
        await _ensure_column(db, "models", "dedicated_api_key", "TEXT")
        await _ensure_column(db, "messages", "tool_steps", "TEXT")

        # 首次启动初始化默认管理员 (admin / admin123) 及默认网关 API Key
        async with db.execute("SELECT id FROM users WHERE username = 'admin'") as cur:
            admin_row = await cur.fetchone()
        if not admin_row:
            admin_id = str(uuid.uuid4())
            now = utc_now()
            await db.execute(
                """
                INSERT INTO users (
                    id, username, password_hash, role, allowed_capabilities,
                    allowed_models, rpm_limit, max_concurrency, balance, total_spent,
                    is_vip, enabled, created_at
                ) VALUES (?, ?, ?, 'admin', ?, '["*"]', 1000, 20, 1000.0, 0.0, 1, 1, ?)
                """,
                (
                    admin_id,
                    "admin",
                    hash_password("admin123"),
                    json.dumps(["llm", "embedding", "vision", "video", "image", "audio"]),
                    now,
                ),
            )
            await db.execute(
                """
                INSERT INTO user_api_keys (id, user_id, name, api_key, enabled, created_at)
                VALUES (?, ?, 'Default Key', ?, 1, ?)
                """,
                (str(uuid.uuid4()), admin_id, generate_gateway_key(), now),
            )
        else:
            admin_id = admin_row["id"]
            await db.execute(
                "UPDATE users SET rpm_limit = 1000 WHERE id = ? AND rpm_limit < 1000",
                (admin_id,),
            )
            async with db.execute(
                "SELECT COUNT(*) AS cnt FROM user_api_keys WHERE user_id = ?", (admin_id,)
            ) as kcur:
                krow = await kcur.fetchone()
                if krow and krow["cnt"] == 0:
                    await db.execute(
                        """
                        INSERT INTO user_api_keys (id, user_id, name, api_key, enabled, created_at)
                        VALUES (?, ?, 'Default Key', ?, 1, ?)
                        """,
                        (str(uuid.uuid4()), admin_id, generate_gateway_key(), utc_now()),
                    )
        await db.execute("UPDATE user_api_keys SET name = 'Default Key' WHERE name = '默认密钥'")

        await db.commit()
    finally:
        await db.close()
