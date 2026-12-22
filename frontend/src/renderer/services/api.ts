const API_BASE = import.meta.env.VITE_API_BASE || 'http://127.0.0.1:8765';
const TOKEN_KEY = 'desktop-agent-token';

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY) || sessionStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string | null, remember = true): void {
  localStorage.removeItem(TOKEN_KEY);
  sessionStorage.removeItem(TOKEN_KEY);
  if (token) {
    if (remember) {
      localStorage.setItem(TOKEN_KEY, token);
    } else {
      sessionStorage.setItem(TOKEN_KEY, token);
    }
  }
}

export interface ApiUserKey {
  id: string;
  name: string;
  api_key: string;
  api_key_masked: string;
  enabled: boolean;
}

export interface ApiUser {
  id: string;
  username: string;
  role: 'admin' | 'standard' | 'video' | 'vip' | string;
  allowed_capabilities: string[];
  allowed_models?: string[];
  rpm_limit?: number;
  max_concurrency: number;
  balance?: number;
  total_spent?: number;
  is_vip: boolean;
  enabled?: boolean;
  api_keys?: ApiUserKey[];
}

export interface ApiOverview {
  today_calls: number;
  today_cost: number;
  today_input_tokens: number;
  today_output_tokens: number;
  avg_tokens_per_sec: number;
  avg_ttft_ms: number;
  trend: { label: string; calls: number; tokens: number }[];
  top_users: { username: string; calls: number; tokens: number; cost: number; ratio: number }[];
  logs: {
    id: string;
    created_at: string;
    username: string;
    exposed_alias: string;
    real_model: string;
    input_tokens: number;
    output_tokens: number;
    ttft_ms: number;
    latency_ms: number;
    tokens_per_sec: number;
    cost: number;
    status_code: number;
  }[];
  logs_total?: number;
  log_page?: number;
  log_page_size?: number;
  max_logs?: number;
}

export interface ApiLogDetail {
  id: string;
  created_at: string;
  username: string;
  exposed_alias: string;
  real_model: string;
  status_code: number;
  input_tokens: number;
  output_tokens: number;
  ttft_ms: number;
  latency_ms: number;
  cost: number;
  dispatch_params_json: string;
  request_json: string;
  response_json: string;
}

export interface ApiProviderKey {
  id: string;
  api_key_masked: string;
  weight: number;
  max_concurrency: number;
  status: string;
}

export interface ApiProvider {
  id: string;
  name: string;
  type: string;
  base_url: string | null;
  enabled: boolean;
  keys: ApiProviderKey[];
}

export interface ApiModel {
  id: string;
  provider_id: string;
  provider_name: string;
  provider_type: string;
  provider_base_url?: string | null;
  alias?: string;
  model_id: string;
  display_name: string;
  capability: string;
  capabilities?: string[];
  input_price_per_m?: number;
  output_price_per_m?: number;
  system_prompt?: string | null;
  supports_thinking: boolean;
  is_default: boolean;
  enabled: boolean;
  health_status?: 'ok' | 'rate_limited' | 'error' | 'unavailable';
  health_reason?: string;
}

export interface ApiConversation {
  id: string;
  user_id: string;
  title: string;
  model_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface ApiMessage {
  id: string;
  conversation_id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  thinking?: string | null;
  tool_steps?: Array<{
    id: string;
    toolName: string;
    arguments: Record<string, unknown>;
    status: 'running' | 'success' | 'error' | 'denied' | 'loop_blocked';
    output?: string;
    durationMs?: number;
    spillPath?: string | null;
  }> | null;
  model_id?: string | null;
  created_at: string;
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(init.headers as Record<string, string> | undefined),
  };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const resp = await fetch(`${API_BASE}${path}`, { ...init, headers });
  if (!resp.ok) {
    let detail = `HTTP ${resp.status}`;
    try {
      const errBody = await resp.json();
      if (errBody?.detail) detail = String(errBody.detail);
    } catch {
      // ignore parse error
    }
    throw new Error(detail);
  }
  return resp.json() as Promise<T>;
}

