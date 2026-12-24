from __future__ import annotations

import json
import uuid
from collections.abc import AsyncGenerator
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from src.apps.knowledge_base.defaults import DEFAULT_KB_SETTINGS
from src.apps.knowledge_base.ingest import compute_embeddings, ingest_document
from src.apps.knowledge_base.rag_engine import stream_kb_answer
from src.apps.knowledge_base.storage import (
    get_parsed_md_dir,
    get_qdrant_dir,
    get_qdrant_store,
    load_kb_settings,
    save_kb_settings,
)
from src.core.auth import get_current_user
from src.storage.database import get_db, utc_now

router = APIRouter(prefix="/api/kb", tags=["knowledge-base"])


class CreateKbRequest(BaseModel):
    name: str
    description: str = ""


class KbChatRequest(BaseModel):
    model_id: str
    question: str
    session_id: str | None = None
    history: list[dict[str, str]] = []


def _sse(event: str, data: dict[str, Any]) -> str:
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


@router.get("/collections")
async def list_collections(_user: dict[str, Any] = Depends(get_current_user)) -> list[dict[str, Any]]:
    db = await get_db()
    try:
        async with db.execute(
            """
            SELECT c.*, COUNT(d.id) AS doc_count
            FROM kb_collections c
            LEFT JOIN kb_documents d ON d.kb_id = c.id
            GROUP BY c.id
            ORDER BY c.updated_at DESC
            """
        ) as cur:
            return [dict(r) for r in await cur.fetchall()]
    finally:
        await db.close()


@router.post("/collections")
async def create_collection(
    body: CreateKbRequest,
    _user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    name = body.name.strip()
    if not name:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="知识库名称不能为空")
    kb_id = str(uuid.uuid4())
    now = utc_now()
    db = await get_db()
    try:
        await db.execute(
            "INSERT INTO kb_collections (id, name, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
            (kb_id, name, body.description.strip(), now, now),
        )
        await db.commit()
    finally:
        await db.close()
    return {"id": kb_id, "name": name, "description": body.description.strip(), "doc_count": 0, "created_at": now, "updated_at": now}


