from __future__ import annotations

import csv
import hashlib
import io
import math
import re
import uuid
from pathlib import Path
from typing import Any

import httpx

from src.apps.knowledge_base.storage import (
    get_parsed_md_dir,
    get_qdrant_store,
    get_raw_files_dir,
    load_kb_settings,
)
from src.storage.database import get_db, utc_now

LOCAL_FALLBACK_DIM = 384


def _local_hash_embed(text: str, dim: int = LOCAL_FALLBACK_DIM) -> list[float]:
    """
    确定性本地稠密向量回退（当用户未在 AI 网关配置独立 Embedding 模型时启用）：
    基于字符 n-gram 与词元哈希投影并做 L2 归一化，兼容中英文语义片段匹配。
    """
    vec = [0.0] * dim
    cleaned = re.sub(r"\s+", " ", text.strip().lower())
    if not cleaned:
        return vec
    tokens: list[str] = re.findall(r"[a-z0-9_]+|[\u4e00-\u9fff]", cleaned)
    # 加入中文 2-gram 提升中文召回
    cjk = re.findall(r"[\u4e00-\u9fff]+", cleaned)
    for seg in cjk:
        for i in range(len(seg) - 1):
            tokens.append(seg[i : i + 2])
    if not tokens:
        tokens = [cleaned]
    for tok in tokens:
        h = hashlib.sha256(tok.encode("utf-8")).digest()
        idx = int.from_bytes(h[:4], "big") % dim
        sign = 1.0 if (h[4] & 1) == 0 else -1.0
        vec[idx] += sign
    norm = math.sqrt(sum(v * v for v in vec)) or 1.0
    return [v / norm for v in vec]


async def compute_embeddings(texts: list[str], embedding_model_id: str = "") -> list[list[float]]:
    """
    优先调用 AI 网关配置的 OpenAI 兼容 Embedding 模型；
    未配置或调用失败时自动降级为本地确定性稠密向量，保证知识库开箱即用。
    """
    if not texts:
        return []
    if embedding_model_id:
        db = await get_db()
        try:
            async with db.execute(
                """
                SELECT m.model_id, p.type AS p_type, p.base_url, k.api_key
                FROM models m
                JOIN providers p ON m.provider_id = p.id
                LEFT JOIN provider_keys k ON k.provider_id = p.id AND k.status != 'invalid'
                WHERE m.id = ? OR m.model_id = ?
                LIMIT 1
                """,
                (embedding_model_id, embedding_model_id),
            ) as cur:
                row = await cur.fetchone()
        finally:
            await db.close()

        if row and row["api_key"]:
            from src.apps.ai_gateway.gateway import DEFAULT_OPENAI_COMPAT_URLS

            base_url = row["base_url"] or DEFAULT_OPENAI_COMPAT_URLS.get(row["p_type"], "")
            if base_url:
                url = f"{str(base_url).rstrip('/')}/embeddings"
                try:
                    async with httpx.AsyncClient(timeout=30.0) as client:
                        resp = await client.post(
                            url,
                            headers={
                                "Authorization": f"Bearer {row['api_key']}",
                                "Content-Type": "application/json",
                            },
                            json={
                                "model": row["model_id"],
                                "input": texts,
                                "encoding_format": "float",
                            },
                        )
                        if resp.status_code == 200:
                            data = resp.json().get("data") or []
                            if len(data) == len(texts):
                                return [item["embedding"] for item in sorted(data, key=lambda x: x["index"])]
                except Exception:
                    pass

    return [_local_hash_embed(t) for t in texts]