export const api = {
  health: () => request<{ status: string }>('/health'),

  login: (username: string, password: string) =>
    request<{ access_token: string; user: ApiUser }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }),

  getMe: () => request<ApiUser>('/api/auth/me'),

  // Overview & Logs
  getOverview: (range: 'day' | 'week' | 'month' = 'day', logPage = 1, logPageSize = 20) =>
    request<ApiOverview>(
      `/api/gateway/overview?range=${range}&log_page=${logPage}&log_page_size=${logPageSize}`
    ),
  getLogDetail: (logId: string) => request<ApiLogDetail>(`/api/gateway/logs/${logId}`),

  // Users (Admin)
  listUsers: () => request<ApiUser[]>('/api/gateway/users'),
  createUser: (payload: {
    username: string;
    password: string;
    role: string;
    allowed_capabilities: string[];
    allowed_models?: string[];
    rpm_limit?: number;
    max_concurrency: number;
    balance?: number;
    is_vip: boolean;
  }) =>
    request<{ id: string }>('/api/gateway/users', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateUser: (
    id: string,
    payload: {
      role?: string;
      allowed_capabilities?: string[];
      allowed_models?: string[];
      rpm_limit?: number;
      max_concurrency?: number;
      balance?: number;
      is_vip?: boolean;
      enabled?: boolean;
    }
  ) =>
    request<{ updated: boolean }>(`/api/gateway/users/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  deleteUser: (id: string) =>
    request<{ deleted: boolean }>(`/api/gateway/users/${id}`, { method: 'DELETE' }),
  createUserKey: (userId: string, name = '新建密钥') =>
    request<ApiUserKey>(`/api/gateway/users/${userId}/keys`, {
      method: 'POST',
      body: JSON.stringify({ name }),
    }),
  deleteUserKey: (userId: string, keyId: string) =>
    request<{ deleted: boolean }>(`/api/gateway/users/${userId}/keys/${keyId}`, {
      method: 'DELETE',
    }),

  // Providers & Keys (Admin)
  listProviders: () => request<ApiProvider[]>('/api/gateway/providers'),
  createProvider: (payload: {
    name: string;
    type: string;
    base_url?: string;
    api_key?: string;
  }) =>
    request<{ id: string }>('/api/gateway/providers', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateProvider: (
    id: string,
    payload: { name?: string; type?: string; base_url?: string; enabled?: boolean }
  ) =>
    request<{ updated: boolean }>(`/api/gateway/providers/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  deleteProvider: (id: string) =>
    request<{ deleted: boolean }>(`/api/gateway/providers/${id}`, { method: 'DELETE' }),
  addProviderKey: (providerId: string, api_key: string, weight = 1) =>
    request<{ id: string }>(`/api/gateway/providers/${providerId}/keys`, {
      method: 'POST',
      body: JSON.stringify({ api_key, weight }),
    }),
  deleteProviderKey: (providerId: string, keyId: string) =>
    request<{ deleted: boolean }>(`/api/gateway/providers/${providerId}/keys/${keyId}`, {
      method: 'DELETE',
    }),
  testProvider: (providerId: string) =>
    request<{ ok: boolean; latency_ms?: number; message: string }>(
      `/api/gateway/providers/${providerId}/test`,
      { method: 'POST' }
    ),

  // Models
  listModels: () => request<ApiModel[]>('/api/gateway/models'),
  createModel: (payload: {
    provider_id: string;
    alias?: string;
    model_id: string;
    display_name: string;
    capability: string;
    capabilities?: string[];
    input_price_per_m?: number;
    output_price_per_m?: number;
    system_prompt?: string;
    supports_thinking?: boolean;
    is_default?: boolean;
  }) =>
    request<{ id: string }>('/api/gateway/models', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateModel: (
    id: string,
    payload: {
      alias?: string;
      model_id?: string;
      display_name?: string;
      capability?: string;
      capabilities?: string[];
      input_price_per_m?: number;
      output_price_per_m?: number;
      system_prompt?: string;
      enabled?: boolean;
    }
  ) =>
    request<{ updated: boolean }>(`/api/gateway/models/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  deleteModel: (id: string) =>
    request<{ deleted: boolean }>(`/api/gateway/models/${id}`, { method: 'DELETE' }),
  probeModels: () =>
    request<{
      results: Record<
        string,
        {
          health_status: 'ok' | 'rate_limited' | 'error' | 'unavailable';
          health_reason: string;
          latency_ms: number;
        }
      >;
    }>('/api/gateway/models/probe', { method: 'POST' }),
  authCheckModels: () =>
    request<{ checked: number; invalid_count: number; changed: boolean }>(
      '/api/gateway/models/auth-check',
      { method: 'POST' }
    ),

  // Conversations & Messages
  listConversations: () => request<ApiConversation[]>('/api/conversations'),
  createConversation: (title = '新对话', model_id?: string) =>
    request<ApiConversation>('/api/conversations', {
      method: 'POST',
      body: JSON.stringify({ title, model_id }),
    }),
  updateConversation: (id: string, payload: { title?: string; model_id?: string }) =>
    request<{ updated: boolean }>(`/api/conversations/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteConversation: (id: string) =>
    request<{ deleted: boolean }>(`/api/conversations/${id}`, { method: 'DELETE' }),
  getMessages: (convId: string) =>
    request<ApiMessage[]>(`/api/conversations/${convId}/messages`),
  truncateMessagesFrom: (convId: string, msgId: string) =>
    request<{ truncated: boolean }>(
      `/api/conversations/${convId}/messages/${msgId}/truncate`,
      { method: 'DELETE' }
    ),
  transcribeAudio: async (blob: Blob, modelId?: string): Promise<{ text: string }> => {
    const token = getToken();
    const form = new FormData();
    form.append('file', blob, 'recording.webm');
    if (modelId) form.append('model_id', modelId);
    const resp = await fetch(`${API_BASE}/api/audio/transcribe`, {
      method: 'POST',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      body: form,
    });
    if (!resp.ok) {
      let detail = `HTTP ${resp.status}`;
      try {
        const err = await resp.json();
        if (err?.detail) detail = String(err.detail);
      } catch {
        // ignore
      }
      throw new Error(detail);
    }
    return resp.json() as Promise<{ text: string }>;
  },
  parseFile: async (file: File): Promise<{ filename: string; text: string; pages: number }> => {
    const token = getToken();
    const form = new FormData();
    form.append('file', file, file.name);
    const resp = await fetch(`${API_BASE}/api/files/parse`, {
      method: 'POST',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      body: form,
    });
    if (!resp.ok) {
      let detail = `HTTP ${resp.status}`;
      try {
        const err = await resp.json();
        if (err?.detail) detail = String(err.detail);
      } catch {
        // ignore
      }
      throw new Error(detail);
    }
    return resp.json() as Promise<{ filename: string; text: string; pages: number }>;
  },
  listProjectFiles: (projectPath: string, q = '') =>
    request<{ name: string; rel_path: string }[]>(
      `/api/projects/files?project_path=${encodeURIComponent(projectPath)}&q=${encodeURIComponent(q)}`
    ),
  readProjectFile: (project_path: string, rel_path: string) =>
    request<{ filename: string; text: string }>('/api/projects/read-file', {
      method: 'POST',
      body: JSON.stringify({ project_path, rel_path }),
    }),
};

export interface ChatMetrics {
  inputTokens: number;
  outputTokens: number;
  cacheHitTokens: number;
  tokensPerSec: number;
  contextWindow?: number;
  contextRemaining?: number;
}

export interface ToolCallEvent {
  tool_call_id: string;
  tool_name: string;
  arguments: Record<string, unknown>;
  risk_level: string;
}

export interface ToolApprovalEvent {
  approval_id: string;
  tool_call_id: string;
  tool_name: string;
  arguments: Record<string, unknown>;
  risk_level: string;
  reason: string;
  suggested_pattern: string | null;
  sandbox_mode: string;
  kind?: 'approval' | 'question';
  question?: string;
  options?: string[];
}

export interface ToolResultEvent {
  tool_call_id: string;
  tool_name: string;
  ok: boolean;
  status: string;
  output: string;
  truncated?: boolean;
  spill_path?: string | null;
  duration_ms: number;
}

export interface StreamCallbacks {
  onThinking?: (delta: string) => void;
  onDelta?: (delta: string) => void;
  onToolCall?: (evt: ToolCallEvent) => void;
  onToolApproval?: (evt: ToolApprovalEvent) => void;
  onToolResult?: (evt: ToolResultEvent) => void;
  onUsage?: (metrics: ChatMetrics) => void;
  onError?: (message: string) => void;
  onDone?: () => void;
}

export interface ToolInfo {
  name: string;
  description: string;
  source: string;
  risk_level: 'safe' | 'confirm' | 'dangerous';
  deferred?: boolean;
  enabled: boolean;
}

export interface ToolsListResponse {
  sandbox: {
    mode: string;
    network_policy: string;
    reason: string;
  };
  tools: ToolInfo[];
}

export async function listTools(): Promise<ToolsListResponse> {
  const token = getToken();
  const resp = await fetch(`${API_BASE}/api/tools`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  return (await resp.json()) as ToolsListResponse;
}

export async function updateToolEnabled(name: string, enabled: boolean): Promise<void> {
  const token = getToken();
  const resp = await fetch(`${API_BASE}/api/tools/${encodeURIComponent(name)}`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ enabled }),
  });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
}

export async function reloadTools(): Promise<void> {
  const token = getToken();
  const resp = await fetch(`${API_BASE}/api/tools/reload`, {
    method: 'POST',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
}

export async function openToolsFolder(): Promise<string> {
  const token = getToken();
  const resp = await fetch(`${API_BASE}/api/tools/open-folder`, {
    method: 'POST',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  const data = (await resp.json()) as { path: string };
  return data.path;
}

export async function createLocalTool(payload: {
  name: string;
  description: string;
  risk_level: 'safe' | 'confirm' | 'dangerous';
  deferred: boolean;
  code?: string;
}): Promise<void> {
  const token = getToken();
  const resp = await fetch(`${API_BASE}/api/tools/local`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(payload),
  });
  if (!resp.ok) {
    let detail = `HTTP ${resp.status}`;
    try {
      const err = await resp.json();
      if (err?.detail) detail = String(err.detail);
    } catch {
      // ignore
    }
    throw new Error(detail);
  }
}

export async function resolveToolApproval(
  approvalId: string,
  approved: boolean,
  remember = false,
  feedback = ''
): Promise<void> {
  const token = getToken();
  const resp = await fetch(`${API_BASE}/api/tools/approvals/${encodeURIComponent(approvalId)}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ approved, remember, feedback }),
  });
  if (!resp.ok) {
    throw new Error(`Approval failed: HTTP ${resp.status}`);
  }
}

export async function streamChat(
  conversationId: string,
  modelId: string,
  message: string,
  callbacks: StreamCallbacks,
  signal?: AbortSignal,
  images?: string[],
  projectPath?: string
): Promise<void> {
  const token = getToken();
  const resp = await fetch(`${API_BASE}/api/chat/stream`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({
      conversation_id: conversationId,
      model_id: modelId,
      message,
      images: images ?? [],
      project_path: projectPath || null,
    }),
    signal,
  });

  if (!resp.ok || !resp.body) {
    let detail = `HTTP ${resp.status}`;
    try {
      const errBody = await resp.json();
      if (errBody?.detail) detail = String(errBody.detail);
    } catch {
      // ignore
    }
    callbacks.onError?.(detail);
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
        const dataStr = line.slice(5).trim();
        try {
          const payload = JSON.parse(dataStr);
          if (currentEvent === 'thinking' && payload.delta) {
            callbacks.onThinking?.(payload.delta);
          } else if (currentEvent === 'delta' && payload.delta) {
            callbacks.onDelta?.(payload.delta);
          } else if (currentEvent === 'tool_call') {
            callbacks.onToolCall?.(payload as ToolCallEvent);
          } else if (currentEvent === 'tool_approval') {
            callbacks.onToolApproval?.(payload as ToolApprovalEvent);
          } else if (currentEvent === 'tool_result') {
            callbacks.onToolResult?.(payload as ToolResultEvent);
          } else if (currentEvent === 'usage') {
            callbacks.onUsage?.({
              inputTokens: Number(payload.input_tokens ?? 0),
              outputTokens: Number(payload.output_tokens ?? 0),
              cacheHitTokens: Number(payload.cache_hit_tokens ?? 0),
              tokensPerSec: Number(payload.tokens_per_sec ?? 0),
              contextWindow: payload.context_window ? Number(payload.context_window) : undefined,
              contextRemaining:
                payload.context_remaining !== undefined
                  ? Number(payload.context_remaining)
                  : undefined,
            });
          } else if (currentEvent === 'error') {
            callbacks.onError?.(payload.message || '上游返回错误');
          } else if (currentEvent === 'done') {
            callbacks.onDone?.();
          }
        } catch {
          // ignore malformed SSE line
        }
      }
    }
  }
  callbacks.onDone?.();
}
