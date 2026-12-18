from __future__ import annotations

import io
import json
import time
import uuid
from collections.abc import AsyncGenerator
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from src.apps.ai_gateway import (
    _record_log_and_bill,
    lookup_context_window,
    stream_chat_with_failover,
)
from src.core.auth import get_current_user
from src.core.pii import PIISanitizer
from src.storage.database import get_db, utc_now

router = APIRouter(tags=["conversations & chat"])


class CreateConversationRequest(BaseModel):
    title: str = "新对话"
    model_id: str | None = None


class UpdateConversationRequest(BaseModel):
    title: str | None = None
    model_id: str | None = None


class ChatStreamRequest(BaseModel):
    conversation_id: str
    model_id: str
    message: str
    images: list[str] = []
    project_path: str | None = None


def _build_project_context(project_path: str | None) -> str | None:
    if not project_path:
        return None
    root = Path(project_path)
    if not root.exists() or not root.is_dir():
        return None

    skip_names = {".git", "node_modules", "__pycache__", ".venv", "venv", "dist", "dist-electron"}
    lines: list[str] = []
    try:
        entries = sorted(root.iterdir(), key=lambda p: (not p.is_dir(), p.name.lower()))
        for entry in entries:
            if entry.name in skip_names:
                continue
            if entry.is_dir():
                lines.append(f"- [DIR] {entry.name}/")
                try:
                    sub_entries = sorted(entry.iterdir(), key=lambda p: (not p.is_dir(), p.name.lower()))
                    for sub in sub_entries[:25]:
                        if sub.name in skip_names:
                            continue
                        tag = "[DIR]" if sub.is_dir() else "[FILE]"
                        lines.append(f"  - {tag} {sub.name}{'/' if sub.is_dir() else ''}")
                except PermissionError:
                    pass
            else:
                lines.append(f"- [FILE] {entry.name}")
            if len(lines) >= 120:
                lines.append("... (truncated)")
                break
    except PermissionError:
        return f"当前绑定的本地项目文件夹：{root}（无读取权限）"

    listing = "\n".join(lines) if lines else "（空文件夹）"
    return (
        f"你是一个运行在用户本地电脑上的桌面端 AI 助手。\n"
        f"当前会话绑定的本地项目文件夹路径：{root}\n"
        f"该文件夹下的目录结构如下：\n{listing}"
    )


@router.post("/api/files/parse")
async def parse_uploaded_file(
    file: UploadFile = File(...),
    _user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    """Extract clean UTF-8 text from PDF or text files so binary PDF bytes are never sent as garbled text."""
    raw = await file.read()
    filename = file.filename or "file"
    lower = filename.lower()

    if lower.endswith(".pdf") or (file.content_type or "").lower() == "application/pdf":
        try:
            from pypdf import PdfReader

            reader = PdfReader(io.BytesIO(raw))
            pages_text: list[str] = []
            for idx, page in enumerate(reader.pages):
                txt = (page.extract_text() or "").strip()
                if txt:
                    pages_text.append(f"--- Page {idx + 1} ---\n{txt}")
            extracted = "\n\n".join(pages_text)
            if not extracted:
                extracted = "[PDF 未检测到可提取文本层，可能是纯扫描图片 PDF]"
            return {
                "filename": filename,
                "text": extracted[:40000],
                "pages": len(reader.pages),
            }
        except Exception as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"PDF 解析失败: {exc}",
            ) from exc

    # Fallback for plain text files
    try:
        text = raw.decode("utf-8")
    except UnicodeDecodeError:
        text = raw.decode("gb18030", errors="replace")
    return {"filename": filename, "text": text[:40000], "pages": 1}


class ReadProjectFileRequest(BaseModel):
    project_path: str
    rel_path: str


@router.get("/api/projects/files")
async def list_project_files(
    project_path: str,
    q: str = "",
    _user: dict[str, Any] = Depends(get_current_user),
) -> list[dict[str, str]]:
    """List files inside the bound local project folder for @ mention autocomplete."""
    root = Path(project_path)
    if not root.exists() or not root.is_dir():
        return []
    skip_dirs = {".git", "node_modules", "__pycache__", ".venv", "venv", "dist", "dist-electron", ".idea", ".vscode"}
    query = q.strip().lower()
    results: list[dict[str, str]] = []
    try:
        for dirpath, dirnames, filenames in root.walk():
            dirnames[:] = [d for d in sorted(dirnames) if d not in skip_dirs]
            for fname in sorted(filenames):
                full = dirpath / fname
                try:
                    rel = full.relative_to(root).as_posix()
                except ValueError:
                    continue
                if query and query not in rel.lower() and query not in fname.lower():
                    continue
                results.append({"name": fname, "rel_path": rel})
                if len(results) >= 40:
                    return results
    except PermissionError:
        pass
    return results


