from __future__ import annotations

import asyncio
import json
import random
from collections import defaultdict
from collections.abc import AsyncGenerator
from datetime import datetime, timedelta, timezone
from typing import Any

import httpx

from src.storage.database import get_db

# 按用户与按 Key 的内存并发控制
_user_semaphores: dict[str, asyncio.Semaphore] = {}
_key_active_counts: dict[str, int] = defaultdict(int)

# 全局复用连接池（阶段 6：避免每次请求重建 TCP/TLS 连接）
_shared_http_client: httpx.AsyncClient | None = None

DEFAULT_OPENAI_COMPAT_URLS: dict[str, str] = {
    "openai": "https://api.openai.com/v1",
    "openai_compatible": "https://api.openai.com/v1",
    "deepseek": "https://api.deepseek.com/v1",
    "doubao": "https://ark.cn-beijing.volces.com/api/v3",
    "qwen": "https://dashscope.aliyuncs.com/compatible-mode/v1",
    "zhipu": "https://open.bigmodel.cn/api/paas/v4",
    "openrouter": "https://openrouter.ai/api/v1",
    "nvidia": "https://integrate.api.nvidia.com/v1",
    "grok": "https://api.x.ai/v1",
    "ollama": "http://127.0.0.1:11434/v1",
}


async def init_http_client() -> httpx.AsyncClient:
    global _shared_http_client
    if _shared_http_client is None or _shared_http_client.is_closed:
        timeout = httpx.Timeout(connect=15.0, read=120.0, write=30.0, pool=15.0)
        limits = httpx.Limits(max_connections=200, max_keepalive_connections=50)
        _shared_http_client = httpx.AsyncClient(timeout=timeout, limits=limits)
    return _shared_http_client


async def get_http_client() -> httpx.AsyncClient:
    return await init_http_client()


async def close_http_client() -> None:
    global _shared_http_client
    if _shared_http_client is not None and not _shared_http_client.is_closed:
        await _shared_http_client.aclose()
    _shared_http_client = None


def get_user_semaphore(user_id: str, max_concurrency: int) -> asyncio.Semaphore:
    sem = _user_semaphores.get(user_id)
    if sem is None:
        sem = asyncio.Semaphore(max(1, max_concurrency))
        _user_semaphores[user_id] = sem
    return sem


class GatewayError(Exception):
    def __init__(self, code: str, message: str, retryable: bool = False, status_code: int = 500):
        super().__init__(message)
        self.code = code
        self.message = message
        self.retryable = retryable
        self.status_code = status_code


def _normalize_http_error(status_code: int, body: str) -> GatewayError:
    if status_code in (401, 403):
        return GatewayError(
            "AUTH_ERROR",
            "API Key 已过期或无效，请在 AI 网关中更新",
            retryable=False,
            status_code=status_code,
        )
    if status_code == 429:
        return GatewayError("RATE_LIMIT", "上游请求频率超限或额度不足", retryable=True, status_code=429)
    if status_code >= 500:
        return GatewayError("UPSTREAM_ERROR", f"上游服务异常 ({status_code})", retryable=True, status_code=status_code)
    return GatewayError("BAD_REQUEST", f"请求参数错误 ({status_code}): {body[:200]}", retryable=False, status_code=status_code)


async def _load_healthy_keys(provider_id: str) -> list[dict[str, Any]]:
    now = datetime.now(timezone.utc)
    db = await get_db()
    try:
        async with db.execute(
            "SELECT * FROM provider_keys WHERE provider_id = ? AND status NOT IN ('disabled', 'invalid')",
            (provider_id,),
        ) as cur:
            rows = await cur.fetchall()
    finally:
        await db.close()

    candidates: list[dict[str, Any]] = []
    for r in rows:
        cooldown_until = r["cooldown_until"]
        if r["status"] == "cooldown" and cooldown_until:
            try:
                if datetime.fromisoformat(cooldown_until) > now:
                    continue
            except ValueError:
                pass
        candidates.append(dict(r))

    # VIP 无感高并发：按「当前活跃并发 / 权重」最小优先分流
    candidates.sort(key=lambda k: (_key_active_counts[k["id"]] / max(1, k["weight"]), random.random()))
    return candidates


async def _mark_key_cooldown(key_id: str, seconds: int = 30) -> None:
    until = (datetime.now(timezone.utc) + timedelta(seconds=seconds)).isoformat()
    db = await get_db()
    try:
        await db.execute(
            "UPDATE provider_keys SET status = 'cooldown', cooldown_until = ? WHERE id = ?",
            (until, key_id),
        )
        await db.commit()
    finally:
        await db.close()