def parse_file_to_markdown(filename: str, raw_bytes: bytes) -> str:
    """将 PDF / DOCX / XLSX / CSV / MD / TXT 统一解析为干净的 Markdown 文本。"""
    ext = Path(filename).suffix.lower()

    if ext == ".pdf":
        from pypdf import PdfReader

        reader = PdfReader(io.BytesIO(raw_bytes))
        pages: list[str] = []
        for idx, page in enumerate(reader.pages, start=1):
            txt = (page.extract_text() or "").strip()
            if txt:
                pages.append(f"## Page {idx}\n\n{txt}")
        return "\n\n".join(pages) if pages else "[PDF 未检测到可提取文本层，请在 Phase 2 启用视觉 OCR]"

    if ext == ".docx":
        import docx

        doc = docx.Document(io.BytesIO(raw_bytes))
        parts = [p.text.strip() for p in doc.paragraphs if p.text.strip()]
        for t_idx, table in enumerate(doc.tables, start=1):
            parts.append(f"\n### Table {t_idx}")
            for r_idx, row in enumerate(table.rows):
                cells = [c.text.strip().replace("\n", " ") for c in row.cells]
                parts.append("| " + " | ".join(cells) + " |")
                if r_idx == 0:
                    parts.append("| " + " | ".join(["---"] * len(cells)) + " |")
        return "\n\n".join(parts)

    if ext == ".xlsx":
        import openpyxl

        wb = openpyxl.load_workbook(io.BytesIO(raw_bytes), read_only=True, data_only=True)
        try:
            sections: list[str] = []
            for sname in wb.sheetnames:
                ws = wb[sname]
                rows_md = [f"## Sheet: {sname}"]
                for r_idx, row in enumerate(ws.iter_rows(values_only=True)):
                    vals = ["" if v is None else str(v).replace("\n", " ") for v in row]
                    if not any(vals):
                        continue
                    rows_md.append("| " + " | ".join(vals) + " |")
                    if r_idx == 0:
                        rows_md.append("| " + " | ".join(["---"] * len(vals)) + " |")
                    if r_idx >= 500:
                        rows_md.append("... (表格超过 500 行，已截断)")
                        break
                sections.append("\n".join(rows_md))
            return "\n\n".join(sections)
        finally:
            wb.close()

    if ext == ".csv":
        try:
            text = raw_bytes.decode("utf-8-sig")
        except UnicodeDecodeError:
            text = raw_bytes.decode("gb18030", errors="replace")
        rows_md: list[str] = []
        for r_idx, row in enumerate(csv.reader(io.StringIO(text))):
            rows_md.append("| " + " | ".join(row) + " |")
            if r_idx == 0:
                rows_md.append("| " + " | ".join(["---"] * len(row)) + " |")
            if r_idx >= 500:
                break
        return "\n".join(rows_md)

    try:
        return raw_bytes.decode("utf-8")
    except UnicodeDecodeError:
        return raw_bytes.decode("gb18030", errors="replace")


def chunk_markdown(text: str, chunk_size: int = 600, overlap: int = 100) -> list[str]:
    """按段落优先切分 Markdown，保持语义完整与适度重叠。"""
    cleaned = text.strip()
    if not cleaned:
        return []
    paragraphs = [p.strip() for p in re.split(r"\n{2,}", cleaned) if p.strip()]
    chunks: list[str] = []
    buf = ""
    for para in paragraphs:
        if len(buf) + len(para) + 2 <= chunk_size:
            buf = f"{buf}\n\n{para}".strip()
        else:
            if buf:
                chunks.append(buf)
            if len(para) <= chunk_size:
                tail = buf[-overlap:] if overlap and buf else ""
                buf = f"{tail}\n{para}".strip() if tail else para
            else:
                # 超长段落按固定窗口切分
                step = max(1, chunk_size - overlap)
                for i in range(0, len(para), step):
                    piece = para[i : i + chunk_size].strip()
                    if piece:
                        chunks.append(piece)
                buf = ""
    if buf:
        chunks.append(buf)
    return chunks


async def ingest_document(kb_id: str, filename: str, raw_bytes: bytes) -> dict[str, Any]:
    """保存原文件 → 解析为 Markdown → 分块写 SQLite → 向量化写入 Qdrant 本地嵌入式。"""
    doc_id = str(uuid.uuid4())
    now = utc_now()
    ext = Path(filename).suffix.lower().lstrip(".") or "txt"

    raw_path = get_raw_files_dir() / f"{doc_id}_{Path(filename).name}"
    raw_path.write_bytes(raw_bytes)

    parsed_md = parse_file_to_markdown(filename, raw_bytes)
    md_path = get_parsed_md_dir() / f"{doc_id}.md"
    md_path.write_text(parsed_md, encoding="utf-8")

    chunks = chunk_markdown(parsed_md)
    settings = await load_kb_settings()
    vectors = await compute_embeddings(chunks, str(settings.get("embedding_model") or ""))

    db = await get_db()
    qdrant_points: list[tuple[str, list[float], dict[str, Any]]] = []
    try:
        await db.execute(
            """
            INSERT INTO kb_documents (
                id, kb_id, filename, file_type, file_size,
                raw_path, parsed_md_path, chunk_count, status, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ready', ?)
            """,
            (doc_id, kb_id, filename, ext, len(raw_bytes), str(raw_path), str(md_path), len(chunks), now),
        )
        for idx, (content, vec) in enumerate(zip(chunks, vectors), start=1):
            chunk_id = str(uuid.uuid4())
            await db.execute(
                """
                INSERT INTO kb_chunks (id, kb_id, doc_id, chunk_index, content, char_count, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (chunk_id, kb_id, doc_id, idx, content, len(content), now),
            )
            qdrant_points.append(
                (
                    chunk_id,
                    vec,
                    {
                        "kb_id": kb_id,
                        "doc_id": doc_id,
                        "filename": filename,
                        "chunk_index": idx,
                        "content": content,
                    },
                )
            )
        await db.execute("UPDATE kb_collections SET updated_at = ? WHERE id = ?", (now, kb_id))
        await db.commit()
    finally:
        await db.close()

    if qdrant_points:
        get_qdrant_store().upsert_chunks(kb_id, qdrant_points)

    return {
        "id": doc_id,
        "kb_id": kb_id,
        "filename": filename,
        "file_type": ext,
        "file_size": len(raw_bytes),
        "chunk_count": len(chunks),
        "status": "ready",
        "created_at": now,
    }
