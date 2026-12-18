from __future__ import annotations

import json
import time
import uuid
from collections import defaultdict, deque
from typing import Any

import httpx
from fastapi import APIRouter, Header, HTTPException, status
from pydantic import BaseModel

from src.core.pii import PIISanitizer
from src.apps.ai_gateway.gateway import _load_healthy_keys, stream_chat_with_failover
from src.storage.database import get_db, utc_now

router = APIRouter(prefix="/v1", tags=["openai-compatible"])

# 内存滑动窗口 RPM 限流器
_rpm_windows: dict[str, deque[float]] = defaultdict(deque)


class OpenAIChatRequest(BaseModel):
    model: str
    messages: list[dict[str, Any]]
    temperature: float | None = None
    max_tokens: int | None = None
    stream: bool = False
    enable_thinking: bool = False


class OpenAIEmbeddingRequest(BaseModel):
    model: str
    input: Any


async def _authenticate_gateway_key(authorization: str | None) -> tuple[dict[str, Any], str]:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="缺少 Bearer API Key")
    raw_key = authorization[7:].strip()

    db = await get_db()
    try:
        async with db.execute(
            """
            SELECT u.*, k.id AS key_id, k.enabled AS key_enabled
            FROM user_api_keys k
            JOIN users u ON k.user_id = u.id
            WHERE k.api_key = ?
            """,
            (raw_key,),
        ) as cur:
            row = await cur.fetchone()
    finally:
        await db.close()

    if not row or not row["enabled"] or not row["key_enabled"]:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="网关 API Key 无效或已禁用")

    user = {
        "id": row["id"],
        "username": row["username"],
        "role": row["role"],
        "allowed_capabilities": json.loads(row["allowed_capabilities"]),
        "allowed_models": json.loads(row["allowed_models"]),
        "rpm_limit": row["rpm_limit"],
        "max_concurrency": row["max_concurrency"],
        "balance": float(row["balance"]),
        "is_vip": bool(row["is_vip"]),
    }

    # RPM 限流检查（管理员不受 RPM 限制）
    if user["role"] != "admin":
        now_ts = time.time()
        win = _rpm_windows[user["id"]]
        while win and now_ts - win[0] > 60.0:
            win.popleft()
        if len(win) >= user["rpm_limit"]:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="触发用户每分钟请求限流 (RPM)",
            )
        win.append(now_ts)

    if user["role"] != "admin" and user["balance"] <= 0:
        raise HTTPException(status_code=status.HTTP_402_PAYMENT_REQUIRED, detail="账户余额不足")

    return user, row["key_id"]