@router.post("/api/projects/read-file")
async def read_project_file(
    body: ReadProjectFileRequest,
    _user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    """Safely read a file inside the bound project folder when summoned via @."""
    root = Path(body.project_path).resolve()
    target = (root / body.rel_path).resolve()
    if not str(target).startswith(str(root)) or not target.exists() or not target.is_file():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="文件不存在或越界")

    raw = target.read_bytes()
    lower = target.name.lower()
    if lower.endswith(".pdf"):
        try:
            from pypdf import PdfReader

            reader = PdfReader(io.BytesIO(raw))
            pages = [
                f"--- Page {i + 1} ---\n{(p.extract_text() or '').strip()}"
                for i, p in enumerate(reader.pages)
                if (p.extract_text() or "").strip()
            ]
            text = "\n\n".join(pages) or "[PDF 未检测到可提取文本层]"
            return {"filename": body.rel_path, "text": text[:30000]}
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"PDF 解析失败: {exc}") from exc

    try:
        text = raw.decode("utf-8")
    except UnicodeDecodeError:
        text = raw.decode("gb18030", errors="replace")
    return {"filename": body.rel_path, "text": text[:30000]}


@router.get("/api/conversations")
async def list_conversations(user: dict[str, Any] = Depends(get_current_user)) -> list[dict[str, Any]]:
    db = await get_db()
    try:
        async with db.execute(
            "SELECT * FROM conversations WHERE user_id = ? ORDER BY updated_at DESC",
            (user["id"],),
        ) as cur:
            return [dict(r) for r in await cur.fetchall()]
    finally:
        await db.close()


