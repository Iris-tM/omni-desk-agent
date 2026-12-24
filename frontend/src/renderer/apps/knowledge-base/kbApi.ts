import { getToken } from '../../services/api';

const API_BASE = 'http://127.0.0.1:8765';

export interface KbSession {
  id: string;
  kb_id: string;
  title: string;
  created_at: string;
  updated_at: string;
}

export interface KbCollection {
  id: string;
  name: string;
  description: string;
  doc_count: number;
  created_at: string;
  updated_at: string;
}

export interface KbDocument {
  id: string;
  kb_id: string;
  filename: string;
  file_type: string;
  file_size: number;
  chunk_count: number;
  status: string;
  created_at: string;
}

export interface KbChunk {
  id: string;
  chunk_index: number;
  content: string;
  char_count: number;
}

export interface KbPreviewData {
  document: KbDocument;
  markdown: string;
  chunks: KbChunk[];
}

export interface KbCitation {
  citation_index: number;
  doc_id: string;
  filename: string;
  chunk_index: number;
  content: string;
  rrf_score: number;
}

export interface KbTrace {
  total_ms: number;
  route: { decision: string; rewritten_query: string; elapsed_ms: number };
  branches: {
    direct: { activated: boolean };
    hybrid_text: {
      activated: boolean;
      vector_hits: number;
      bm25_hits: number;
      fused_count: number;
      elapsed_ms: number;
    };
    text_to_sql: { activated: boolean; note?: string };
    image_search: { activated: boolean; note?: string };
  };
  rerank: { activated: boolean; model: string; elapsed_ms: number };
  generation: { model: string; elapsed_ms: number };
  citations: Array<{ index: number; doc_id: string; filename: string; chunk_index: number; rrf_score: number }>;
}

export interface KbSettingsResponse {
  settings: Record<string, unknown>;
  defaults: Record<string, unknown>;
  storage: {
    engine: string;
    qdrant_path: string;
    parsed_md_path: string;
  };
}