async def _record_log_and_bill(
    *,
    user: dict[str, Any],
    key_id: str,
    model_row: dict[str, Any],
    provider_row: dict[str, Any],
    status_code: int,
    input_tokens: int,
    output_tokens: int,
    ttft_ms: int,
    latency_ms: int,
    request_payload: dict[str, Any],
    response_payload: dict[str, Any],
) -> float:
    in_price = float(model_row.get("input_price_per_m") or 0.0)
    out_price = float(model_row.get("output_price_per_m") or 0.0)
    cost = round((input_tokens / 1_000_000) * in_price + (output_tokens / 1_000_000) * out_price, 6)
    tps = round(output_tokens / max(0.001, latency_ms / 1000.0), 1) if output_tokens > 0 else 0.0

    dispatch_params = {
        "provider_id": provider_row["id"],
        "provider_name": provider_row["name"],
        "base_url": provider_row["base_url"],
        "real_model": model_row["model_id"],
        "exposed_alias": model_row["alias"] or model_row["model_id"],
        "temperature": request_payload.get("temperature", model_row["temperature"]),
        "max_tokens": request_payload.get("max_tokens", model_row["max_tokens"]),
        "enable_thinking": request_payload.get("enable_thinking", False),
        "ttft_ms": ttft_ms,
        "latency_ms": latency_ms,
        "input_price_per_m": in_price,
        "output_price_per_m": out_price,
    }

    db = await get_db()
    try:
        await db.execute(
            """
            INSERT INTO request_logs (
                id, user_id, username, user_key_id, exposed_alias, real_model,
                provider_id, provider_name, status_code, input_tokens, output_tokens,
                ttft_ms, latency_ms, tokens_per_sec, cost,
                dispatch_params_json, request_json, response_json, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                str(uuid.uuid4()),
                user["id"],
                user["username"],
                key_id,
                dispatch_params["exposed_alias"],
                model_row["model_id"],
                provider_row["id"],
                provider_row["name"],
                status_code,
                input_tokens,
                output_tokens,
                ttft_ms,
                latency_ms,
                tps,
                cost,
                json.dumps(dispatch_params, ensure_ascii=False),
                json.dumps(request_payload, ensure_ascii=False),
                json.dumps(response_payload, ensure_ascii=False),
                utc_now(),
            ),
        )
        if cost > 0:
            await db.execute(
                "UPDATE users SET balance = MAX(0, balance - ?), total_spent = total_spent + ? WHERE id = ?",
                (cost, cost, user["id"]),
            )
        # 保留最近 2000 条请求日志，超出部分按时间先进先出自动清理
        await db.execute(
            """
            DELETE FROM request_logs
            WHERE id NOT IN (
                SELECT id FROM request_logs ORDER BY created_at DESC LIMIT 2000
            )
            """
        )
        await db.commit()
    finally:
        await db.close()
    return cost


@router.post("/chat/completions")
async def openai_chat_completions(
    body: OpenAIChatRequest,
    authorization: str | None = Header(default=None),
) -> dict[str, Any]:
    user, key_id = await _authenticate_gateway_key(authorization)

    db = await get_db()
    try:
        async with db.execute(
            """
            SELECT m.*, p.id AS p_id, p.name AS p_name, p.type AS p_type, p.base_url AS p_base_url
            FROM models m
            JOIN providers p ON m.provider_id = p.id
            WHERE (m.alias = ? OR m.model_id = ?) AND m.enabled = 1 AND p.enabled = 1
            LIMIT 1
            """,
            (body.model, body.model),
        ) as cur:
            row = await cur.fetchone()
    finally:
        await db.close()

    if not row:
        raise HTTPException(status_code=404, detail=f"未找到已启用的模型映射: {body.model}")

    model_dict = dict(row)
    alias = model_dict["alias"] or model_dict["model_id"]
    model_caps = {c.strip() for c in str(model_dict.get("capability") or "llm").split(",") if c.strip()}
    if user["role"] != "admin":
        if not (model_caps & set(user["allowed_capabilities"])):
            raise HTTPException(status_code=403, detail=f"无权调用 {model_dict['capability']} 类型模型")
        if "*" not in user["allowed_models"] and alias not in user["allowed_models"]:
            raise HTTPException(status_code=403, detail=f"无权调用指定模型: {alias}")

    provider_dict = {
        "id": row["p_id"],
        "name": row["p_name"],
        "type": row["p_type"],
        "base_url": row["p_base_url"],
    }

    msgs: list[dict[str, Any]] = [
        {"role": str(m.get("role", "user")), "content": m.get("content", "")}
        for m in body.messages
    ]
    # 即使模型同时具备 text + image 能力，若用户未开通 image 权限也严禁传入 image_url
    if user["role"] != "admin" and "image" not in user["allowed_capabilities"]:
        has_image = any(
            isinstance(m.get("content"), list)
            and any(
                isinstance(part, dict) and part.get("type") == "image_url"
                for part in m["content"]
            )
            for m in msgs
        )
        if has_image:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="当前账号未开通图片/视觉能力，无法发送图片",
            )
    if model_dict.get("system_prompt") and not any(m["role"] == "system" for m in msgs):
        msgs.insert(0, {"role": "system", "content": model_dict["system_prompt"]})

    pii = PIISanitizer()
    safe_msgs = pii.mask_messages(msgs)

    start = time.perf_counter()
    ttft_ms = 0
    content_parts: list[str] = []
    thinking_parts: list[str] = []
    in_tok = 0
    out_tok = 0
    err_msg: str | None = None

    async for evt, payload in stream_chat_with_failover(
        user=user,
        model_row=model_dict,
        provider_row=provider_dict,
        messages=safe_msgs,
    ):
        if evt in ("delta", "thinking") and ttft_ms == 0:
            ttft_ms = int((time.perf_counter() - start) * 1000)
        if evt == "delta":
            content_parts.append(payload.get("delta", ""))
        elif evt == "thinking":
            thinking_parts.append(payload.get("delta", ""))
        elif evt == "usage":
            in_tok = payload.get("input_tokens", in_tok)
            out_tok = payload.get("output_tokens", out_tok)
        elif evt == "error":
            err_msg = payload.get("message", "上游调用失败")

    latency_ms = int((time.perf_counter() - start) * 1000)
    full_text = pii.unmask_text("".join(content_parts))
    if out_tok == 0 and full_text:
        out_tok = max(1, len(full_text) // 2)

    if err_msg:
        resp_obj = {"error": {"message": err_msg}}
        await _record_log_and_bill(
            user=user,
            key_id=key_id,
            model_row=model_dict,
            provider_row=provider_dict,
            status_code=502,
            input_tokens=in_tok,
            output_tokens=out_tok,
            ttft_ms=ttft_ms,
            latency_ms=latency_ms,
            request_payload=body.model_dump(),
            response_payload=resp_obj,
        )
        raise HTTPException(status_code=502, detail=err_msg)

    resp_obj = {
        "id": f"chatcmpl-{uuid.uuid4().hex[:12]}",
        "object": "chat.completion",
        "model": alias,
        "choices": [
            {
                "index": 0,
                "message": {
                    "role": "assistant",
                    "content": full_text,
                    **({"reasoning_content": "".join(thinking_parts)} if thinking_parts else {}),
                },
                "finish_reason": "stop",
            }
        ],
        "usage": {
            "prompt_tokens": in_tok,
            "completion_tokens": out_tok,
            "total_tokens": in_tok + out_tok,
        },
        "_gateway": {
            "channel": provider_dict["name"],
            "latency_ms": latency_ms,
            "ttft_ms": ttft_ms,
            "user": user["username"],
        },
    }

    await _record_log_and_bill(
        user=user,
        key_id=key_id,
        model_row=model_dict,
        provider_row=provider_dict,
        status_code=200,
        input_tokens=in_tok,
        output_tokens=out_tok,
        ttft_ms=ttft_ms,
        latency_ms=latency_ms,
        request_payload=body.model_dump(),
        response_payload=resp_obj,
    )
    return resp_obj


@router.post("/embeddings")
async def openai_embeddings(
    body: OpenAIEmbeddingRequest,
    authorization: str | None = Header(default=None),
) -> dict[str, Any]:
    user, key_id = await _authenticate_gateway_key(authorization)

    db = await get_db()
    try:
        async with db.execute(
            """
            SELECT m.*, p.id AS p_id, p.name AS p_name, p.type AS p_type, p.base_url AS p_base_url
            FROM models m
            JOIN providers p ON m.provider_id = p.id
            WHERE (m.alias = ? OR m.model_id = ?) AND m.enabled = 1 AND p.enabled = 1
            LIMIT 1
            """,
            (body.model, body.model),
        ) as cur:
            row = await cur.fetchone()
    finally:
        await db.close()

    if not row:
        raise HTTPException(status_code=404, detail=f"未找到已启用的 Embedding 模型: {body.model}")

    model_dict = dict(row)
    provider_dict = {
        "id": row["p_id"],
        "name": row["p_name"],
        "type": row["p_type"],
        "base_url": row["p_base_url"],
    }
    keys = await _load_healthy_keys(provider_dict["id"])
    if not keys:
        raise HTTPException(status_code=503, detail="当前提供商没有可用 API Key")

    base = (provider_dict["base_url"] or "https://api.openai.com/v1").rstrip("/")
    start = time.perf_counter()
    async with httpx.AsyncClient(timeout=30.0) as client:
        resp = await client.post(
            f"{base}/embeddings",
            headers={"Authorization": f"Bearer {keys[0]['api_key']}"},
            json={"model": model_dict["model_id"], "input": body.input},
        )
    latency_ms = int((time.perf_counter() - start) * 1000)

    if resp.status_code != 200:
        raise HTTPException(status_code=resp.status_code, detail=resp.text[:300])

    data = resp.json()
    usage = data.get("usage") or {}
    in_tok = usage.get("prompt_tokens", usage.get("total_tokens", 0))

    await _record_log_and_bill(
        user=user,
        key_id=key_id,
        model_row=model_dict,
        provider_row=provider_dict,
        status_code=200,
        input_tokens=in_tok,
        output_tokens=0,
        ttft_ms=latency_ms,
        latency_ms=latency_ms,
        request_payload=body.model_dump(),
        response_payload={"usage": usage, "object": data.get("object", "list")},
    )
    return data