async def _mark_key_invalid(key_id: str) -> None:
    db = await get_db()
    try:
        await db.execute(
            "UPDATE provider_keys SET status = 'invalid', cooldown_until = NULL WHERE id = ?",
            (key_id,),
        )
        await db.commit()
    finally:
        await db.close()


async def _mark_key_healthy(key_id: str) -> None:
    db = await get_db()
    try:
        await db.execute(
            "UPDATE provider_keys SET status = 'healthy', cooldown_until = NULL WHERE id = ? AND status != 'healthy'",
            (key_id,),
        )
        await db.commit()
    finally:
        await db.close()


async def _stream_openai_compatible(
    client: httpx.AsyncClient,
    base_url: str,
    api_key: str,
    model_id: str,
    messages: list[dict[str, Any]],
    temperature: float,
    max_tokens: int | None,
    user_id: str | None = None,
    thinking_mode: str | None = None,
    tools: list[dict[str, Any]] | None = None,
) -> AsyncGenerator[tuple[str, dict[str, Any]], None]:
    url = f"{base_url.rstrip('/')}/chat/completions"
    headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
    }
    payload: dict[str, Any] = {
        "model": model_id,
        "messages": messages,
        "temperature": temperature,
        "stream": True,
        "stream_options": {"include_usage": True},
    }
    if max_tokens is not None:
        payload["max_tokens"] = max_tokens
    if user_id:
        payload["user_id"] = user_id
    if thinking_mode:
        payload["thinking"] = {"type": thinking_mode}
    if tools:
        payload["tools"] = tools
        payload["tool_choice"] = "auto"

    tool_calls_acc: dict[int, dict[str, Any]] = {}

    async with client.stream("POST", url, headers=headers, json=payload) as resp:
        if resp.status_code != 200:
            body = (await resp.aread()).decode("utf-8", errors="ignore")
            raise _normalize_http_error(resp.status_code, body)

        async for line in resp.aiter_lines():
            if not line or not line.startswith("data:"):
                continue
            data_str = line[5:].strip()
            if data_str == "[DONE]":
                break
            try:
                chunk = json.loads(data_str)
            except json.JSONDecodeError:
                continue

            usage = chunk.get("usage")
            if usage:
                details = usage.get("prompt_tokens_details") or {}
                cache_hit = (
                    usage.get("prompt_cache_hit_tokens")
                    or details.get("cached_tokens")
                    or 0
                )
                yield (
                    "usage",
                    {
                        "input_tokens": usage.get("prompt_tokens", 0),
                        "output_tokens": usage.get("completion_tokens", 0),
                        "cache_hit_tokens": cache_hit,
                    },
                )

            choices = chunk.get("choices") or []
            if not choices:
                continue
            delta = choices[0].get("delta") or {}
            reasoning_chunk = delta.get("reasoning_content") or delta.get("reasoning")
            if reasoning_chunk:
                yield ("thinking", {"delta": reasoning_chunk})
            if delta.get("content"):
                yield ("delta", {"delta": delta["content"]})
            for tc_delta in delta.get("tool_calls") or []:
                idx = int(tc_delta.get("index", 0))
                entry = tool_calls_acc.setdefault(
                    idx,
                    {"id": "", "type": "function", "function": {"name": "", "arguments": ""}},
                )
                if tc_delta.get("id"):
                    entry["id"] = tc_delta["id"]
                fn = tc_delta.get("function") or {}
                if fn.get("name"):
                    entry["function"]["name"] += fn["name"]
                if fn.get("arguments"):
                    entry["function"]["arguments"] += fn["arguments"]

        if tool_calls_acc:
            ordered = [tool_calls_acc[i] for i in sorted(tool_calls_acc)]
            yield ("tool_calls", {"tool_calls": ordered})