@router.delete("/collections/{kb_id}")
async def delete_collection(
    kb_id: str,
    _user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    db = await get_db()
    try:
        await db.execute("DELETE FROM kb_collections WHERE id = ?", (kb_id,))
        await db.commit()
    finally:
        await db.close()
    get_qdrant_store().delete_collection(kb_id)
    return {"ok": True}


@router.get("/collections/{kb_id}/documents")
async def list_documents(
    kb_id: str,
    _user: dict[str, Any] = Depends(get_current_user),
) -> list[dict[str, Any]]:
    db = await get_db()
    try:
        async with db.execute(
            "SELECT * FROM kb_documents WHERE kb_id = ? ORDER BY created_at DESC",
            (kb_id,),
        ) as cur:
            return [dict(r) for r in await cur.fetchall()]
    finally:
        await db.close()


@router.post("/collections/{kb_id}/documents")
async def upload_document(
    kb_id: str,
    file: UploadFile = File(...),
    _user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    raw = await file.read()
    filename = file.filename or "document.txt"
    return await ingest_document(kb_id=kb_id, filename=filename, raw_bytes=raw)


@router.delete("/documents/{doc_id}")
async def delete_document(
    doc_id: str,
    _user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    db = await get_db()
    try:
        async with db.execute("SELECT kb_id, raw_path, parsed_md_path FROM kb_documents WHERE id = ?", (doc_id,)) as cur:
            row = await cur.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="文档不存在")
        kb_id = row["kb_id"]
        await db.execute("DELETE FROM kb_documents WHERE id = ?", (doc_id,))
        await db.commit()
    finally:
        await db.close()

    get_qdrant_store().delete_by_doc(kb_id, doc_id)
    for p in (row["raw_path"], row["parsed_md_path"]):
        if p:
            Path(p).unlink(missing_ok=True)
    return {"ok": True}


@router.get("/documents/{doc_id}/preview")
async def preview_document(
    doc_id: str,
    _user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    db = await get_db()
    try:
        async with db.execute("SELECT * FROM kb_documents WHERE id = ?", (doc_id,)) as cur:
            doc = await cur.fetchone()
        if not doc:
            raise HTTPException(status_code=404, detail="文档不存在")
        async with db.execute(
            "SELECT id, chunk_index, content, char_count FROM kb_chunks WHERE doc_id = ? ORDER BY chunk_index ASC",
            (doc_id,),
        ) as ccur:
            chunks = [dict(r) for r in await ccur.fetchall()]
    finally:
        await db.close()

    md_text = ""
    if doc["parsed_md_path"] and Path(doc["parsed_md_path"]).exists():
        md_text = Path(doc["parsed_md_path"]).read_text(encoding="utf-8", errors="replace")

    return {
        "document": dict(doc),
        "markdown": md_text,
        "chunks": chunks,
    }


@router.get("/collections/{kb_id}/sessions")
async def list_kb_sessions(
    kb_id: str,
    _user: dict[str, Any] = Depends(get_current_user),
) -> list[dict[str, Any]]:
    db = await get_db()
    try:
        async with db.execute(
            "SELECT * FROM kb_sessions WHERE kb_id = ? ORDER BY updated_at DESC",
            (kb_id,),
        ) as cur:
            return [dict(r) for r in await cur.fetchall()]
    finally:
        await db.close()


@router.delete("/sessions/{session_id}")
async def delete_kb_session(
    session_id: str,
    _user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    db = await get_db()
    try:
        await db.execute("DELETE FROM kb_messages WHERE session_id = ?", (session_id,))
        await db.execute("DELETE FROM kb_sessions WHERE id = ?", (session_id,))
        await db.commit()
    finally:
        await db.close()
    return {"ok": True}


@router.get("/collections/{kb_id}/messages")
async def list_kb_messages(
    kb_id: str,
    session_id: str | None = None,
    _user: dict[str, Any] = Depends(get_current_user),
) -> list[dict[str, Any]]:
    db = await get_db()
    try:
        if session_id:
            sql = "SELECT * FROM kb_messages WHERE kb_id = ? AND session_id = ? ORDER BY created_at ASC"
            params: tuple[Any, ...] = (kb_id, session_id)
        else:
            sql = "SELECT * FROM kb_messages WHERE kb_id = ? ORDER BY created_at ASC"
            params = (kb_id,)
        async with db.execute(sql, params) as cur:
            items: list[dict[str, Any]] = []
            for r in await cur.fetchall():
                d = dict(r)
                d["citations"] = json.loads(d["citations_json"]) if d.get("citations_json") else None
                d["trace"] = json.loads(d["trace_json"]) if d.get("trace_json") else None
                items.append(d)
            return items
    finally:
        await db.close()


@router.delete("/collections/{kb_id}/messages")
async def clear_kb_messages(
    kb_id: str,
    _user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    db = await get_db()
    try:
        await db.execute("DELETE FROM kb_messages WHERE kb_id = ?", (kb_id,))
        await db.execute("DELETE FROM kb_sessions WHERE kb_id = ?", (kb_id,))
        await db.commit()
    finally:
        await db.close()
    return {"ok": True}


@router.post("/collections/{kb_id}/chat/stream")
async def kb_chat_stream(
    kb_id: str,
    body: KbChatRequest,
    user: dict[str, Any] = Depends(get_current_user),
) -> StreamingResponse:
    now = utc_now()
    session_id = body.session_id or str(uuid.uuid4())
    title = body.question.strip()[:24] or "新对话"
    u_db = await get_db()
    try:
        async with u_db.execute("SELECT id FROM kb_sessions WHERE id = ?", (session_id,)) as cur:
            exists = await cur.fetchone()
        if not exists:
            await u_db.execute(
                "INSERT INTO kb_sessions (id, kb_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
                (session_id, kb_id, title, now, now),
            )
        else:
            await u_db.execute("UPDATE kb_sessions SET updated_at = ? WHERE id = ?", (now, session_id))
        await u_db.execute(
            "INSERT INTO kb_messages (id, kb_id, session_id, role, content, created_at) VALUES (?, ?, ?, 'user', ?, ?)",
            (str(uuid.uuid4()), kb_id, session_id, body.question, now),
        )
        await u_db.commit()
    finally:
        await u_db.close()

    async def gen() -> AsyncGenerator[str, None]:
        yield _sse("session", {"session_id": session_id, "title": title})
        full_text: list[str] = []
        saved_citations: list[dict[str, Any]] | None = None
        saved_trace: dict[str, Any] | None = None

        async for evt, payload in stream_kb_answer(
            user=user,
            kb_id=kb_id,
            model_id=body.model_id,
            question=body.question,
            history=body.history,
        ):
            if evt == "delta" and payload.get("delta"):
                full_text.append(str(payload["delta"]))
            elif evt == "citations":
                saved_citations = payload.get("citations") or []
            elif evt == "trace":
                saved_trace = payload
            yield _sse(evt, payload)

        content_str = "".join(full_text)
        if content_str or saved_trace:
            a_db = await get_db()
            try:
                await a_db.execute(
                    """
                    INSERT INTO kb_messages (id, kb_id, session_id, role, content, citations_json, trace_json, created_at)
                    VALUES (?, ?, ?, 'assistant', ?, ?, ?, ?)
                    """,
                    (
                        str(uuid.uuid4()),
                        kb_id,
                        session_id,
                        content_str,
                        json.dumps(saved_citations, ensure_ascii=False) if saved_citations else None,
                        json.dumps(saved_trace, ensure_ascii=False) if saved_trace else None,
                        utc_now(),
                    ),
                )
                await a_db.commit()
            finally:
                await a_db.close()

    return StreamingResponse(gen(), media_type="text/event-stream")


@router.get("/settings")
async def get_kb_settings(_user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    settings = await load_kb_settings()
    return {
        "settings": settings,
        "defaults": DEFAULT_KB_SETTINGS,
        "storage": {
            "engine": "Qdrant (本地嵌入式)",
            "qdrant_path": str(get_qdrant_dir()),
            "parsed_md_path": str(get_parsed_md_dir()),
        },
    }


@router.put("/settings")
async def update_kb_settings(
    body: dict[str, Any],
    _user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    updated = await save_kb_settings(body)
    return {"ok": True, "settings": updated}


@router.post("/reindex")
async def reindex_all(_user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    """一键重建全部知识库的 Qdrant 本地向量索引。"""
    settings = await load_kb_settings()
    emb_model = str(settings.get("embedding_model") or "")
    store = get_qdrant_store()

    db = await get_db()
    try:
        async with db.execute("SELECT id FROM kb_collections") as cur:
            kb_ids = [r["id"] for r in await cur.fetchall()]
        reindexed_chunks = 0
        for kb_id in kb_ids:
            async with db.execute(
                """
                SELECT c.id, c.doc_id, c.chunk_index, c.content, d.filename
                FROM kb_chunks c
                JOIN kb_documents d ON d.id = c.doc_id
                WHERE c.kb_id = ?
                """,
                (kb_id,),
            ) as ccur:
                rows = [dict(r) for r in await ccur.fetchall()]
            if not rows:
                store.delete_collection(kb_id)
                continue
            vecs = await compute_embeddings([r["content"] for r in rows], emb_model)
            store.recreate_collection(kb_id, len(vecs[0]))
            points = [
                (
                    r["id"],
                    v,
                    {
                        "kb_id": kb_id,
                        "doc_id": r["doc_id"],
                        "filename": r["filename"],
                        "chunk_index": r["chunk_index"],
                        "content": r["content"],
                    },
                )
                for r, v in zip(rows, vecs)
            ]
            store.upsert_chunks(kb_id, points)
            reindexed_chunks += len(points)
    finally:
        await db.close()

    return {"ok": True, "collections": len(kb_ids), "chunks": reindexed_chunks}
