from __future__ import annotations

import asyncio
from pathlib import Path

import pytest

from src.apps.knowledge_base.ingest import chunk_markdown, ingest_document
from src.apps.knowledge_base.rag_engine import hybrid_search
from src.apps.knowledge_base.storage import get_qdrant_store, init_kb_db
from src.storage.database import get_db, init_db, utc_now


@pytest.fixture(autouse=True)
def _isolate_env(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    monkeypatch.setenv("APPDATA", str(tmp_path / "appdata"))
    get_qdrant_store().close()


def test_chunk_markdown() -> None:
    text = "第一段关于量子计算的基础概念。\n\n" + ("第二段" * 200)
    chunks = chunk_markdown(text, chunk_size=200, overlap=30)
    assert len(chunks) >= 3
    assert "量子计算" in chunks[0]


def test_qdrant_ingest_and_hybrid_search() -> None:
    async def _run() -> None:
        await init_db()
        await init_kb_db()
        kb_id = "test-kb-001"
        now = utc_now()
        db = await get_db()
        try:
            await db.execute(
                "INSERT INTO kb_collections (id, name, description, created_at, updated_at) VALUES (?, ?, '', ?, ?)",
                (kb_id, "测试知识库", now, now),
            )
            await db.commit()
        finally:
            await db.close()

        sample_md = (
            "# 拾光文创 AI 改造计划\n\n"
            "项目总预算 180 万元，预计 11.5 个月收回成本，三年累计 ROI 达 248%。\n\n"
            "## 核心团队\n\n"
            "项目总负责人为总经理，技术负责人负责 Qdrant 本地向量库与 RAG 架构落地。"
        ).encode("utf-8")

        doc = await ingest_document(kb_id, "plan.md", sample_md)
        assert doc["chunk_count"] >= 1

        hits, stats = await hybrid_search(kb_id, "总预算和 ROI 是多少", top_k=5, rerank_top_n=3)
        assert stats["vector_hits"] >= 1
        assert stats["bm25_hits"] >= 1
        assert len(hits) >= 1
        assert "180 万元" in hits[0]["content"]

    try:
        asyncio.run(_run())
    finally:
        get_qdrant_store().close()
