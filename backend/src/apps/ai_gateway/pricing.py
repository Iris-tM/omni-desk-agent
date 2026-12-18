from __future__ import annotations

import time
import httpx

USD_TO_RMB = 7.2

# 主流官方模型内置参考单价（元 / 百万 Tokens，按标准/高峰时段缓存未命中计）
BUILTIN_PRICES_RMB_PER_M: dict[str, tuple[float, float]] = {
    # DeepSeek (2026 最新官方价目)
    "deepseek-flash": (2.0, 8.0),
    "deepseek-v4-flash": (2.0, 8.0),
    "deepseek-v4-pro": (9.0, 27.0),
    "deepseek-chat": (2.0, 8.0),
    "deepseek-reasoner": (4.0, 16.0),
    # OpenAI
    "gpt-4o": (18.0, 72.0),
    "gpt-4o-mini": (1.08, 4.32),
    "o3-mini": (7.92, 31.68),
    "text-embedding-3-small": (0.14, 0.0),
    "text-embedding-3-large": (0.94, 0.0),
    # Google Gemini
    "gemini-2.5-flash": (1.08, 4.32),
    "gemini-2.5-pro": (9.0, 72.0),
    "gemini-2.0-flash": (0.72, 2.88),
    # Anthropic Claude
    "claude-3-5-sonnet": (21.6, 108.0),
    "claude-3-7-sonnet": (21.6, 108.0),
    "claude-3-5-haiku": (5.76, 28.8),
    # xAI Grok
    "grok-2": (14.4, 72.0),
    "grok-3": (21.6, 108.0),
    "grok-3-mini": (2.16, 3.6),
}

# 主流官方模型上下文窗口大小（Tokens）
BUILTIN_CONTEXT_WINDOWS: dict[str, int] = {
    "deepseek-flash": 1_000_000,
    "deepseek-v4-flash": 1_000_000,
    "deepseek-v4-pro": 1_000_000,
    "deepseek-chat": 128_000,
    "deepseek-reasoner": 128_000,
    "gemini-2.5": 1_000_000,
    "gemini-2.0": 1_000_000,
    "claude-3": 200_000,
    "gpt-4o": 128_000,
    "o3-mini": 200_000,
    "grok-2": 128_000,
    "grok-3": 128_000,
}

# OpenRouter 价格与上下文窗口内存缓存 (1 小时)
_openrouter_cache: dict[str, tuple[float, float]] = {}
_openrouter_ctx_cache: dict[str, int] = {}
_openrouter_cache_ts: float = 0.0


async def _fetch_openrouter_prices() -> dict[str, tuple[float, float]]:
    global _openrouter_cache, _openrouter_cache_ts
    now = time.time()
    if _openrouter_cache and (now - _openrouter_cache_ts) < 3600:
        return _openrouter_cache

    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.get("https://openrouter.ai/api/v1/models")
            if resp.status_code != 200:
                return _openrouter_cache
            data = resp.json().get("data") or []
            parsed: dict[str, tuple[float, float]] = {}
            ctx_parsed: dict[str, int] = {}
            for item in data:
                mid = item.get("id")
                pricing = item.get("pricing") or {}
                if not mid:
                    continue
                if item.get("context_length"):
                    try:
                        ctx_parsed[mid] = int(item["context_length"])
                    except (TypeError, ValueError):
                        pass
                try:
                    p_in = float(pricing.get("prompt") or 0) * 1_000_000 * USD_TO_RMB
                    p_out = float(pricing.get("completion") or 0) * 1_000_000 * USD_TO_RMB
                    parsed[mid] = (round(p_in, 4), round(p_out, 4))
                except (TypeError, ValueError):
                    continue
            _openrouter_cache = parsed
            _openrouter_ctx_cache.update(ctx_parsed)
            _openrouter_cache_ts = now
    except Exception:
        pass
    return _openrouter_cache


async def lookup_model_pricing(provider_type: str, model_id: str) -> tuple[float, float]:
    """自动查询或匹配模型输入/输出单价（元 / 百万 Tokens）。"""
    mid = model_id.strip().lower()
    if provider_type == "ollama" or ":free" in mid:
        return (0.0, 0.0)


async def lookup_context_window(provider_type: str, model_id: str) -> int:
    """查询或匹配模型最大上下文窗口（Tokens）。"""
    if provider_type == "openrouter":
        await _fetch_openrouter_prices()
        if model_id in _openrouter_ctx_cache:
            return _openrouter_ctx_cache[model_id]

    mid = model_id.strip().lower()
    if mid in BUILTIN_CONTEXT_WINDOWS:
        return BUILTIN_CONTEXT_WINDOWS[mid]
    for key, val in BUILTIN_CONTEXT_WINDOWS.items():
        if mid.startswith(key):
            return val
    return 128_000

    if provider_type == "openrouter":
        prices = await _fetch_openrouter_prices()
        if model_id in prices:
            return prices[model_id]

    # 精确或前缀匹配内置官方价目表
    if mid in BUILTIN_PRICES_RMB_PER_M:
        return BUILTIN_PRICES_RMB_PER_M[mid]
    for key, val in BUILTIN_PRICES_RMB_PER_M.items():
        if mid.startswith(key):
            return val

    return (0.0, 0.0)


async def lookup_context_window(provider_type: str, model_id: str) -> int:
    """查询或匹配模型最大上下文窗口（Tokens）。"""
    if provider_type == "openrouter":
        await _fetch_openrouter_prices()
        if model_id in _openrouter_ctx_cache:
            return _openrouter_ctx_cache[model_id]

    mid = model_id.strip().lower()
    if mid in BUILTIN_CONTEXT_WINDOWS:
        return BUILTIN_CONTEXT_WINDOWS[mid]
    for key, val in BUILTIN_CONTEXT_WINDOWS.items():
        if mid.startswith(key):
            return val
    return 128_000
