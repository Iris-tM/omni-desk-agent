import React, { useEffect, useState } from 'react';
import { Eye, EyeOff, KeyRound, Plus, RefreshCw, ShieldCheck, Trash2, X } from 'lucide-react';
import { getToken } from '../services/api';
import type { Lang } from '../stores/i18n';

const API_BASE = 'http://127.0.0.1:8765';

interface ProviderKeySummary {
  id: string;
  key_preview?: string;
  status: string;
}

interface ProviderItem {
  id: string;
  name: string;
  type: string;
  base_url: string | null;
  enabled: boolean;
  keys?: ProviderKeySummary[];
  key_count?: number;
}

const PROVIDER_PRESETS: Array<{ label: string; type: string; baseUrl: string }> = [
  { label: 'OpenRouter', type: 'openrouter', baseUrl: 'https://openrouter.ai/api/v1' },
  { label: 'DeepSeek', type: 'deepseek', baseUrl: 'https://api.deepseek.com' },
  { label: 'OpenAI', type: 'openai', baseUrl: 'https://api.openai.com/v1' },
  { label: 'Google Gemini', type: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta' },
  { label: 'Anthropic', type: 'anthropic', baseUrl: 'https://api.anthropic.com/v1' },
  { label: '通义千问 (DashScope)', type: 'qwen', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1' },
  { label: '豆包 (火山方舟)', type: 'doubao', baseUrl: 'https://ark.cn-beijing.volces.com/api/v3' },
  { label: '智谱 GLM', type: 'zhipu', baseUrl: 'https://open.bigmodel.cn/api/paas/v4' },
  { label: 'OpenAI Compatible', type: 'openai_compatible', baseUrl: '' },
];

function authHeaders(): Record<string, string> {
  const token = getToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export const ProviderKeysPanel: React.FC<{ lang: Lang }> = ({ lang }) => {
  const [providers, setProviders] = useState<ProviderItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [cleaning, setCleaning] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // 为已有厂商追加 Key
  const [addingKeyFor, setAddingKeyFor] = useState<string | null>(null);
  const [keyInput, setKeyInput] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // 新建厂商表单
  const [newOpen, setNewOpen] = useState(false);
  const [presetIdx, setPresetIdx] = useState(0);
  const [newName, setNewName] = useState(PROVIDER_PRESETS[0].label);
  const [newBaseUrl, setNewBaseUrl] = useState(PROVIDER_PRESETS[0].baseUrl);
  const [newApiKey, setNewApiKey] = useState('');

  const fetchProviders = async () => {
    setLoading(true);
    setError(null);
    try {
      const resp = await fetch(`${API_BASE}/api/gateway/providers`, { headers: authHeaders() });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}（仅管理员可管理厂商密钥）`);
      const data = (await resp.json()) as ProviderItem[];
      setProviders(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchProviders();
  }, []);

  const handleVerifyAll = async () => {
    setVerifying(true);
    setError(null);
    setNotice(null);
    try {
      const resp = await fetch(`${API_BASE}/api/gateway/keys/verify-all`, {
        method: 'POST',
        headers: authHeaders(),
      });
      if (!resp.ok) throw new Error(`查验失败：HTTP ${resp.status}`);
      const data = (await resp.json()) as { total: number; healthy: number; invalid: number; cooldown: number };
      setNotice(`查验完成：共 ${data.total} 个 Key，有效 ${data.healthy} 个，过期/无效 ${data.invalid} 个`);
      await fetchProviders();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setVerifying(false);
    }
  };

  const handleDeleteExpired = async () => {
    setCleaning(true);
    setError(null);
    setNotice(null);
    try {
      const resp = await fetch(`${API_BASE}/api/gateway/keys/expired`, {
        method: 'DELETE',
        headers: authHeaders(),
      });
      if (!resp.ok) throw new Error(`清理失败：HTTP ${resp.status}`);
      const data = (await resp.json()) as { deleted: number };
      setNotice(data.deleted > 0 ? `已批量删除 ${data.deleted} 个过期密钥` : '当前没有过期密钥需要清理');
      await fetchProviders();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setCleaning(false);
    }
  };

  const handleAddKey = async (providerId: string) => {
    if (!keyInput.trim()) return;
    setSubmitting(true);
    setError(null);
    try {
      const resp = await fetch(`${API_BASE}/api/gateway/providers/${encodeURIComponent(providerId)}/keys`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ api_key: keyInput.trim(), weight: 1 }),
      });
      if (!resp.ok) throw new Error(`添加失败：HTTP ${resp.status}`);
      setKeyInput('');
      setAddingKeyFor(null);
      await fetchProviders();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateProvider = async () => {
    if (!newName.trim() || !newApiKey.trim()) {
      setError(lang === 'zh' ? '请填写厂商名称与 API Key' : 'Name and API key are required');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const preset = PROVIDER_PRESETS[presetIdx];
      const resp = await fetch(`${API_BASE}/api/gateway/providers`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          name: newName.trim(),
          type: preset.type,
          base_url: newBaseUrl.trim() || null,
          api_key: newApiKey.trim(),
        }),
      });
      if (!resp.ok) throw new Error(`创建失败：HTTP ${resp.status}`);
      setNewApiKey('');
      setNewOpen(false);
      await fetchProviders();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <div>
          <h2 style={{ fontSize: 15, fontWeight: 500, marginBottom: 3 }}>
            {lang === 'zh' ? '厂商 API Key 管理' : 'Provider API Keys'}
          </h2>
          <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
            {lang === 'zh'
              ? '集中查看与配置各模型厂商的 API Key，配置后对话模型与知识库向量模型共用。'
              : 'Manage API keys for all model providers centrally.'}
          </div>
        </div>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <button
            type="button"
            className="icon-btn"
            aria-label={lang === 'zh' ? '查验全部密钥' : 'Verify all keys'}
            title={lang === 'zh' ? '查验全部密钥是否过期' : 'Verify all API keys'}
            disabled={verifying}
            onClick={() => void handleVerifyAll()}
            style={{
              width: 30,
              height: 30,
              borderRadius: 8,
              background: 'var(--surface-hover)',
              color: 'var(--ink-primary)',
              opacity: verifying ? 0.5 : 1,
            }}
          >
            <ShieldCheck size={14} />
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label={lang === 'zh' ? '批量删除过期密钥' : 'Delete expired keys'}
            title={lang === 'zh' ? '批量删除过期密钥' : 'Delete expired keys'}
            disabled={cleaning}
            onClick={() => void handleDeleteExpired()}
            style={{
              width: 30,
              height: 30,
              borderRadius: 8,
              background: 'rgba(217, 72, 72, 0.14)',
              color: '#d94848',
              opacity: cleaning ? 0.5 : 1,
            }}
          >
            <Trash2 size={14} />
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label={lang === 'zh' ? '新增厂商' : 'Add provider'}
            onClick={() => setNewOpen((v) => !v)}
            style={{
              width: 30,
              height: 30,
              borderRadius: 8,
              background: newOpen ? 'var(--accent)' : 'var(--surface-hover)',
              color: newOpen ? 'var(--accent-ink)' : 'var(--ink-primary)',
            }}
          >
            {newOpen ? <X size={14} /> : <Plus size={14} />}
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label={lang === 'zh' ? '刷新' : 'Refresh'}
            onClick={() => void fetchProviders()}
            style={{ width: 30, height: 30, borderRadius: 8, background: 'var(--surface-hover)' }}
          >
            <RefreshCw size={14} />
          </button>
        </div>
      </div>

      {newOpen && (
        <div
          style={{
            borderRadius: 12,
            background: 'var(--surface-hover)',
            padding: 12,
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
          }}
        >
          <div style={{ fontSize: 13, fontWeight: 500 }}>
            {lang === 'zh' ? '新增厂商与 API Key' : 'Add Provider & API Key'}
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <select
              value={presetIdx}
              onChange={(e) => {
                const idx = Number(e.target.value);
                setPresetIdx(idx);
                setNewName(PROVIDER_PRESETS[idx].label);
                setNewBaseUrl(PROVIDER_PRESETS[idx].baseUrl);
              }}
              style={{
                height: 30,
                padding: '0 8px',
                borderRadius: 8,
                border: 'none',
                background: 'var(--surface-code)',
                color: 'var(--ink-primary)',
                fontSize: 12.5,
              }}
            >
              {PROVIDER_PRESETS.map((p, idx) => (
                <option key={p.label} value={idx}>
                  {p.label}
                </option>
              ))}
            </select>
            <input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="厂商显示名称"
              style={{
                flex: 1,
                height: 30,
                padding: '0 10px',
                borderRadius: 8,
                border: 'none',
                background: 'var(--surface-code)',
                color: 'var(--ink-primary)',
                fontSize: 12.5,
              }}
            />
          </div>
          <input
            value={newBaseUrl}
            onChange={(e) => setNewBaseUrl(e.target.value)}
            placeholder="Base URL（例如 https://openrouter.ai/api/v1）"
            style={{
              width: '100%',
              height: 30,
              padding: '0 10px',
              borderRadius: 8,
              border: 'none',
              background: 'var(--surface-code)',
              color: 'var(--ink-primary)',
              fontSize: 12.5,
            }}
          />
          <input
            type="password"
            value={newApiKey}
            onChange={(e) => setNewApiKey(e.target.value)}
            placeholder="粘贴 API Key（sk-...）"
            style={{
              width: '100%',
              height: 30,
              padding: '0 10px',
              borderRadius: 8,
              border: 'none',
              background: 'var(--surface-code)',
              color: 'var(--ink-primary)',
              fontSize: 12.5,
            }}
          />
          <button
            type="button"
            disabled={submitting}
            onClick={() => void handleCreateProvider()}
            style={{
              alignSelf: 'flex-end',
              padding: '5px 14px',
              borderRadius: 8,
              border: 'none',
              background: 'var(--accent)',
              color: 'var(--accent-ink)',
              fontSize: 12.5,
              fontWeight: 500,
              cursor: 'pointer',
            }}
          >
            {submitting ? '保存中...' : '保存厂商与 Key'}
          </button>
        </div>
      )}

      {notice && <div style={{ fontSize: 12, color: '#16a34a' }}>{notice}</div>}
      {error && <div style={{ fontSize: 12, color: '#d94848' }}>{error}</div>}

      <div
        style={{
          borderRadius: 12,
          background: 'var(--surface-hover)',
          padding: '4px 0',
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        {loading ? (
          <div style={{ padding: '12px 14px', fontSize: 12.5, color: 'var(--ink-muted)' }}>加载中...</div>
        ) : providers.length === 0 ? (
          <div style={{ padding: '12px 14px', fontSize: 12.5, color: 'var(--ink-muted)' }}>暂无已配置厂商，点击右上角 + 添加</div>
        ) : (
          providers.map((p) => {
            const count = p.keys ? p.keys.length : p.key_count ?? 0;
            const expiredCount = p.keys ? p.keys.filter((k) => k.status === 'invalid').length : 0;
            const isAdding = addingKeyFor === p.id;
            return (
              <div key={p.id} style={{ padding: '10px 14px', display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <KeyRound size={13} style={{ color: 'var(--ink-muted)' }} />
                      <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--ink-primary)' }}>{p.name}</span>
                      <span style={{ fontSize: 11, color: 'var(--ink-muted)' }}>{p.type}</span>
                      <span
                        style={{
                          fontSize: 11,
                          padding: '1px 7px',
                          borderRadius: 999,
                          background: count > 0 ? 'rgba(22, 163, 74, 0.14)' : 'rgba(217, 72, 72, 0.14)',
                          color: count > 0 ? '#16a34a' : '#d94848',
                        }}
                      >
                        {count > 0 ? `已存 ${count} 个 Key` : '未配置 Key'}
                      </span>
                      {expiredCount > 0 && (
                        <span
                          style={{
                            fontSize: 11,
                            padding: '1px 7px',
                            borderRadius: 999,
                            background: 'rgba(217, 72, 72, 0.14)',
                            color: '#d94848',
                          }}
                        >
                          {expiredCount} 个已过期
                        </span>
                      )}
                    </div>
                    <div style={{ fontSize: 11.5, color: 'var(--ink-muted)', marginTop: 2 }}>
                      {p.base_url || '默认官方端点'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setAddingKeyFor(isAdding ? null : p.id);
                      setKeyInput('');
                    }}
                    style={{
                      padding: '4px 10px',
                      borderRadius: 7,
                      border: 'none',
                      fontSize: 12,
                      cursor: 'pointer',
                      flexShrink: 0,
                      background: isAdding ? 'var(--accent)' : 'var(--surface-active)',
                      color: isAdding ? 'var(--accent-ink)' : 'var(--ink-primary)',
                    }}
                  >
                    {isAdding ? '收起' : '添加 Key'}
                  </button>
                </div>

                {isAdding && (
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                    <div style={{ position: 'relative', flex: 1 }}>
                      <input
                        type={showKey ? 'text' : 'password'}
                        value={keyInput}
                        onChange={(e) => setKeyInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') void handleAddKey(p.id);
                        }}
                        placeholder={`输入 ${p.name} 的 API Key...`}
                        style={{
                          width: '100%',
                          height: 30,
                          padding: '0 30px 0 10px',
                          borderRadius: 8,
                          border: 'none',
                          outline: 'none',
                          background: 'var(--surface-code)',
                          color: 'var(--ink-primary)',
                          fontSize: 12.5,
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => setShowKey((v) => !v)}
                        style={{
                          position: 'absolute',
                          right: 6,
                          top: '50%',
                          transform: 'translateY(-50%)',
                          border: 'none',
                          background: 'transparent',
                          color: 'var(--ink-muted)',
                          cursor: 'pointer',
                        }}
                      >
                        {showKey ? <EyeOff size={13} /> : <Eye size={13} />}
                      </button>
                    </div>
                    <button
                      type="button"
                      disabled={submitting || !keyInput.trim()}
                      onClick={() => void handleAddKey(p.id)}
                      style={{
                        padding: '5px 12px',
                        borderRadius: 8,
                        border: 'none',
                        background: 'var(--accent)',
                        color: 'var(--accent-ink)',
                        fontSize: 12,
                        fontWeight: 500,
                        cursor: 'pointer',
                      }}
                    >
                      保存
                    </button>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