async def _stream_gemini(
    client: httpx.AsyncClient,
    base_url: str,
    api_key: str,
    model_id: str,
    messages: list[dict[str, str]],
    temperature: float,
    max_tokens: int | None,
) -> AsyncGenerator[tuple[str, dict[str, Any]], None]:
    root = (base_url or "https://generativelanguage.googleapis.com/v1beta").rstrip("/")
    url = f"{root}/models/{model_id}:streamGenerateContent?alt=sse&key={api_key}"

    contents = []
    system_parts = []
    for m in messages:
        if m["role"] == "system":
            system_parts.append({"text": m["content"]})
        else:
            role = "model" if m["role"] == "assistant" else "user"
            contents.append({"role": role, "parts": [{"text": m["content"]}]})

    payload: dict[str, Any] = {
        "contents": contents,
        "generationConfig": {"temperature": temperature},
    }
    if max_tokens is not None:
        payload["generationConfig"]["maxOutputTokens"] = max_tokens
    if system_parts:
        payload["systemInstruction"] = {"parts": system_parts}

    async with client.stream("POST", url, json=payload) as resp:
        if resp.status_code != 200:
            body = (await resp.aread()).decode("utf-8", errors="ignore")
            raise _normalize_http_error(resp.status_code, body)

        async for line in resp.aiter_lines():
            if not line or not line.startswith("data:"):
                continue
            data_str = line[5:].strip()
            try:
                chunk = json.loads(data_str)
            except json.JSONDecodeError:
                continue

            meta = chunk.get("usageMetadata")
            if meta:
                yield (
                    "usage",
                    {
                        "input_tokens": meta.get("promptTokenCount", 0),
                        "output_tokens": meta.get("candidatesTokenCount", 0),
                    },
                )

            candidates = chunk.get("candidates") or []
            if not candidates:
                continue
            parts = (candidates[0].get("content") or {}).get("parts") or []
            for part in parts:
                text = part.get("text")
                if not text:
                    continue
                if part.get("thought"):
                    yield ("thinking", {"delta": text})
                else:
                    yield ("delta", {"delta": text})


async def _load_fallback_target(fallback_model_id: str) -> tuple[dict[str, Any], dict[str, Any]] | None:
    db = await get_db()
    try:
        async with db.execute(
            """
            SELECT m.*, p.id AS p_id, p.name AS p_name, p.type AS p_type, p.base_url AS p_base_url
            FROM models m
            JOIN providers p ON m.provider_id = p.id
            WHERE (m.model_id = ? OR m.alias = ? OR m.id = ?) AND m.enabled = 1
            LIMIT 1
            """,
            (fallback_model_id, fallback_model_id, fallback_model_id),
        ) as cur:
            row = await cur.fetchone()
    finally:
        await db.close()
    if not row:
        return None
    m_dict = dict(row)
    p_dict = {
        "id": row["p_id"],
        "name": row["p_name"],
        "type": row["p_type"],
        "base_url": row["p_base_url"],
    }
    return m_dict, p_dict


