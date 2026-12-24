from __future__ import annotations

import asyncio
import time
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from src.core.auth import get_current_user, require_admin
from src.apps.ai_gateway.gateway import DEFAULT_OPENAI_COMPAT_URLS
from src.apps.ai_gateway.pricing import lookup_model_pricing
from src.storage.database import get_db, mask_api_key, utc_now

router = APIRouter(prefix="/api/gateway", tags=["ai-gateway"])


class ProviderCreate(BaseModel):
    name: str
    type: str  # openai / openai_compatible / gemini / anthropic
    base_url: str | None = None
    api_key: str | None = None
    enabled: bool = True


class ProviderUpdate(BaseModel):
    name: str | None = None
    type: str | None = None
    base_url: str | None = None
    enabled: bool | None = None


class ProviderKeyCreate(BaseModel):
    api_key: str
    weight: int = Field(default=1, ge=1, le=100)
    max_concurrency: int = Field(default=5, ge=1, le=100)


class ModelCreate(BaseModel):
    provider_id: str
    alias: str | None = None
    model_id: str
    display_name: str
    capability: str = "llm"  # 兼容逗号分隔多选，如 "llm,vision"
    capabilities: list[str] | None = None
    fallback_model_id: str | None = None
    supports_thinking: bool = False
    temperature: float = 0.7
    max_tokens: int | None = None
    input_price_per_m: float | None = None
    output_price_per_m: float | None = None
    system_prompt: str | None = None
    dedicated_api_key: str | None = None
    is_default: bool = False
    enabled: bool = True


class ModelUpdate(BaseModel):
    alias: str | None = None
    model_id: str | None = None
    display_name: str | None = None
    capability: str | None = None
    capabilities: list[str] | None = None
    input_price_per_m: float | None = None
    output_price_per_m: float | None = None
    system_prompt: str | None = None
    dedicated_api_key: str | None = None
    enabled: bool | None = None


def _parse_capabilities(raw: str | None) -> list[str]:
    if not raw:
        return ["llm"]
    items = [c.strip() for c in raw.split(",") if c.strip()]
    return items or ["llm"]


MAX_REQUEST_LOGS = 2000


@router.get("/overview")
async def get_overview(
    range_type: str = Query(default="day", alias="range"),
    log_page: int = Query(default=1, ge=1),
    log_page_size: int = Query(default=20, ge=1, le=100),
    _admin: dict[str, Any] = Depends(require_admin),
) -> dict[str, Any]:
    now = datetime.now(timezone.utc)
    today_prefix = now.strftime("%Y-%m-%d")
    days = 15 if range_type == "day" else (28 if range_type == "week" else 90)
    since = (now - timedelta(days=days)).isoformat()

    db = await get_db()
    try:
        async with db.execute(
            """
            SELECT
                COUNT(*) AS calls,
                COALESCE(SUM(cost), 0) AS cost,
                COALESCE(SUM(input_tokens), 0) AS in_tok,
                COALESCE(SUM(output_tokens), 0) AS out_tok
            FROM request_logs
            WHERE created_at LIKE ?
            """,
            (f"{today_prefix}%",),
        ) as cur:
            today_row = await cur.fetchone()

        async with db.execute(
            """
            SELECT
                COALESCE(AVG(NULLIF(tokens_per_sec, 0)), 0) AS avg_tps,
                COALESCE(AVG(NULLIF(ttft_ms, 0)), 0) AS avg_ttft
            FROM request_logs
            WHERE created_at >= ?
            """,
            (since,),
        ) as cur:
            perf_row = await cur.fetchone()

        async with db.execute(
            """
            SELECT
                substr(created_at, 6, 5) AS label,
                COUNT(*) AS calls,
                COALESCE(SUM(input_tokens + output_tokens), 0) AS tokens
            FROM request_logs
            WHERE created_at >= ?
            GROUP BY substr(created_at, 1, 10)
            ORDER BY substr(created_at, 1, 10) ASC
            """,
            (since,),
        ) as cur:
            trend = [dict(r) for r in await cur.fetchall()]

        async with db.execute(
            """
            SELECT
                COALESCE(username, 'unknown') AS username,
                COUNT(*) AS calls,
                COALESCE(SUM(input_tokens + output_tokens), 0) AS tokens,
                COALESCE(SUM(cost), 0) AS cost
            FROM request_logs
            GROUP BY username
            ORDER BY cost DESC, calls DESC
            LIMIT 5
            """
        ) as cur:
            top_users = [dict(r) for r in await cur.fetchall()]

        total_cost_all = sum(u["cost"] for u in top_users) or 1.0
        for u in top_users:
            u["ratio"] = round((u["cost"] / total_cost_all) * 100, 1) if total_cost_all > 0 else 0.0

        async with db.execute("SELECT COUNT(*) AS cnt FROM request_logs") as cur:
            cnt_row = await cur.fetchone()
            logs_total = int(cnt_row["cnt"]) if cnt_row else 0

        offset = (log_page - 1) * log_page_size
        async with db.execute(
            """
            SELECT
                id, created_at, username, exposed_alias, real_model,
                input_tokens, output_tokens, ttft_ms, latency_ms,
                tokens_per_sec, cost, status_code
            FROM request_logs
            ORDER BY created_at DESC
            LIMIT ? OFFSET ?
            """,
            (log_page_size, offset),
        ) as cur:
            logs = [dict(r) for r in await cur.fetchall()]
    finally:
        await db.close()

    return {
        "today_calls": today_row["calls"] if today_row else 0,
        "today_cost": round(float(today_row["cost"]), 4) if today_row else 0.0,
        "today_input_tokens": today_row["in_tok"] if today_row else 0,
        "today_output_tokens": today_row["out_tok"] if today_row else 0,
        "avg_tokens_per_sec": round(float(perf_row["avg_tps"]), 1) if perf_row else 0.0,
        "avg_ttft_ms": int(perf_row["avg_ttft"]) if perf_row else 0,
        "trend": trend,
        "top_users": top_users,
        "logs": logs,
        "logs_total": logs_total,
        "log_page": log_page,
        "log_page_size": log_page_size,
        "max_logs": MAX_REQUEST_LOGS,
    }


