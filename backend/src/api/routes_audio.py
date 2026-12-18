from __future__ import annotations

from typing import Any

import httpx
from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile

from src.core.auth import get_current_user
from src.apps.ai_gateway.gateway import _load_healthy_keys
from src.storage.database import get_db

router = APIRouter(prefix="/api/audio", tags=["audio"])


@router.post("/transcribe")
async def transcribe_audio(
    file: UploadFile = File(...),
    model_id: str | None = Form(default=None),
    _user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, str]:
    """将语音音频文件转发至已配置的 Speech (ASR) 模型进行语音转文字。"""
    db = await get_db()
    try:
        if model_id:
            async with db.execute(
                """
                SELECT m.*, p.id AS p_id, p.type AS p_type, p.base_url AS p_base_url
                FROM models m
                JOIN providers p ON m.provider_id = p.id
                WHERE (m.alias = ? OR m.model_id = ?) AND m.enabled = 1 AND p.enabled = 1
                LIMIT 1
                """,
                (model_id, model_id),
            ) as cur:
                row = await cur.fetchone()
        else:
            async with db.execute(
                """
                SELECT m.*, p.id AS p_id, p.type AS p_type, p.base_url AS p_base_url
                FROM models m
                JOIN providers p ON m.provider_id = p.id
                WHERE m.capability LIKE '%speech%' AND m.enabled = 1 AND p.enabled = 1
                LIMIT 1
                """
            ) as cur:
                row = await cur.fetchone()
    finally:
        await db.close()

    if not row:
        raise HTTPException(
            status_code=400,
            detail="尚未在 AI 网关中配置 Speech (语音识别) 模型，请先添加一个带 Speech 能力的模型",
        )

    keys = await _load_healthy_keys(row["p_id"])
    if not keys:
        raise HTTPException(status_code=503, detail="当前 Speech 提供商没有可用的 API Key")

    default_urls = {
        "openai": "https://api.openai.com/v1",
        "openai_compatible": "https://api.openai.com/v1",
        "deepseek": "https://api.deepseek.com/v1",
        "openrouter": "https://openrouter.ai/api/v1",
        "nvidia": "https://integrate.api.nvidia.com/v1",
        "grok": "https://api.x.ai/v1",
        "ollama": "http://127.0.0.1:11434/v1",
    }
    base = (row["p_base_url"] or default_urls.get(row["p_type"], "https://api.openai.com/v1")).rstrip("/")
    audio_bytes = await file.read()

    async with httpx.AsyncClient(timeout=60.0) as client:
        resp = await client.post(
            f"{base}/audio/transcriptions",
            headers={"Authorization": f"Bearer {keys[0]['api_key']}"},
            data={"model": row["model_id"]},
            files={"file": (file.filename or "recording.webm", audio_bytes, file.content_type or "audio/webm")},
        )

    if resp.status_code != 200:
        raise HTTPException(status_code=resp.status_code, detail=f"语音识别失败: {resp.text[:200]}")

    data = resp.json()
    return {"text": str(data.get("text", ""))}