function authHeaders(): Record<string, string> {
  const token = getToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export const kbApi = {
  async listCollections(): Promise<KbCollection[]> {
    const resp = await fetch(`${API_BASE}/api/kb/collections`, { headers: authHeaders() });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return (await resp.json()) as KbCollection[];
  },

  async createCollection(name: string, description = ''): Promise<KbCollection> {
    const resp = await fetch(`${API_BASE}/api/kb/collections`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ name, description }),
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return (await resp.json()) as KbCollection;
  },

  async deleteCollection(kbId: string): Promise<void> {
    const resp = await fetch(`${API_BASE}/api/kb/collections/${encodeURIComponent(kbId)}`, {
      method: 'DELETE',
      headers: authHeaders(),
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  },

  async listDocuments(kbId: string): Promise<KbDocument[]> {
    const resp = await fetch(`${API_BASE}/api/kb/collections/${encodeURIComponent(kbId)}/documents`, {
      headers: authHeaders(),
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return (await resp.json()) as KbDocument[];
  },

  async uploadDocument(kbId: string, file: File): Promise<KbDocument> {
    const form = new FormData();
    form.append('file', file);
    const resp = await fetch(`${API_BASE}/api/kb/collections/${encodeURIComponent(kbId)}/documents`, {
      method: 'POST',
      headers: authHeaders(),
      body: form,
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return (await resp.json()) as KbDocument;
  },

  async deleteDocument(docId: string): Promise<void> {
    const resp = await fetch(`${API_BASE}/api/kb/documents/${encodeURIComponent(docId)}`, {
      method: 'DELETE',
      headers: authHeaders(),
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  },

  async previewDocument(docId: string): Promise<KbPreviewData> {
    const resp = await fetch(`${API_BASE}/api/kb/documents/${encodeURIComponent(docId)}/preview`, {
      headers: authHeaders(),
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return (await resp.json()) as KbPreviewData;
  },

  async getSettings(): Promise<KbSettingsResponse> {
    const resp = await fetch(`${API_BASE}/api/kb/settings`, { headers: authHeaders() });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return (await resp.json()) as KbSettingsResponse;
  },

  async updateSettings(updates: Record<string, unknown>): Promise<Record<string, unknown>> {
    const resp = await fetch(`${API_BASE}/api/kb/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify(updates),
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = (await resp.json()) as { settings: Record<string, unknown> };
    return data.settings;
  },

  async reindexAll(): Promise<{ collections: number; chunks: number }> {
    const resp = await fetch(`${API_BASE}/api/kb/reindex`, {
      method: 'POST',
      headers: authHeaders(),
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return (await resp.json()) as { collections: number; chunks: number };
  },

  async listSessions(kbId: string): Promise<KbSession[]> {
    const resp = await fetch(`${API_BASE}/api/kb/collections/${encodeURIComponent(kbId)}/sessions`, {
      headers: authHeaders(),
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return (await resp.json()) as KbSession[];
  },

  async deleteSession(sessionId: string): Promise<void> {
    const resp = await fetch(`${API_BASE}/api/kb/sessions/${encodeURIComponent(sessionId)}`, {
      method: 'DELETE',
      headers: authHeaders(),
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  },

  async listMessages(kbId: string, sessionId?: string): Promise<
    Array<{
      id: string;
      role: 'user' | 'assistant';
      content: string;
      citations?: KbCitation[] | null;
      trace?: KbTrace | null;
    }>
  > {
    const qs = sessionId ? `?session_id=${encodeURIComponent(sessionId)}` : '';
    const resp = await fetch(`${API_BASE}/api/kb/collections/${encodeURIComponent(kbId)}/messages${qs}`, {
      headers: authHeaders(),
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return (await resp.json()) as Array<{
      id: string;
      role: 'user' | 'assistant';
      content: string;
      citations?: KbCitation[] | null;
      trace?: KbTrace | null;
    }>;
  },

  async clearMessages(kbId: string): Promise<void> {
    const resp = await fetch(`${API_BASE}/api/kb/collections/${encodeURIComponent(kbId)}/messages`, {
      method: 'DELETE',
      headers: authHeaders(),
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  },

  async streamChat(
    kbId: string,
    modelId: string,
    question: string,
    history: Array<{ role: string; content: string }>,
    callbacks: {
      onSession?: (sessionId: string, title: string) => void;
      onDelta?: (delta: string) => void;
      onCitations?: (citations: KbCitation[]) => void;
      onTrace?: (trace: KbTrace) => void;
      onError?: (msg: string) => void;
      onDone?: () => void;
    },
    sessionId?: string | null
  ): Promise<void> {
    const resp = await fetch(`${API_BASE}/api/kb/collections/${encodeURIComponent(kbId)}/chat/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ model_id: modelId, question, session_id: sessionId || null, history }),
    });
    if (!resp.ok || !resp.body) {
      callbacks.onError?.(`HTTP ${resp.status}`);
      return;
    }
    const reader = resp.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let currentEvent = 'delta';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line) continue;
        if (line.startsWith('event:')) {
          currentEvent = line.slice(6).trim();
        } else if (line.startsWith('data:')) {
          try {
            const payload = JSON.parse(line.slice(5).trim());
            if (currentEvent === 'session' && payload.session_id) callbacks.onSession?.(payload.session_id, payload.title || '');
            else if (currentEvent === 'delta' && payload.delta) callbacks.onDelta?.(payload.delta);
            else if (currentEvent === 'citations') callbacks.onCitations?.(payload.citations ?? []);
            else if (currentEvent === 'trace') callbacks.onTrace?.(payload as KbTrace);
            else if (currentEvent === 'error') callbacks.onError?.(payload.message || '请求失败');
            else if (currentEvent === 'done') callbacks.onDone?.();
          } catch {
            // ignore
          }
        }
      }
    }
    callbacks.onDone?.();
  },
};