@router.get("/logs/{log_id}")
async def get_log_detail(
    log_id: str,
    _admin: dict[str, Any] = Depends(require_admin),
) -> dict[str, Any]:
    db = await get_db()
    try:
        async with db.execute("SELECT * FROM request_logs WHERE id = ?", (log_id,)) as cur:
            row = await cur.fetchone()
    finally:
        await db.close()
    if not row:
        raise HTTPException(status_code=404, detail="请求记录不存在")
    return dict(row)


@router.get("/providers")
async def list_providers(_admin: dict[str, Any] = Depends(require_admin)) -> list[dict[str, Any]]:
    db = await get_db()
    try:
        async with db.execute("SELECT * FROM providers ORDER BY created_at DESC") as cur:
            providers = [dict(r) for r in await cur.fetchall()]
        for p in providers:
            p["enabled"] = bool(p["enabled"])
            async with db.execute(
                "SELECT * FROM provider_keys WHERE provider_id = ? ORDER BY created_at ASC",
                (p["id"],),
            ) as kcur:
                keys = [dict(k) for k in await kcur.fetchall()]
            p["keys"] = [
                {
                    "id": k["id"],
                    "api_key_masked": mask_api_key(k["api_key"]),
                    "weight": k["weight"],
                    "max_concurrency": k["max_concurrency"],
                    "status": k["status"],
                }
                for k in keys
            ]
    finally:
        await db.close()
    return providers


MAX_PROVIDERS = 50
MAX_MODELS = 500
MAX_KEYS_PER_PROVIDER = 30


