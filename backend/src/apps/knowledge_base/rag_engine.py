from __future__ import annotations

import json
import re
import time
from collections.abc import AsyncGenerator
from typing import Any

from src.apps.ai_gateway import stream_chat_with_failover
from src.apps.knowledge_base.ingest import compute_embeddings
from src.apps.knowledge_base.storage import get_qdrant_store, load_kb_settings
from src.storage.database import get_db

_GREETING_RE = re.compile(
    r"^(你好|您好|hi|hello|hey|早上好|下午好|晚上好|你是谁|介绍一下你自己|在吗)[\s!！?？。.]*$",
    re.IGNORECASE,
)


def _tokenize_for_bm25(text: str) -> list[str]:
    lower = text.lower()
    tokens = re.findall(r"[a-z0-9_]+|[\u4e00-\u9fff]", lower)
    # 补充中文 2-gram，显著提升「南模中学」「周测」等专有名词召回精度
    for seg in re.findall(r"[\u4e00-\u9fff]+", lower):
        for i in range(len(seg) - 1):
            tokens.append(seg[i : i + 2])
    return tokens or [lower]


async def hybrid_search(
    kb_id: str,
    query: str,
    top_k: int = 10,
    rerank_top_n: int = 5,
    embedding_model: str = "",
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """
    混合文本检索：Qdrant 稠密向量检索 + BM25 关键词检索 → RRF（Reciprocal Rank Fusion）融合。
    """
    t0 = time.perf_counter()
    q_vecs = await compute_embeddings([query], embedding_model)
    vec_hits = get_qdrant_store().search(kb_id, q_vecs[0], top_k=top_k) if q_vecs else []

    # 加载当前知识库所有 chunk 构建轻量 BM25 召回
    db = await get_db()
    try:
        async with db.execute(
            """
            SELECT c.id, c.doc_id, c.chunk_index, c.content, d.filename
            FROM kb_chunks c
            JOIN kb_documents d ON d.id = c.doc_id
            WHERE c.kb_id = ?
            """,
            (kb_id,),
        ) as cur:
            all_rows = [dict(r) for r in await cur.fetchall()]
    finally:
        await db.close()

    bm25_hits: list[dict[str, Any]] = []
    if all_rows:
        # 将文件名（加权重复 3 次）与正文合并参与 BM25，解决试卷/文档标题仅出现在文件名中的召回盲区
        corpus = [_tokenize_for_bm25(f"{r['filename']} {r['filename']} {r['filename']}\n{r['content']}") for r in all_rows]
        q_tokens = _tokenize_for_bm25(query)
        try:
            from rank_bm25 import BM25Okapi

            bm25 = BM25Okapi(corpus)
            scores = bm25.get_scores(q_tokens)
        except ImportError:
            q_set = set(q_tokens)
            scores = [float(sum(1 for t in doc_toks if t in q_set)) for doc_toks in corpus]
        ranked_idx = sorted(range(len(all_rows)), key=lambda i: scores[i], reverse=True)[:top_k]
        for idx in ranked_idx:
            if scores[idx] <= 0:
                continue
            r = all_rows[idx]
            bm25_hits.append(
                {
                    "chunk_id": r["id"],
                    "doc_id": r["doc_id"],
                    "filename": r["filename"],
                    "chunk_index": r["chunk_index"],
                    "content": r["content"],
                    "score": float(scores[idx]),
                }
            )

    # RRF 融合（k = 60）+ 文件名专有词直接命中加权
    q_bigrams = {t for t in _tokenize_for_bm25(query) if len(t) >= 2}
    rrf_scores: dict[str, float] = {}
    chunk_map: dict[str, dict[str, Any]] = {}
    for rank, item in enumerate(vec_hits, start=1):
        cid = item["chunk_id"]
        rrf_scores[cid] = rrf_scores.get(cid, 0.0) + 1.0 / (60 + rank)
        chunk_map[cid] = item
    for rank, item in enumerate(bm25_hits, start=1):
        cid = item["chunk_id"]
        rrf_scores[cid] = rrf_scores.get(cid, 0.0) + 1.0 / (60 + rank)
        chunk_map.setdefault(cid, item)

    for cid, item in chunk_map.items():
        fname_l = item["filename"].lower()
        fname_hits = sum(1 for bg in q_bigrams if bg in fname_l)
        if fname_hits > 0:
            rrf_scores[cid] += 0.03 * fname_hits

    fused_ids = sorted(rrf_scores.keys(), key=lambda cid: rrf_scores[cid], reverse=True)[:rerank_top_n]
    final_hits: list[dict[str, Any]] = []
    for idx, cid in enumerate(fused_ids, start=1):
        item = dict(chunk_map[cid])
        item["citation_index"] = idx
        item["rrf_score"] = round(rrf_scores[cid], 4)
        final_hits.append(item)

    elapsed_ms = int((time.perf_counter() - t0) * 1000)
    stats = {
        "vector_hits": len(vec_hits),
        "bm25_hits": len(bm25_hits),
        "fused_count": len(final_hits),
        "elapsed_ms": elapsed_ms,
    }
    return final_hits, stats


async def stream_kb_answer(
    user: dict[str, Any],
    kb_id: str,
    model_id: str,
    question: str,
    history: list[dict[str, str]] | None = None,
) -> AsyncGenerator[tuple[str, dict[str, Any]], None]:
    """
    知识库 RAG 流式问答管线：
    1. 意图路由（直答 vs 知识库混合检索）
    2. 混合文本检索（Qdrant + BM25 RRF）
    3. 上下文整合 + 大模型流式生成（带 [1][2] 引用角标）
    4. 输出完整 trace（供前端探索链路图谱与链路 JSON 使用）
    """
    t_total = time.perf_counter()
    settings = await load_kb_settings()

    # 查找模型与 Provider
    db = await get_db()
    try:
        async with db.execute(
            """
            SELECT m.*, p.id AS p_id, p.name AS p_name, p.type AS p_type, p.base_url AS p_base_url
            FROM models m
            JOIN providers p ON m.provider_id = p.id
            WHERE (m.id = ? OR m.model_id = ? OR m.alias = ?) AND m.enabled = 1 AND p.enabled = 1
            LIMIT 1
            """,
            (model_id, model_id, model_id),
        ) as cur:
            row = await cur.fetchone()
    finally:
        await db.close()

    if not row:
        yield ("error", {"message": f"模型 `{model_id}` 不存在或未启用"})
        return

    model_dict = dict(row)
    provider_dict = {
        "id": row["p_id"],
        "name": row["p_name"],
        "type": row["p_type"],
        "base_url": row["p_base_url"],
    }

    # 1. 意图路由
    t_route = time.perf_counter()
    is_direct = bool(_GREETING_RE.match(question.strip()))
    route_name = "direct" if is_direct else "hybrid_text"
    route_ms = int((time.perf_counter() - t_route) * 1000)

    citations: list[dict[str, Any]] = []
    retrieve_stats: dict[str, Any] = {"vector_hits": 0, "bm25_hits": 0, "fused_count": 0, "elapsed_ms": 0}

    messages: list[dict[str, Any]] = []
    if is_direct:
        messages.append({"role": "system", "content": str(settings["prompt_direct"])})
    else:
        citations, retrieve_stats = await hybrid_search(
            kb_id=kb_id,
            query=question,
            top_k=int(settings.get("vector_top_k") or 10),
            rerank_top_n=int(settings.get("rerank_top_n") or 5),
            embedding_model=str(settings.get("embedding_model") or ""),
        )
        yield ("citations", {"citations": citations})

        if citations:
            ctx_blocks = [
                f"[{c['citation_index']}] 来源：{c['filename']} (分块 #{c['chunk_index']})\n{c['content']}"
                for c in citations
            ]
            ctx_text = "\n\n---\n\n".join(ctx_blocks)
        else:
            ctx_text = "（当前知识库未检索到相关原文片段）"

        citation_rule_reminder = (
            "（注意：一段内容或连续同源条目只在该段末尾标注 1 个索引角标如 [1]，"
            "除非切换为其他来源索引才换新角标，不要每句话都加角标，也不要在回答末尾单独罗列参考文献列表。）"
        )
        sys_prompt = f"{settings['prompt_qa']}\n{citation_rule_reminder}\n\n=== 检索到的知识库原文 ===\n{ctx_text}"
        messages.append({"role": "system", "content": sys_prompt})

    for h in (history or [])[-6:]:
        if h.get("role") in ("user", "assistant") and h.get("content"):
            messages.append({"role": h["role"], "content": h["content"]})
    messages.append({"role": "user", "content": question})

    # 2.5 可选 Rerank 二次精排
    rerank_model = str(settings.get("text_rerank_model") or "").strip()
    rerank_activated = False
    rerank_ms = 0
    if not is_direct and rerank_model and citations:
        t_rk = time.perf_counter()
        db_rk = await get_db()
        try:
            async with db_rk.execute(
                """
                SELECT m.model_id, p.type AS p_type, p.base_url, k.api_key, m.dedicated_api_key
                FROM models m
                JOIN providers p ON m.provider_id = p.id
                LEFT JOIN provider_keys k ON k.provider_id = p.id AND k.status != 'invalid'
                WHERE m.id = ? OR m.model_id = ?
                LIMIT 1
                """,
                (rerank_model, rerank_model),
            ) as rcur:
                rk_row = await rcur.fetchone()
        finally:
            await db_rk.close()

        if rk_row:
            import httpx
            from src.apps.ai_gateway.gateway import DEFAULT_OPENAI_COMPAT_URLS

            rk_key = (rk_row["dedicated_api_key"] or rk_row["api_key"] or "").strip()
            rk_base = rk_row["base_url"] or DEFAULT_OPENAI_COMPAT_URLS.get(rk_row["p_type"], "")
            if rk_key and rk_base:
                try:
                    async with httpx.AsyncClient(timeout=15.0) as client:
                        resp = await client.post(
                            f"{str(rk_base).rstrip('/')}/rerank",
                            headers={"Authorization": f"Bearer {rk_key}", "Content-Type": "application/json"},
                            json={
                                "model": rk_row["model_id"],
                                "query": question,
                                "documents": [{"text": c["content"]} for c in citations],
                                "top_n": int(settings.get("rerank_top_n") or 5),
                            },
                        )
                        if resp.status_code == 200:
                            results = resp.json().get("results") or []
                            if results:
                                reordered = []
                                for new_idx, item in enumerate(results, start=1):
                                    orig = citations[int(item["index"])]
                                    reordered.append(
                                        {**orig, "citation_index": new_idx, "rerank_score": float(item.get("relevance_score", 0.0))}
                                    )
                                citations = reordered
                                rerank_activated = True
                except Exception:
                    pass
        rerank_ms = int((time.perf_counter() - t_rk) * 1000)

    # 3. 大模型流式生成
    t_gen = time.perf_counter()
    async for evt, payload in stream_chat_with_failover(
        user=user,
        model_row=model_dict,
        provider_row=provider_dict,
        messages=messages,
    ):
        if evt in ("delta", "thinking", "error"):
            yield (evt, payload)
    gen_ms = int((time.perf_counter() - t_gen) * 1000)
    total_ms = int((time.perf_counter() - t_total) * 1000)

    trace = {
        "total_ms": total_ms,
        "route": {
            "decision": route_name,
            "rewritten_query": question,
            "elapsed_ms": route_ms,
        },
        "branches": {
            "direct": {"activated": is_direct},
            "hybrid_text": {
                "activated": not is_direct,
                "vector_hits": retrieve_stats["vector_hits"],
                "bm25_hits": retrieve_stats["bm25_hits"],
                "fused_count": retrieve_stats["fused_count"],
                "elapsed_ms": retrieve_stats["elapsed_ms"],
            },
            "text_to_sql": {"activated": False, "note": "Phase 2"},
            "image_search": {"activated": False, "note": "Phase 2"},
        },
        "rerank": {
            "activated": rerank_activated,
            "model": rerank_model or "关闭",
            "elapsed_ms": rerank_ms,
        },
        "generation": {
            "model": model_dict["model_id"],
            "elapsed_ms": gen_ms,
        },
        "citations": [
            {
                "index": c["citation_index"],
                "doc_id": c["doc_id"],
                "filename": c["filename"],
                "chunk_index": c["chunk_index"],
                "rrf_score": c["rrf_score"],
            }
            for c in citations
        ],
    }
    yield ("trace", trace)
    yield ("done", {"total_ms": total_ms})