async def stream_chat_with_failover(
    user: dict[str, Any],
    model_row: dict[str, Any],
    provider_row: dict[str, Any],
    messages: list[dict[str, Any]],
    max_retries: int = 3,
    _is_fallback: bool = False,
    tools: list[dict[str, Any]] | None = None,
) -> AsyncGenerator[tuple[str, dict[str, Any]], None]:
    """
    核心调度器：
    1. 按用户 max_concurrency 信号量控制并发
    2. 复用全局 httpx.AsyncClient 连接池
    3. 从 Provider Key 池按最小并发分流（VIP 多并发无感扩容）
    4. Pre-Flight 降级铁律：首字发出前遇 429/5xx/超时执行 Full Jitter 指数退避重试 + 静默切 Key；
       主模型耗尽重试后若配置了 fallback_model_id 则自动无缝降级至备用模型；首字发出后严禁重试或降级。
    """
    sem = get_user_semaphore(user["id"], user["max_concurrency"])
    async with sem:
        dedicated_key = (model_row.get("dedicated_api_key") or "").strip()
        if dedicated_key:
            keys = [{"id": "model-dedicated", "api_key": dedicated_key, "weight": 1}]
        else:
            keys = await _load_healthy_keys(provider_row["id"])
        if not keys and provider_row["type"] != "ollama":
            # 若主模型无可用 Key 且尚未发出首字，尝试 Fallback 降级
            fb_id = model_row.get("fallback_model_id")
            if not _is_fallback and fb_id:
                fb_target = await _load_fallback_target(str(fb_id))
                if fb_target:
                    fb_model, fb_provider = fb_target
                    async for evt, payload in stream_chat_with_failover(
                        user=user,
                        model_row=fb_model,
                        provider_row=fb_provider,
                        messages=messages,
                        max_retries=2,
                        _is_fallback=True,
                        tools=tools,
                    ):
                        yield (evt, payload)
                    return
            yield ("error", {"code": "NO_AVAILABLE_KEY", "message": "当前模型提供商没有可用的 API Key"})
            return

        if not keys and provider_row["type"] == "ollama":
            keys = [{"id": "ollama-local", "api_key": "ollama", "weight": 1}]

        first_token_sent = False
        last_error: GatewayError | None = None
        client = await get_http_client()

        for attempt in range(max_retries):
            key_row = keys[attempt % len(keys)]
            key_id = key_row["id"]
            _key_active_counts[key_id] += 1
            try:
                ptype = provider_row["type"]
                if ptype in DEFAULT_OPENAI_COMPAT_URLS:
                    base_url = provider_row["base_url"] or DEFAULT_OPENAI_COMPAT_URLS[ptype]
                    is_deepseek = ptype == "deepseek" or "deepseek.com" in base_url.lower()
                    # DeepSeek V4.1/Flash 默认开启思考模式；未显式开启思考时主动传 thinking: {"type": "disabled"}
                    ds_thinking = (
                        "enabled"
                        if model_row.get("supports_thinking")
                        else "disabled"
                    ) if is_deepseek else None
                    gen = _stream_openai_compatible(
                        client,
                        base_url,
                        key_row["api_key"],
                        model_row["model_id"],
                        messages,
                        model_row["temperature"],
                        model_row["max_tokens"],
                        user_id=user["id"] if ptype == "deepseek" else None,
                        thinking_mode=ds_thinking,
                        tools=tools,
                    )
                elif ptype == "anthropic":
                    base_url = (provider_row["base_url"] or "https://api.anthropic.com/v1").rstrip("/")
                    gen = _stream_openai_compatible(
                        client,
                        base_url,
                        key_row["api_key"],
                        model_row["model_id"],
                        messages,
                        model_row["temperature"],
                        model_row["max_tokens"],
                        user_id=None,
                        tools=tools,
                    )
                elif ptype == "gemini":
                    gen = _stream_gemini(
                        client,
                        provider_row["base_url"] or "",
                        key_row["api_key"],
                        model_row["model_id"],
                        messages,
                        model_row["temperature"],
                        model_row["max_tokens"],
                    )
                else:
                    raise GatewayError("UNSUPPORTED_PROVIDER", f"暂不支持的 Provider 类型: {ptype}")

                async for evt, payload in gen:
                    if evt in ("delta", "thinking"):
                        first_token_sent = True
                    yield (evt, payload)

                if key_id != "ollama-local":
                    await _mark_key_healthy(key_id)
                yield ("done", {"finish_reason": "stop"})
                return

            except httpx.TimeoutException:
                last_error = GatewayError("TIMEOUT", "上游模型请求超时，请检查网络或代理", retryable=True)
            except httpx.RequestError as exc:
                last_error = GatewayError("NETWORK_ERROR", f"网络连接失败: {exc}", retryable=True)
            except GatewayError as exc:
                last_error = exc
                if key_id != "ollama-local":
                    if exc.status_code in (401, 403):
                        await _mark_key_invalid(key_id)
                    elif exc.status_code == 429:
                        await _mark_key_cooldown(key_id, seconds=45)
            finally:
                _key_active_counts[key_id] = max(0, _key_active_counts[key_id] - 1)

            # Pre-Flight 降级铁律：首字已发出严禁重试或降级
            if first_token_sent:
                break
            if not last_error.retryable and len(keys) <= 1:
                break

            # Full Jitter 指数退避重试: sleep ~ U(0, min(8.0, 0.5 * 2^attempt))
            cap = min(8.0, 0.5 * (2**attempt))
            backoff = random.uniform(0.05, cap)
            await asyncio.sleep(backoff)

        # 主模型重试耗尽且尚未发出首字（Pre-Flight），尝试 Fallback 容灾降级
        fb_id = model_row.get("fallback_model_id")
        if not first_token_sent and not _is_fallback and fb_id:
            fb_target = await _load_fallback_target(str(fb_id))
            if fb_target:
                fb_model, fb_provider = fb_target
                async for evt, payload in stream_chat_with_failover(
                    user=user,
                    model_row=fb_model,
                    provider_row=fb_provider,
                    messages=messages,
                    max_retries=2,
                    _is_fallback=True,
                ):
                    yield (evt, payload)
                return

        err = last_error or GatewayError("UNKNOWN", "未知错误")
        yield ("error", {"code": err.code, "message": err.message})