@router.post("/providers", status_code=201)
async def create_provider(
    body: ProviderCreate,
    _admin: dict[str, Any] = Depends(require_admin),
) -> dict[str, Any]:
    pid = str(uuid.uuid4())
    now = utc_now()
    db = await get_db()
    try:
        async with db.execute("SELECT COUNT(*) AS cnt FROM providers") as cur:
            cnt = int((await cur.fetchone())["cnt"])
        if cnt >= MAX_PROVIDERS:
            raise HTTPException(
                status_code=400,
                detail=f"已达到最大模型厂商数上限（{MAX_PROVIDERS}）",
            )
        await db.execute(
            """
            INSERT INTO providers (id, name, type, base_url, enabled, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (pid, body.name, body.type, body.base_url, 1 if body.enabled else 0, now, now),
        )
        initial_key = body.api_key or ("ollama" if body.type == "ollama" else None)
        if initial_key:
            await db.execute(
                """
                INSERT INTO provider_keys (id, provider_id, api_key, weight, max_concurrency, status, created_at)
                VALUES (?, ?, ?, 1, 5, 'healthy', ?)
                """,
                (str(uuid.uuid4()), pid, initial_key, now),
            )
        await db.commit()
    finally:
        await db.close()
    return {"id": pid, "name": body.name, "type": body.type}


@router.put("/providers/{provider_id}")
async def update_provider(
    provider_id: str,
    body: ProviderUpdate,
    _admin: dict[str, Any] = Depends(require_admin),
) -> dict[str, Any]:
    fields: list[str] = ["updated_at = ?"]
    values: list[Any] = [utc_now()]
    if body.name is not None:
        fields.append("name = ?")
        values.append(body.name)
    if body.type is not None:
        fields.append("type = ?")
        values.append(body.type)
    if body.base_url is not None:
        fields.append("base_url = ?")
        values.append(body.base_url)
    if body.enabled is not None:
        fields.append("enabled = ?")
        values.append(1 if body.enabled else 0)
    values.append(provider_id)
    db = await get_db()
    try:
        await db.execute(f"UPDATE providers SET {', '.join(fields)} WHERE id = ?", values)
        await db.commit()
    finally:
        await db.close()
    return {"updated": True}


@router.delete("/providers/{provider_id}")
async def delete_provider(
    provider_id: str,
    _admin: dict[str, Any] = Depends(require_admin),
) -> dict[str, Any]:
    db = await get_db()
    try:
        await db.execute("DELETE FROM providers WHERE id = ?", (provider_id,))
        await db.commit()
    finally:
        await db.close()
    return {"deleted": True}


@router.post("/providers/{provider_id}/keys", status_code=201)
async def add_provider_key(
    provider_id: str,
    body: ProviderKeyCreate,
    _admin: dict[str, Any] = Depends(require_admin),
) -> dict[str, Any]:
    kid = str(uuid.uuid4())
    db = await get_db()
    try:
        async with db.execute(
            "SELECT COUNT(*) AS cnt FROM provider_keys WHERE provider_id = ?",
            (provider_id,),
        ) as cur:
            cnt = int((await cur.fetchone())["cnt"])
        if cnt >= MAX_KEYS_PER_PROVIDER:
            raise HTTPException(
                status_code=400,
                detail=f"该厂商已达到最大 API Key 数上限（{MAX_KEYS_PER_PROVIDER}）",
            )
        await db.execute(
            """
            INSERT INTO provider_keys (id, provider_id, api_key, weight, max_concurrency, status, created_at)
            VALUES (?, ?, ?, ?, ?, 'healthy', ?)
            """,
            (kid, provider_id, body.api_key, body.weight, body.max_concurrency, utc_now()),
        )
        await db.commit()
    finally:
        await db.close()
    return {"id": kid, "api_key_masked": mask_api_key(body.api_key)}


@router.post("/keys/verify-all")
async def verify_all_provider_keys(
    _admin: dict[str, Any] = Depends(require_admin),
) -> dict[str, Any]:
    """批量查验所有厂商 API Key 是否有效或已过期，并更新数据库状态。"""
    import httpx
    from src.apps.ai_gateway.gateway import DEFAULT_OPENAI_COMPAT_URLS

    db = await get_db()
    try:
        async with db.execute(
            """
            SELECT k.id, k.provider_id, k.api_key, p.name AS provider_name, p.type AS p_type, p.base_url
            FROM provider_keys k
            JOIN providers p ON p.id = k.provider_id
            """
        ) as cur:
            rows = [dict(r) for r in await cur.fetchall()]

        healthy = 0
        invalid = 0
        cooldown = 0
        details: list[dict[str, Any]] = []

        async with httpx.AsyncClient(timeout=12.0) as client:
            for r in rows:
                ptype = r["p_type"]
                key = str(r["api_key"] or "").strip()
                new_status = "healthy"
                reason = "有效"
                try:
                    if ptype == "gemini":
                        root = (r["base_url"] or "https://generativelanguage.googleapis.com/v1beta").rstrip("/")
                        resp = await client.get(f"{root}/models?key={key}")
                    else:
                        base_url = r["base_url"] or DEFAULT_OPENAI_COMPAT_URLS.get(ptype, "")
                        if not base_url:
                            new_status = "healthy"
                            reason = "跳过（无探测地址）"
                            resp = None
                        else:
                            resp = await client.get(
                                f"{str(base_url).rstrip('/')}/models",
                                headers={"Authorization": f"Bearer {key}"},
                            )
                    if resp is not None:
                        if resp.status_code in (401, 403):
                            new_status = "invalid"
                            reason = f"已过期或无效 (HTTP {resp.status_code})"
                        elif resp.status_code == 429:
                            new_status = "cooldown"
                            reason = "限流冷却 (HTTP 429)"
                        elif resp.status_code < 500:
                            new_status = "healthy"
                            reason = "有效"
                        else:
                            reason = f"上游异常 (HTTP {resp.status_code})"
                except Exception as exc:
                    reason = f"网络超时/异常：{exc}"

                await db.execute("UPDATE provider_keys SET status = ? WHERE id = ?", (new_status, r["id"]))
                if new_status == "invalid":
                    invalid += 1
                elif new_status == "cooldown":
                    cooldown += 1
                else:
                    healthy += 1
                details.append(
                    {
                        "id": r["id"],
                        "provider_name": r["provider_name"],
                        "api_key_masked": mask_api_key(key),
                        "status": new_status,
                        "reason": reason,
                    }
                )
        await db.commit()
    finally:
        await db.close()

    return {
        "total": len(rows),
        "healthy": healthy,
        "invalid": invalid,
        "cooldown": cooldown,
        "details": details,
    }


@router.delete("/keys/expired")
async def delete_expired_provider_keys(
    _admin: dict[str, Any] = Depends(require_admin),
) -> dict[str, Any]:
    """批量删除所有状态为 invalid（已过期/失效）的厂商 API Key。"""
    db = await get_db()
    try:
        cur = await db.execute("DELETE FROM provider_keys WHERE status = 'invalid'")
        deleted = cur.rowcount or 0
        await db.commit()
    finally:
        await db.close()
    return {"ok": True, "deleted": deleted}


@router.post("/providers/{provider_id}/test")
async def test_provider(
    provider_id: str,
    _admin: dict[str, Any] = Depends(require_admin),
) -> dict[str, Any]:
    db = await get_db()
    try:
        async with db.execute("SELECT * FROM providers WHERE id = ?", (provider_id,)) as cur:
            provider = await cur.fetchone()
        async with db.execute(
            "SELECT * FROM provider_keys WHERE provider_id = ? AND status != 'disabled' LIMIT 1",
            (provider_id,),
        ) as kcur:
            key = await kcur.fetchone()
    finally:
        await db.close()

    if not provider or not key:
        raise HTTPException(status_code=404, detail="Provider 或可用 API Key 不存在")

    start = time.perf_counter()
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            if provider["type"] in DEFAULT_OPENAI_COMPAT_URLS:
                base = (provider["base_url"] or DEFAULT_OPENAI_COMPAT_URLS[provider["type"]]).rstrip("/")
                resp = await client.get(
                    f"{base}/models",
                    headers={"Authorization": f"Bearer {key['api_key']}"},
                )
            elif provider["type"] == "anthropic":
                base = (provider["base_url"] or "https://api.anthropic.com/v1").rstrip("/")
                resp = await client.get(
                    f"{base}/models",
                    headers={
                        "x-api-key": key["api_key"],
                        "anthropic-version": "2023-06-01",
                    },
                )
            elif provider["type"] == "gemini":
                base = (provider["base_url"] or "https://generativelanguage.googleapis.com/v1beta").rstrip("/")
                resp = await client.get(f"{base}/models?key={key['api_key']}")
            else:
                return {"ok": False, "message": f"暂不支持测试 {provider['type']}"}
    except Exception as exc:
        return {"ok": False, "message": f"连接失败: {exc}"}

    latency_ms = int((time.perf_counter() - start) * 1000)
    if resp.status_code == 200:
        return {"ok": True, "latency_ms": latency_ms, "message": "连接成功"}
    return {"ok": False, "latency_ms": latency_ms, "message": f"HTTP {resp.status_code}"}


@router.get("/models")
async def list_models(user: dict[str, Any] = Depends(get_current_user)) -> list[dict[str, Any]]:
    allowed = set(user["allowed_capabilities"])
    cutoff = (datetime.now(timezone.utc) - timedelta(minutes=15)).isoformat()
    db = await get_db()
    try:
        async with db.execute(
            """
            SELECT m.*, p.name AS provider_name, p.type AS provider_type, p.base_url AS provider_base_url
            FROM models m
            JOIN providers p ON m.provider_id = p.id
            ORDER BY m.is_default DESC, m.display_name ASC
            """
        ) as cur:
            rows = [dict(r) for r in await cur.fetchall()]

        async with db.execute(
            "SELECT provider_id, status FROM provider_keys WHERE status != 'disabled'"
        ) as cur:
            healthy_key_counts: dict[str, int] = {}
            invalid_key_counts: dict[str, int] = {}
            for row in await cur.fetchall():
                pid = row["provider_id"]
                if row["status"] == "invalid":
                    invalid_key_counts[pid] = invalid_key_counts.get(pid, 0) + 1
                else:
                    healthy_key_counts[pid] = healthy_key_counts.get(pid, 0) + 1

        async with db.execute(
            """
            SELECT exposed_alias, real_model, status_code, created_at
            FROM request_logs
            WHERE created_at >= ?
            ORDER BY created_at DESC
            """,
            (cutoff,),
        ) as cur:
            latest_logs: dict[str, dict[str, Any]] = {}
            for log_row in await cur.fetchall():
                d = dict(log_row)
                for key_name in (d.get("exposed_alias"), d.get("real_model")):
                    if key_name and key_name not in latest_logs:
                        latest_logs[key_name] = d
    finally:
        await db.close()

    result = []
    for r in rows:
        caps = _parse_capabilities(r["capability"])
        if user["role"] != "admin":
            if not r["enabled"] or not (set(caps) & allowed):
                continue
        r["alias"] = r["alias"] or r["model_id"]
        r["capabilities"] = caps
        r["supports_thinking"] = bool(r["supports_thinking"])
        r["is_default"] = bool(r["is_default"])
        r["enabled"] = bool(r["enabled"])

        # Compute recent health status for chat model picker
        health_status = "ok"
        health_reason = ""
        if not r["enabled"]:
            health_status = "unavailable"
            health_reason = "Model disabled"
        elif r["provider_type"] != "ollama" and healthy_key_counts.get(r["provider_id"], 0) == 0:
            if invalid_key_counts.get(r["provider_id"], 0) > 0:
                health_status = "error"
                health_reason = "API Key 已过期或无效 (401)"
            else:
                health_status = "unavailable"
                health_reason = "No enabled API key"
        else:
            log_info = latest_logs.get(r["model_id"]) or latest_logs.get(r["alias"])
            if log_info:
                sc = int(log_info.get("status_code") or 200)
                if sc in (401, 403):
                    health_status = "error"
                    health_reason = f"API Key 已过期或无效 ({sc})"
                elif sc == 429:
                    health_status = "rate_limited"
                    health_reason = "Rate limited (429)"
                elif sc >= 400:
                    health_status = "error"
                    health_reason = f"HTTP {sc}"

        r["health_status"] = health_status
        r["health_reason"] = health_reason
        result.append(r)
    return result


@router.post("/models/probe")
async def probe_models(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    """Minimal real inference probe (max_tokens=1) per enabled model to verify live availability & 429 status."""
    allowed = set(user["allowed_capabilities"])
    db = await get_db()
    try:
        async with db.execute(
            """
            SELECT m.*, p.name AS provider_name, p.type AS provider_type, p.base_url AS provider_base_url
            FROM models m
            JOIN providers p ON m.provider_id = p.id
            """
        ) as cur:
            model_rows = [dict(r) for r in await cur.fetchall()]

        async with db.execute(
            "SELECT provider_id, api_key FROM provider_keys WHERE status != 'disabled' ORDER BY weight DESC"
        ) as cur:
            provider_keys: dict[str, str] = {}
            for row in await cur.fetchall():
                if row["provider_id"] not in provider_keys:
                    provider_keys[row["provider_id"]] = row["api_key"]
    finally:
        await db.close()

    visible_models = []
    for r in model_rows:
        caps = _parse_capabilities(r["capability"])
        if user["role"] != "admin":
            if not r["enabled"] or not (set(caps) & allowed):
                continue
        visible_models.append(r)

    default_urls = {
        "openai": "https://api.openai.com/v1",
        "openai_compatible": "https://api.openai.com/v1",
        "deepseek": "https://api.deepseek.com/v1",
        "openrouter": "https://openrouter.ai/api/v1",
        "nvidia": "https://integrate.api.nvidia.com/v1",
        "grok": "https://api.x.ai/v1",
        "ollama": "http://127.0.0.1:11434/v1",
    }

    async def _probe_model(r: dict[str, Any]) -> tuple[str, dict[str, Any]]:
        mid = r["alias"] or r["model_id"]
        if not r["enabled"]:
            return mid, {"health_status": "unavailable", "health_reason": "Model disabled", "latency_ms": 0}
        ptype = r["provider_type"]
        api_key = provider_keys.get(r["provider_id"], "")
        if ptype != "ollama" and not api_key:
            return mid, {"health_status": "unavailable", "health_reason": "No enabled API key", "latency_ms": 0}

        start = time.perf_counter()
        try:
            async with httpx.AsyncClient(timeout=8.0) as client:
                if ptype in DEFAULT_OPENAI_COMPAT_URLS:
                    base = (r["provider_base_url"] or DEFAULT_OPENAI_COMPAT_URLS[ptype]).rstrip("/")
                    headers = {"Content-Type": "application/json"}
                    if api_key:
                        headers["Authorization"] = f"Bearer {api_key}"
                    resp = await client.post(
                        f"{base}/chat/completions",
                        headers=headers,
                        json={
                            "model": r["model_id"],
                            "messages": [{"role": "user", "content": "hi"}],
                            "max_tokens": 1,
                            "stream": False,
                        },
                    )
                elif ptype == "anthropic":
                    base = (r["provider_base_url"] or "https://api.anthropic.com/v1").rstrip("/")
                    resp = await client.post(
                        f"{base}/messages",
                        headers={
                            "x-api-key": api_key,
                            "anthropic-version": "2023-06-01",
                            "Content-Type": "application/json",
                        },
                        json={
                            "model": r["model_id"],
                            "messages": [{"role": "user", "content": "hi"}],
                            "max_tokens": 1,
                        },
                    )
                elif ptype == "gemini":
                    base = (r["provider_base_url"] or "https://generativelanguage.googleapis.com/v1beta").rstrip("/")
                    resp = await client.post(
                        f"{base}/models/{r['model_id']}:generateContent?key={api_key}",
                        json={
                            "contents": [{"parts": [{"text": "hi"}]}],
                            "generationConfig": {"maxOutputTokens": 1},
                        },
                    )
                else:
                    return mid, {"health_status": "ok", "health_reason": "", "latency_ms": 0}
        except Exception as exc:
            return mid, {"health_status": "error", "health_reason": str(exc)[:120], "latency_ms": 0}

        latency_ms = int((time.perf_counter() - start) * 1000)
        if resp.status_code == 200:
            return mid, {"health_status": "ok", "health_reason": "", "latency_ms": latency_ms}
        if resp.status_code == 429:
            return mid, {"health_status": "rate_limited", "health_reason": "Rate limited (429)", "latency_ms": latency_ms}
        return mid, {"health_status": "error", "health_reason": f"HTTP {resp.status_code}", "latency_ms": latency_ms}

    probe_pairs = await asyncio.gather(*(_probe_model(r) for r in visible_models))
    return {"results": dict(probe_pairs)}


@router.post("/models/auth-check")
async def auth_check_models(_user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    """Zero-token lightweight auth pre-check via GET /models to detect expired/invalid API keys."""
    db = await get_db()
    try:
        async with db.execute(
            """
            SELECT k.id AS key_id, k.api_key, k.status AS key_status,
                   p.type AS provider_type, p.base_url AS provider_base_url
            FROM provider_keys k
            JOIN providers p ON k.provider_id = p.id
            WHERE k.status != 'disabled' AND p.enabled = 1
            """
        ) as cur:
            key_rows = [dict(r) for r in await cur.fetchall()]
    finally:
        await db.close()

    async def _check_key(row: dict[str, Any]) -> tuple[str, str, str]:
        ptype = row["provider_type"]
        if ptype == "ollama" or ptype not in DEFAULT_OPENAI_COMPAT_URLS:
            return (row["key_id"], row["key_status"], row["key_status"])
        base = (row["provider_base_url"] or DEFAULT_OPENAI_COMPAT_URLS[ptype]).rstrip("/")
        try:
            async with httpx.AsyncClient(timeout=6.0) as client:
                resp = await client.get(
                    f"{base}/models",
                    headers={"Authorization": f"Bearer {row['api_key']}"},
                )
            if resp.status_code in (401, 403):
                return (row["key_id"], row["key_status"], "invalid")
            if resp.status_code == 200:
                return (row["key_id"], row["key_status"], "healthy")
        except Exception:
            pass
        return (row["key_id"], row["key_status"], row["key_status"])

    checks = await asyncio.gather(*(_check_key(r) for r in key_rows))
    changed = False
    invalid_count = 0
    db = await get_db()
    try:
        for kid, old_st, new_st in checks:
            if new_st == "invalid":
                invalid_count += 1
            if new_st != old_st:
                changed = True
                await db.execute(
                    "UPDATE provider_keys SET status = ?, cooldown_until = NULL WHERE id = ?",
                    (new_st, kid),
                )
        if changed:
            await db.commit()
    finally:
        await db.close()
    return {"checked": len(checks), "invalid_count": invalid_count, "changed": changed}


@router.post("/models", status_code=201)
async def create_model(
    body: ModelCreate,
    _admin: dict[str, Any] = Depends(require_admin),
) -> dict[str, Any]:
    mid = str(uuid.uuid4())
    alias = (body.alias or body.model_id).strip()
    cap_str = ",".join(body.capabilities) if body.capabilities else body.capability
    db = await get_db()
    try:
        async with db.execute("SELECT COUNT(*) AS cnt FROM models") as cur:
            cnt = int((await cur.fetchone())["cnt"])
        if cnt >= MAX_MODELS:
            raise HTTPException(
                status_code=400,
                detail=f"已达到最大模型配置数上限（{MAX_MODELS}）",
            )
        in_price = body.input_price_per_m
        out_price = body.output_price_per_m
        if in_price is None or out_price is None:
            async with db.execute("SELECT type FROM providers WHERE id = ?", (body.provider_id,)) as pcur:
                prow = await pcur.fetchone()
            ptype = prow["type"] if prow else "openai_compatible"
            auto_in, auto_out = await lookup_model_pricing(ptype, body.model_id)
            if in_price is None:
                in_price = auto_in
            if out_price is None:
                out_price = auto_out

        if body.is_default:
            await db.execute("UPDATE models SET is_default = 0")
        await db.execute(
            """
            INSERT INTO models (
                id, provider_id, alias, model_id, display_name, capability,
                fallback_model_id, supports_thinking, temperature, max_tokens,
                input_price_per_m, output_price_per_m, system_prompt, dedicated_api_key, is_default, enabled
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                mid,
                body.provider_id,
                alias,
                body.model_id,
                body.display_name,
                cap_str,
                body.fallback_model_id,
                1 if body.supports_thinking else 0,
                body.temperature,
                body.max_tokens,
                in_price,
                out_price,
                body.system_prompt,
                body.dedicated_api_key.strip() if body.dedicated_api_key else None,
                1 if body.is_default else 0,
                1 if body.enabled else 0,
            ),
        )
        await db.commit()
    finally:
        await db.close()
    return {
        "id": mid,
        "alias": alias,
        "model_id": body.model_id,
        "display_name": body.display_name,
        "input_price_per_m": in_price,
        "output_price_per_m": out_price,
    }


