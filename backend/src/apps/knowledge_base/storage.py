from __future__ import annotations

import json
import logging
import os
from pathlib import Path
from typing import Any

from src.apps.knowledge_base.defaults import DEFAULT_KB_SETTINGS, LEGACY_PROMPT_QA_VALUES
from src.storage.database import get_db

logger = logging.getLogger("desktop_agent")

_KB_SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS kb_collections (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS kb_documents (
    id TEXT PRIMARY KEY,
    kb_id TEXT NOT NULL,
    filename TEXT NOT NULL,
    file_type TEXT NOT NULL,
    file_size INTEGER NOT NULL DEFAULT 0,
    raw_path TEXT NOT NULL DEFAULT '',
    parsed_md_path TEXT NOT NULL DEFAULT '',
    chunk_count INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'ready',
    error_message TEXT,
    created_at TEXT NOT NULL,
    FOREIGN KEY (kb_id) REFERENCES kb_collections(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS kb_chunks (
    id TEXT PRIMARY KEY,
    kb_id TEXT NOT NULL,
    doc_id TEXT NOT NULL,
    chunk_index INTEGER NOT NULL,
    content TEXT NOT NULL,
    char_count INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    FOREIGN KEY (doc_id) REFERENCES kb_documents(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS kb_settings (
    key TEXT PRIMARY KEY,
    value_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS kb_sessions (
    id TEXT PRIMARY KEY,
    kb_id TEXT NOT NULL,
    title TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (kb_id) REFERENCES kb_collections(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS kb_messages (
    id TEXT PRIMARY KEY,
    kb_id TEXT NOT NULL,
    session_id TEXT,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    citations_json TEXT,
    trace_json TEXT,
    created_at TEXT NOT NULL,
    FOREIGN KEY (kb_id) REFERENCES kb_collections(id) ON DELETE CASCADE
);
"""


def get_kb_root_dir() -> Path:
    if os.name == "nt":
        base = Path(os.getenv("APPDATA", Path.home() / "AppData" / "Roaming"))
    else:
        base = Path.home() / ".local" / "share"
    root = base / "DesktopAgent" / "knowledge_base"
    root.mkdir(parents=True, exist_ok=True)
    return root


def get_qdrant_dir() -> Path:
    d = get_kb_root_dir() / "qdrant"
    d.mkdir(parents=True, exist_ok=True)
    return d


def get_parsed_md_dir() -> Path:
    d = get_kb_root_dir() / "parsed_md"
    d.mkdir(parents=True, exist_ok=True)
    return d


def get_raw_files_dir() -> Path:
    d = get_kb_root_dir() / "raw_files"
    d.mkdir(parents=True, exist_ok=True)
    return d


async def init_kb_db() -> None:
    db = await get_db()
    try:
        await db.executescript(_KB_SCHEMA_SQL)
        async with db.execute("PRAGMA table_info(kb_messages)") as cur:
            cols = {r[1] for r in await cur.fetchall()}
        if "session_id" not in cols:
            await db.execute("ALTER TABLE kb_messages ADD COLUMN session_id TEXT")
        await db.commit()
    finally:
        await db.close()


async def load_kb_settings() -> dict[str, Any]:
    merged = dict(DEFAULT_KB_SETTINGS)
    needs_upgrade_qa = False
    db = await get_db()
    try:
        async with db.execute("SELECT key, value_json FROM kb_settings") as cur:
            for row in await cur.fetchall():
                try:
                    val = json.loads(row["value_json"])
                    if row["key"] == "prompt_qa" and isinstance(val, str) and val.strip() in LEGACY_PROMPT_QA_VALUES:
                        val = DEFAULT_KB_SETTINGS["prompt_qa"]
                        needs_upgrade_qa = True
                    merged[row["key"]] = val
                except json.JSONDecodeError:
                    pass
        if needs_upgrade_qa:
            await db.execute(
                "UPDATE kb_settings SET value_json = ? WHERE key = 'prompt_qa'",
                (json.dumps(DEFAULT_KB_SETTINGS["prompt_qa"], ensure_ascii=False),),
            )
            await db.commit()
    finally:
        await db.close()
    return merged


async def save_kb_settings(updates: dict[str, Any]) -> dict[str, Any]:
    db = await get_db()
    try:
        for k, v in updates.items():
            if k not in DEFAULT_KB_SETTINGS:
                continue
            await db.execute(
                "INSERT INTO kb_settings (key, value_json) VALUES (?, ?) "
                "ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json",
                (k, json.dumps(v, ensure_ascii=False)),
            )
        await db.commit()
    finally:
        await db.close()
    return await load_kb_settings()


class LocalQdrantStore:
    """Qdrant 本地嵌入式向量库封装（数据持久化在 AppData/DesktopAgent/knowledge_base/qdrant）。"""

    def __init__(self) -> None:
        self._client: Any = None
        self._path: Path | None = None

    def _get_client(self) -> Any:
        target_dir = get_qdrant_dir()
        if self._client is not None and self._path == target_dir:
            return self._client
        from qdrant_client import QdrantClient

        self._client = QdrantClient(path=str(target_dir))
        self._path = target_dir
        return self._client

    def close(self) -> None:
        if self._client is not None:
            try:
                self._client.close()
            except Exception:
                pass
            self._client = None
            self._path = None

    @staticmethod
    def _collection_name(kb_id: str) -> str:
        return f"kb_{kb_id.replace('-', '_')}"

    def ensure_collection(self, kb_id: str, vector_size: int) -> None:
        from qdrant_client.models import Distance, VectorParams

        client = self._get_client()
        cname = self._collection_name(kb_id)
        if not client.collection_exists(cname):
            client.create_collection(
                collection_name=cname,
                vectors_config=VectorParams(size=vector_size, distance=Distance.COSINE),
            )

    def recreate_collection(self, kb_id: str, vector_size: int) -> None:
        from qdrant_client.models import Distance, VectorParams

        client = self._get_client()
        cname = self._collection_name(kb_id)
        if client.collection_exists(cname):
            client.delete_collection(cname)
        client.create_collection(
            collection_name=cname,
            vectors_config=VectorParams(size=vector_size, distance=Distance.COSINE),
        )

    def delete_collection(self, kb_id: str) -> None:
        client = self._get_client()
        cname = self._collection_name(kb_id)
        if client.collection_exists(cname):
            client.delete_collection(cname)

    def upsert_chunks(
        self,
        kb_id: str,
        points: list[tuple[str, list[float], dict[str, Any]]],
    ) -> None:
        if not points:
            return
        from qdrant_client.models import PointStruct

        vector_size = len(points[0][1])
        self.ensure_collection(kb_id, vector_size)
        client = self._get_client()
        cname = self._collection_name(kb_id)
        structs = [
            PointStruct(id=pid, vector=vec, payload=payload)
            for pid, vec, payload in points
        ]
        client.upsert(collection_name=cname, points=structs)

    def delete_by_doc(self, kb_id: str, doc_id: str) -> None:
        from qdrant_client.models import FieldCondition, Filter, MatchValue

        client = self._get_client()
        cname = self._collection_name(kb_id)
        if not client.collection_exists(cname):
            return
        client.delete(
            collection_name=cname,
            points_selector=Filter(
                must=[FieldCondition(key="doc_id", match=MatchValue(value=doc_id))]
            ),
        )

    def search(self, kb_id: str, query_vector: list[float], top_k: int = 10) -> list[dict[str, Any]]:
        client = self._get_client()
        cname = self._collection_name(kb_id)
        if not client.collection_exists(cname):
            return []
        res = client.query_points(
            collection_name=cname,
            query=query_vector,
            limit=top_k,
        )
        hits: list[dict[str, Any]] = []
        for pt in res.points:
            payload = dict(pt.payload or {})
            hits.append(
                {
                    "chunk_id": str(pt.id),
                    "score": float(pt.score),
                    "doc_id": str(payload.get("doc_id", "")),
                    "filename": str(payload.get("filename", "")),
                    "chunk_index": int(payload.get("chunk_index", 0)),
                    "content": str(payload.get("content", "")),
                }
            )
        return hits


_qdrant_store = LocalQdrantStore()


def get_qdrant_store() -> LocalQdrantStore:
    return _qdrant_store