@router.post("/api/conversations", status_code=201)
async def create_conversation(
    body: CreateConversationRequest,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    cid = str(uuid.uuid4())
    now = utc_now()
    db = await get_db()
    try:
        await db.execute(
            """
            INSERT INTO conversations (id, user_id, title, model_id, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (cid, user["id"], body.title, body.model_id, now, now),
        )
        await db.commit()
    finally:
        await db.close()
    return {
        "id": cid,
        "user_id": user["id"],
        "title": body.title,
        "model_id": body.model_id,
        "created_at": now,
        "updated_at": now,
    }


@router.patch("/api/conversations/{conv_id}")
async def update_conversation(
    conv_id: str,
    body: UpdateConversationRequest,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    fields: list[str] = ["updated_at = ?"]
    values: list[Any] = [utc_now()]
    if body.title is not None:
        fields.append("title = ?")
        values.append(body.title)
    if body.model_id is not None:
        fields.append("model_id = ?")
        values.append(body.model_id)
    values.extend([conv_id, user["id"]])

    db = await get_db()
    try:
        await db.execute(
            f"UPDATE conversations SET {', '.join(fields)} WHERE id = ? AND user_id = ?",
            values,
        )
        await db.commit()
    finally:
        await db.close()
    return {"updated": True}


@router.delete("/api/conversations/{conv_id}")
async def delete_conversation(
    conv_id: str,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    db = await get_db()
    try:
        await db.execute(
            "DELETE FROM conversations WHERE id = ? AND user_id = ?",
            (conv_id, user["id"]),
        )
        await db.commit()
    finally:
        await db.close()
    return {"deleted": True}


@router.get("/api/conversations/{conv_id}/messages")
async def get_messages(
    conv_id: str,
    user: dict[str, Any] = Depends(get_current_user),
) -> list[dict[str, Any]]:
    db = await get_db()
    try:
        async with db.execute(
            "SELECT id FROM conversations WHERE id = ? AND user_id = ?",
            (conv_id, user["id"]),
        ) as cur:
            if not await cur.fetchone():
                raise HTTPException(status_code=404, detail="会话不存在")
        async with db.execute(
            "SELECT * FROM messages WHERE conversation_id = ? ORDER BY created_at ASC",
            (conv_id,),
        ) as mcur:
            return [dict(r) for r in await mcur.fetchall()]
    finally:
        await db.close()


@router.delete("/api/conversations/{conv_id}/messages/{msg_id}/truncate")
async def truncate_from_message(
    conv_id: str,
    msg_id: str,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    """撤回指定消息及其之后的所有消息，用于撤回并重新编辑发送。"""
    db = await get_db()
    try:
        async with db.execute(
            "SELECT id FROM conversations WHERE id = ? AND user_id = ?",
            (conv_id, user["id"]),
        ) as cur:
            if not await cur.fetchone():
                raise HTTPException(status_code=404, detail="会话不存在")
        async with db.execute(
            "SELECT created_at FROM messages WHERE id = ? AND conversation_id = ?",
            (msg_id, conv_id),
        ) as mcur:
            target = await mcur.fetchone()
        if target:
            await db.execute(
                "DELETE FROM messages WHERE conversation_id = ? AND created_at >= ?",
                (conv_id, target["created_at"]),
            )
            await db.commit()
    finally:
        await db.close()
    return {"truncated": True}


def _sse(event: str, data: dict[str, Any]) -> str:
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


@router.post("/api/chat/stream")
async def chat_stream(
    body: ChatStreamRequest,
    user: dict[str, Any] = Depends(get_current_user),
) -> StreamingResponse:
    db = await get_db()
    try:
        async with db.execute(
            "SELECT * FROM conversations WHERE id = ? AND user_id = ?",
            (body.conversation_id, user["id"]),
        ) as ccur:
            conv = await ccur.fetchone()
        if not conv:
            raise HTTPException(status_code=404, detail="会话不存在")

        async with db.execute(
            """
            SELECT m.*, p.id AS p_id, p.name AS p_name, p.type AS p_type, p.base_url AS p_base_url
            FROM models m
            JOIN providers p ON m.provider_id = p.id
            WHERE (m.id = ? OR m.model_id = ?) AND m.enabled = 1 AND p.enabled = 1
            LIMIT 1
            """,
            (body.model_id, body.model_id),
        ) as mcur:
            row = await mcur.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="指定模型不存在或未启用")

        # RBAC 能力权限校验（支持多标签逗号分隔，任意一项匹配即放行）
        model_caps = {c.strip() for c in str(row["capability"] or "llm").split(",") if c.strip()}
        if user["role"] != "admin" and not (model_caps & set(user["allowed_capabilities"])):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"当前账号无权调用 {row['capability']} 类型模型",
            )

        # 即使模型同时具备 text + image 能力，若用户未开通 image 权限也严禁传入图片
        if body.images and user["role"] != "admin" and "image" not in user["allowed_capabilities"]:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="当前账号未开通图片/视觉能力，无法发送图片",
            )

        # 保存用户消息
        now = utc_now()
        await db.execute(
            """
            INSERT INTO messages (id, conversation_id, role, content, model_id, created_at)
            VALUES (?, ?, 'user', ?, ?, ?)
            """,
            (str(uuid.uuid4()), body.conversation_id, body.message, row["model_id"], now),
        )
        await db.execute(
            "UPDATE conversations SET updated_at = ?, model_id = ? WHERE id = ?",
            (now, row["model_id"], body.conversation_id),
        )
        await db.commit()

        async with db.execute(
            "SELECT role, content FROM messages WHERE conversation_id = ? ORDER BY created_at ASC",
            (body.conversation_id,),
        ) as hcur:
            history: list[dict[str, Any]] = [
                {"role": r["role"], "content": r["content"]} for r in await hcur.fetchall()
            ]
        # 若本次附带图片，将最后一条用户消息组装为标准 OpenAI 多模态 image_url 数组
        if body.images and history:
            multimodal_parts: list[dict[str, Any]] = []
            if body.message.strip():
                multimodal_parts.append({"type": "text", "text": body.message})
            for img_url in body.images:
                multimodal_parts.append({"type": "image_url", "image_url": {"url": img_url}})
            history[-1] = {"role": "user", "content": multimodal_parts}

        # 若会话绑定了本地项目文件夹，注入目录上下文供模型直接感知
        project_ctx = _build_project_context(body.project_path)
        if project_ctx:
            history.insert(0, {"role": "system", "content": project_ctx})
    finally:
        await db.close()

    model_dict = dict(row)
    provider_dict = {
        "id": row["p_id"],
        "name": row["p_name"],
        "type": row["p_type"],
        "base_url": row["p_base_url"],
    }

    async def event_generator() -> AsyncGenerator[str, None]:
        start = time.perf_counter()
        ttft_ms = 0
        full_content: list[str] = []
        full_thinking: list[str] = []
        input_tokens = 0
        output_tokens = 0
        cache_hit_tokens = 0
        status_code = 200
        pii = PIISanitizer()
        safe_history = pii.mask_messages(history)

        async for evt, payload in stream_chat_with_failover(
            user=user,
            model_row=model_dict,
            provider_row=provider_dict,
            messages=safe_history,
        ):
            if evt in ("delta", "thinking") and ttft_ms == 0:
                ttft_ms = int((time.perf_counter() - start) * 1000)
            if evt == "delta":
                delta_txt = pii.unmask_text(payload.get("delta", ""))
                payload = {**payload, "delta": delta_txt}
                full_content.append(delta_txt)
            elif evt == "thinking":
                think_txt = pii.unmask_text(payload.get("delta", ""))
                payload = {**payload, "delta": think_txt}
                full_thinking.append(think_txt)
            elif evt == "usage":
                input_tokens = payload.get("input_tokens", input_tokens)
                output_tokens = payload.get("output_tokens", output_tokens)
                cache_hit_tokens = payload.get("cache_hit_tokens", cache_hit_tokens)
            elif evt == "error":
                err_msg = str(payload.get("message", ""))
                if (
                    "429" in err_msg
                    or "频率超限" in err_msg
                    or "额度不足" in err_msg
                    or "rate limit" in err_msg.lower()
                ):
                    status_code = 429
                else:
                    status_code = 502
            if evt != "done":
                yield _sse(evt, payload)

        latency_ms = int((time.perf_counter() - start) * 1000)
        content_text = pii.unmask_text("".join(full_content))
        thinking_text = pii.unmask_text("".join(full_thinking)) or None

        if input_tokens == 0:
            input_tokens = max(1, sum(len(str(m["content"])) for m in history) // 2)
        if output_tokens == 0 and content_text:
            output_tokens = max(1, len(content_text) // 2)

        tokens_per_sec = round(output_tokens / max(0.001, latency_ms / 1000.0), 1) if output_tokens > 0 else 0.0
        tpot_ms = (
            round(max(0, latency_ms - ttft_ms) / max(1, output_tokens - 1), 1)
            if output_tokens > 1
            else 0.0
        )
        ctx_window = await lookup_context_window(provider_dict["type"], model_dict["model_id"])
        ctx_remaining = max(0, ctx_window - input_tokens - output_tokens)
        yield _sse(
            "usage",
            {
                "input_tokens": input_tokens,
                "output_tokens": output_tokens,
                "cache_hit_tokens": cache_hit_tokens,
                "tokens_per_sec": tokens_per_sec,
                "ttft_ms": ttft_ms,
                "tpot_ms": tpot_ms,
                "pii_masked_count": pii.masked_count,
                "context_window": ctx_window,
                "context_remaining": ctx_remaining,
            },
        )
        yield _sse("done", {"finish_reason": "stop"})

        # 记录请求明细与费用扣减（同步展示在 AI 网关概览）
        await _record_log_and_bill(
            user=user,
            key_id="desktop-chat",
            model_row=model_dict,
            provider_row=provider_dict,
            status_code=status_code,
            input_tokens=input_tokens,
            output_tokens=output_tokens,
            ttft_ms=ttft_ms,
            latency_ms=latency_ms,
            request_payload={"conversation_id": body.conversation_id, "model": body.model_id, "messages": history},
            response_payload={"content": content_text, "thinking": thinking_text},
        )

        # 流结束后保存助手回复（即使中途停止也保留已生成内容）
        if content_text or thinking_text:
            save_db = await get_db()
            try:
                await save_db.execute(
                    """
                    INSERT INTO messages (
                        id, conversation_id, role, content, thinking,
                        model_id, input_tokens, output_tokens, created_at
                    ) VALUES (?, ?, 'assistant', ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        str(uuid.uuid4()),
                        body.conversation_id,
                        content_text,
                        thinking_text,
                        model_dict["model_id"],
                        input_tokens,
                        output_tokens,
                        utc_now(),
                    ),
                )
                await save_db.commit()
            finally:
                await save_db.close()

    return StreamingResponse(event_generator(), media_type="text/event-stream")