@router.put("/models/{model_pk}")
async def update_model(
    model_pk: str,
    body: ModelUpdate,
    _admin: dict[str, Any] = Depends(require_admin),
) -> dict[str, Any]:
    fields: list[str] = []
    values: list[Any] = []
    if body.capabilities is not None:
        fields.append("capability = ?")
        values.append(",".join(body.capabilities) or "llm")
    elif body.capability is not None:
        fields.append("capability = ?")
        values.append(body.capability)
    for attr in ("alias", "model_id", "display_name", "input_price_per_m", "output_price_per_m", "system_prompt"):
        val = getattr(body, attr)
        if val is not None:
            fields.append(f"{attr} = ?")
            values.append(val)
    if body.enabled is not None:
        fields.append("enabled = ?")
        values.append(1 if body.enabled else 0)
    if not fields:
        return {"updated": False}
    values.append(model_pk)
    db = await get_db()
    try:
        await db.execute(f"UPDATE models SET {', '.join(fields)} WHERE id = ?", values)
        await db.commit()
    finally:
        await db.close()
    return {"updated": True}


@router.delete("/models/{model_pk}")
async def delete_model(
    model_pk: str,
    _admin: dict[str, Any] = Depends(require_admin),
) -> dict[str, Any]:
    db = await get_db()
    try:
        await db.execute("DELETE FROM models WHERE id = ?", (model_pk,))
        await db.commit()
    finally:
        await db.close()
    return {"deleted": True}
