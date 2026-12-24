import React, { useEffect, useState } from 'react';
import {
  Activity,
  Cpu,
  Users,
  Terminal,
  X,
  Plus,
  Trash2,
  Zap,
  Copy,
  Check,
  Play,
  Eye,
  EyeOff,
  Pencil,
  ImagePlus,
  Link2,
  Power,
  ArrowLeft,
  KeyRound,
  AlertCircle,
} from 'lucide-react';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { CustomSelect } from '../../components/CustomSelect';
import { ProviderKeysPanel } from '../../components/ProviderKeysPanel';
import {
  api,
  type ApiLogDetail,
  type ApiModel,
  type ApiOverview,
  type ApiProvider,
  type ApiUser,
} from '../../services/api';
import { ALL_CAPABILITIES, CAPABILITY_LABELS } from '../../stores/appStore';
import type { Lang } from '../../stores/i18n';

interface AiGatewayModalProps {
  open: boolean;
  lang: Lang;
  currentUser: ApiUser;
  onModelsChanged: () => void;
  onClose: () => void;
}

type GatewayTab = 'overview' | 'models' | 'keys' | 'users' | 'test';
type TestMode = 'llm' | 'image' | 'video' | 'speech' | 'decisions' | 'embedding';

interface TestResultItem {
  index: number;
  status: number;
  latencyMs: number;
  tokens: number;
  preview: string;
  raw?: string;
}

const API_BASE = import.meta.env.VITE_API_BASE || 'http://127.0.0.1:8765';

const ROLE_PRESETS: Record<
  string,
  { caps: string[]; rpm: number; concurrency: number; isVip: boolean }
> = {
  standard: { caps: ['llm'], rpm: 20, concurrency: 2, isVip: false },
  video: { caps: ['llm', 'image', 'video'], rpm: 60, concurrency: 5, isVip: false },
  vip: { caps: [...ALL_CAPABILITIES], rpm: 300, concurrency: 20, isVip: true },
  admin: { caps: [...ALL_CAPABILITIES], rpm: 1000, concurrency: 20, isVip: true },
};

export const AiGatewayModal: React.FC<AiGatewayModalProps> = ({
  open,
  lang,
  currentUser,
  onModelsChanged,
  onClose,
}) => {
  const isZh = lang === 'zh';
  const [tab, setTab] = useState<GatewayTab>('overview');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // 1. Overview state
  const [range, setRange] = useState<'day' | 'week' | 'month'>('day');
  const [logPage, setLogPage] = useState(1);
  const [overview, setOverview] = useState<ApiOverview | null>(null);
  const [logDetail, setLogDetail] = useState<ApiLogDetail | null>(null);
  const [reqViewMode, setReqViewMode] = useState<'json' | 'content'>('json');
  const [respViewMode, setRespViewMode] = useState<'json' | 'content'>('json');

  // 2. Models & Providers state
  const [providers, setProviders] = useState<ApiProvider[]>([]);
  const [models, setModels] = useState<ApiModel[]>([]);
  const [modelSearch, setModelSearch] = useState('');
  const [modelCapFilter, setModelCapFilter] = useState('all');
  const [modelPage, setModelPage] = useState(1);
  const [userPage, setUserPage] = useState(1);
  const LIST_PAGE_SIZE = 10;
  const [testResult, setTestResult] = useState<Record<string, string>>({});
  const [addKeyProviderId, setAddKeyProviderId] = useState<string | null>(null);
  const [addModelOpen, setAddModelOpen] = useState(false);
  const [editingModelId, setEditingModelId] = useState<string | null>(null);
  const [editingProviderId, setEditingProviderId] = useState<string | null>(null);
  const [showApiKey, setShowApiKey] = useState(false);

  // Add Model Modal form (一站式填写厂商、API Key 与模型参数)
  const [mAlias, setMAlias] = useState('');
  const [pName, setPName] = useState('');
  const [pType, setPType] = useState('openai_compatible');
  const [pBaseUrl, setPBaseUrl] = useState('');
  const [pApiKey, setPApiKey] = useState('');
  const [keySourceMode, setKeySourceMode] = useState<'pool' | 'dedicated'>('pool');
  const [mModelId, setMModelId] = useState('');
  const [mCapabilities, setMCapabilities] = useState<string[]>(['llm']);
  const [mInPrice, setMInPrice] = useState('0');
  const [mOutPrice, setMOutPrice] = useState('0');
  const [mSysPrompt, setMSysPrompt] = useState('');

  // 3. Users state
  const [users, setUsers] = useState<ApiUser[]>([]);
  const [userSearch, setUserSearch] = useState('');
  const [userRoleFilter, setUserRoleFilter] = useState('all');
  const [userStatusFilter, setUserStatusFilter] = useState<'all' | 'enabled' | 'disabled'>('all');
  const [userModalOpen, setUserModalOpen] = useState(false);
  const [keysModalUserId, setKeysModalUserId] = useState<string | null>(null);
  const [roleRulesOpen, setRoleRulesOpen] = useState(false);
  const [editingUserId, setEditingUserId] = useState<string | null>(null);
  const [showUserPass, setShowUserPass] = useState(false);
  const [uName, setUName] = useState('');
  const [uPass, setUPass] = useState('');
  const [uRole, setURole] = useState('standard');
  const [uRpm, setURpm] = useState(20);
  const [uConcurrency, setUConcurrency] = useState(2);
  const [uBalance, setUBalance] = useState(100);
  const [uEnabled, setUEnabled] = useState(true);

  // 4. API Test state
  const [testMode, setTestMode] = useState<TestMode>('llm');
  const [selectedTestKey, setSelectedTestKey] = useState('');
  const [selectedTestModel, setSelectedTestModel] = useState('');
  const [testPrompt, setTestPrompt] = useState('Hello! Introduce yourself in one sentence.');
  const [testImages, setTestImages] = useState<string[]>([]);
  const [testImageUrlInput, setTestImageUrlInput] = useState('');
  const [showImageUrlBox, setShowImageUrlBox] = useState(false);
  const [testThinking, setTestThinking] = useState(false);
  const [testConcurrency, setTestConcurrency] = useState('1');
  const [testRunning, setTestRunning] = useState(false);
  const [testResults, setTestResults] = useState<TestResultItem[]>([]);
  const [testStatusFilter, setTestStatusFilter] = useState<'all' | 'ok' | 'fail' | 'pending'>('all');
  const [testPage, setTestPage] = useState(1);
  const [expandedTestIdx, setExpandedTestIdx] = useState<number | null>(null);

  const copyText = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(id);
      setTimeout(() => setCopiedKey(null), 1500);
    } catch {
      // ignore
    }
  };

  const loadOverview = async (r = range, page = logPage) => {
    try {
      setOverview(await api.getOverview(r, page, 20));
    } catch {
      // ignore
    }
  };

  const loadModelsAndProviders = async () => {
    try {
      const [ps, ms] = await Promise.all([api.listProviders(), api.listModels()]);
      setProviders(ps);
      setModels(ms);
      if (ms.length > 0 && !selectedTestModel) {
        setSelectedTestModel(ms[0].alias || ms[0].model_id);
      }
    } catch {
      // ignore
    }
  };

  const loadUsers = async () => {
    try {
      const us = await api.listUsers();
      setUsers(us);
      if (!selectedTestKey) {
        const firstKey = us.flatMap((u) => u.api_keys || [])[0];
        if (firstKey) setSelectedTestKey(firstKey.api_key);
      }
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    if (!open) return;
    if (tab === 'overview') void loadOverview(range, logPage);
    if (tab === 'models') void loadModelsAndProviders();
    if (tab === 'users') void loadUsers();
    if (tab === 'test') {
      void loadUsers();
      void loadModelsAndProviders();
    }
  }, [open, tab, range]);

  if (!open) return null;

  const handleRoleChange = (role: string) => {
    setURole(role);
    const preset = ROLE_PRESETS[role];
    if (preset) {
      setURpm(preset.rpm);
      setUConcurrency(preset.concurrency);
    }
    if (role === 'admin' && !editingUserId) {
      setUBalance(1000);
    }
  };

  const handleRunApiTest = async () => {
    if (!selectedTestKey || !selectedTestModel || testRunning) return;
    setTestRunning(true);

    const endpoint =
      testMode === 'embedding' ? `${API_BASE}/v1/embeddings` : `${API_BASE}/v1/chat/completions`;
    const count = Math.max(1, Math.min(500, Number(testConcurrency) || 1));
    setTestStatusFilter('all');
    setTestPage(1);
    setExpandedTestIdx(null);

    // 先初始化占位行，每完成一条立即实时刷新
    setTestResults(
      Array.from({ length: count }, (_, idx) => ({
        index: idx + 1,
        status: -1,
        latencyMs: 0,
        tokens: 0,
        preview: 'Pending...',
      }))
    );

    const tasks = Array.from({ length: count }, async (_, idx) => {
      const start = performance.now();
      let item: TestResultItem;
      try {
        const userContent =
          testImages.length > 0
            ? [
                { type: 'text', text: testPrompt },
                ...testImages.map((url) => ({ type: 'image_url', image_url: { url } })),
              ]
            : testPrompt;
        const body =
          testMode === 'embedding'
            ? {
                model: selectedTestModel,
                input: testImages.length > 0 ? [testPrompt, ...testImages] : [testPrompt],
              }
            : {
                model: selectedTestModel,
                messages: [{ role: 'user', content: userContent }],
                enable_thinking: testThinking,
              };
        const resp = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${selectedTestKey}`,
          },
          body: JSON.stringify(body),
        });
        const latencyMs = Math.round(performance.now() - start);
        const data = await resp.json();
        if (!resp.ok) {
          item = {
            index: idx + 1,
            status: resp.status,
            latencyMs,
            tokens: 0,
            preview: data?.detail || data?.error?.message || `HTTP ${resp.status}`,
            raw: JSON.stringify(data, null, 2),
          };
        } else {
          const tokens = data?.usage?.total_tokens ?? 0;
          const preview =
            testMode === 'embedding'
              ? `Dimensions: ${data?.data?.[0]?.embedding?.length ?? 0}`
              : String(data?.choices?.[0]?.message?.content ?? '').slice(0, 120);
          item = {
            index: idx + 1,
            status: resp.status,
            latencyMs,
            tokens,
            preview,
            raw: JSON.stringify(data, null, 2),
          };
        }
      } catch (err) {
        item = {
          index: idx + 1,
          status: 0,
          latencyMs: Math.round(performance.now() - start),
          tokens: 0,
          preview: err instanceof Error ? err.message : 'Network error',
        };
      }

      setTestResults((prev) => prev.map((r) => (r.index === item.index ? item : r)));
    });

    await Promise.all(tasks);
    setTestRunning(false);
  };

  const toggleCapability = (cap: string) => {
    setMCapabilities((prev) => {
      if (prev.includes(cap)) {
        return prev.length > 1 ? prev.filter((c) => c !== cap) : prev;
      }
      return [...prev, cap];
    });
  };

  const getModelCaps = (m: ApiModel): string[] =>
    m.capabilities && m.capabilities.length > 0
      ? m.capabilities
      : String(m.capability || 'llm')
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);

  const filteredModels = models.filter((m) => {
    const matchText =
      !modelSearch.trim() ||
      (m.alias || m.model_id).toLowerCase().includes(modelSearch.toLowerCase()) ||
      m.model_id.toLowerCase().includes(modelSearch.toLowerCase());
    const matchCap = modelCapFilter === 'all' || getModelCaps(m).includes(modelCapFilter);
    return matchText && matchCap;
  });

  const filteredUsers = users.filter((u) => {
    const matchRole = userRoleFilter === 'all' || u.role === userRoleFilter;
    if (!matchRole) return false;
    const isEnabled = u.enabled !== false;
    if (userStatusFilter === 'enabled' && !isEnabled) return false;
    if (userStatusFilter === 'disabled' && isEnabled) return false;
    if (!userSearch.trim()) return true;
    const q = userSearch.toLowerCase();
    return u.username.toLowerCase().includes(q);
  });

  const modelTotalPages = Math.max(1, Math.ceil(filteredModels.length / LIST_PAGE_SIZE));
  const safeModelPage = Math.min(modelPage, modelTotalPages);
  const pagedModels = filteredModels.slice(
    (safeModelPage - 1) * LIST_PAGE_SIZE,
    safeModelPage * LIST_PAGE_SIZE
  );

  const userTotalPages = Math.max(1, Math.ceil(filteredUsers.length / LIST_PAGE_SIZE));
  const safeUserPage = Math.min(userPage, userTotalPages);
  const pagedUsers = filteredUsers.slice(
    (safeUserPage - 1) * LIST_PAGE_SIZE,
    safeUserPage * LIST_PAGE_SIZE
  );

  const testEndpointUrl =
    testMode === 'embedding' ? `${API_BASE}/v1/embeddings` : `${API_BASE}/v1/chat/completions`;

  return (
    <div className="gw-app-shell">
      <div className="gw-app-window">
        <aside className="modal-nav gw-app-nav">
          <button
            className="modal-nav-item"
            style={{ marginBottom: 10, color: 'var(--ink-secondary)' }}
            onClick={onClose}
          >
            <ArrowLeft size={14} strokeWidth={1.6} />
            <span>{isZh ? '返回对话' : 'Back to Chat'}</span>
          </button>
          <div className="modal-nav-title">{isZh ? 'AI 网关' : 'AI GATEWAY'}</div>
          <button
            className={`modal-nav-item ${tab === 'overview' ? 'active' : ''}`}
            onClick={() => setTab('overview')}
          >
            <Activity size={15} strokeWidth={1.5} />
            <span>{isZh ? '概览' : 'Overview'}</span>
          </button>
          <button
            className={`modal-nav-item ${tab === 'models' ? 'active' : ''}`}
            onClick={() => setTab('models')}
          >
            <Cpu size={15} strokeWidth={1.5} />
            <span>{isZh ? '模型' : 'Models'}</span>
          </button>
          <button
            className={`modal-nav-item ${tab === 'keys' ? 'active' : ''}`}
            onClick={() => setTab('keys')}
          >
            <KeyRound size={15} strokeWidth={1.5} />
            <span>{isZh ? '厂商密钥' : 'API Keys'}</span>
          </button>
          <button
            className={`modal-nav-item ${tab === 'users' ? 'active' : ''}`}
            onClick={() => setTab('users')}
          >
            <Users size={15} strokeWidth={1.5} />
            <span>{isZh ? '用户管理' : 'Users'}</span>
          </button>
          <button
            className={`modal-nav-item ${tab === 'test' ? 'active' : ''}`}
            onClick={() => setTab('test')}
          >
            <Terminal size={15} strokeWidth={1.5} />
            <span>{isZh ? '接口测试' : 'API Test'}</span>
          </button>
        </aside>

        <section className="modal-body gw-app-body">
          <div className="gw-app-dragbar" />

          {tab === 'overview' && (
            <div className="settings-stack">
              <div className="gw-kpi-grid">
                <div className="gw-kpi-card">
                  <span className="theme-card-desc">{isZh ? '今日调用次数' : 'Today Requests'}</span>
                  <div className="gw-kpi-val">{overview?.today_calls ?? 0}</div>
                  <span className="theme-card-desc">
                    {isZh ? '今日花费' : 'Cost'} ¥{overview?.today_cost ?? 0}
                  </span>
                </div>
                <div className="gw-kpi-card">
                  <span className="theme-card-desc">{isZh ? '今日消耗 Tokens' : 'Today Tokens'}</span>
                  <div className="gw-kpi-val">
                    {(overview?.today_input_tokens ?? 0) + (overview?.today_output_tokens ?? 0)}
                  </div>
                  <span className="theme-card-desc">
                    {isZh ? '输入' : 'In'} {overview?.today_input_tokens ?? 0} / {isZh ? '输出' : 'Out'}{' '}
                    {overview?.today_output_tokens ?? 0}
                  </span>
                </div>
                <div className="gw-kpi-card">
                  <span className="theme-card-desc">{isZh ? '平均输出速率' : 'Avg Output Speed'}</span>
                  <div className="gw-kpi-val">{overview?.avg_tokens_per_sec ?? 0} tok/s</div>
                </div>
                <div className="gw-kpi-card">
                  <span className="theme-card-desc">{isZh ? '平均首字耗时 (TTFT)' : 'Avg TTFT'}</span>
                  <div className="gw-kpi-val">{overview?.avg_ttft_ms ?? 0} ms</div>
                </div>
              </div>

              <div className="gw-split-row">
                <div className="settings-row-card" style={{ flex: 1.5 }}>
                  <div className="settings-row-top">
                    <strong>{isZh ? '用量趋势' : 'Usage Trend'}</strong>
                    <div className="mode-segmented">
                      {(['day', 'week', 'month'] as const).map((r) => (
                        <button
                          key={r}
                          className={`mode-seg-btn ${range === r ? 'active' : ''}`}
                          onClick={() => setRange(r)}
                        >
                          {r === 'day'
                            ? isZh ? '日' : 'Day'
                            : r === 'week'
                              ? isZh ? '周' : 'Week'
                              : isZh ? '月' : 'Month'}
                        </button>
                      ))}
                    </div>
                  </div>
                  {overview && overview.trend.length > 0 ? (
                    <div className="gw-trend-bars">
                      {overview.trend.map((pt) => {
                        const maxCalls = Math.max(...overview.trend.map((t) => t.calls), 1);
                        const h = Math.max(8, Math.round((pt.calls / maxCalls) * 76));
                        return (
                          <div key={pt.label} className="gw-bar-col" title={`${pt.label}: ${pt.calls} reqs`}>
                            <div className="gw-bar" style={{ height: h }} />
                            <span className="theme-card-desc">{pt.label}</span>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="theme-card-desc" style={{ padding: '24px 0' }}>
                      No usage data yet. Send a request in API Test or Chat to see trends.
                    </div>
                  )}
                </div>

                <div className="settings-row-card" style={{ flex: 1 }}>
                  <strong>{isZh ? '消费排行 (Top 5)' : 'Top Users by Cost (Top 5)'}</strong>
                  {overview && overview.top_users.length > 0 ? (
                    overview.top_users.map((u, idx) => (
                      <div key={u.username} className="settings-row-top" style={{ fontSize: 12 }}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                          <span
                            style={{
                              fontFamily: 'var(--font-mono)',
                              color: 'var(--ink-muted)',
                              minWidth: 16,
                            }}
                          >
                            {idx + 1}.
                          </span>
                          <span>{u.username}</span>
                          <span className="theme-card-desc">({u.calls} reqs)</span>
                        </span>
                        <span className="theme-card-desc">
                          ¥{u.cost.toFixed(4)} · {u.ratio}%
                        </span>
                      </div>
                    ))
                  ) : (
                    <div className="theme-card-desc" style={{ padding: '24px 0' }}>
                      No cost data yet.
                    </div>
                  )}
                </div>
              </div>

              <div className="settings-row-card">
                <strong>Request Logs (Click row for full JSON)</strong>
                <div className="gw-table">
                  <div className="gw-tr gw-th">
                    <span>Time</span>
                    <span>User</span>
                    <span>Model</span>
                    <span>In / Out</span>
                    <span>TTFT</span>
                    <span>Cost</span>
                    <span>Status</span>
                  </div>
                  {(overview?.logs ?? []).map((log) => (
                    <div
                      key={log.id}
                      className="gw-tr gw-tr-click"
                      onClick={async () => setLogDetail(await api.getLogDetail(log.id))}
                    >
                      <span>{log.created_at.slice(5, 19).replace('T', ' ')}</span>
                      <span>{log.username}</span>
                      <span>{log.exposed_alias}</span>
                      <span>
                        {log.input_tokens}/{log.output_tokens}
                      </span>
                      <span>{log.ttft_ms}ms</span>
                      <span>¥{log.cost.toFixed(4)}</span>
                      <span>{log.status_code}</span>
                    </div>
                  ))}
                </div>

                {(() => {
                  const total = overview?.logs_total ?? (overview?.logs?.length ?? 0);
                  const pageSize = overview?.log_page_size ?? 20;
                  const maxLogs = overview?.max_logs ?? 2000;
                  const totalPages = Math.max(1, Math.ceil(total / pageSize));
                  const safePage = Math.min(logPage, totalPages);
                  return (
                    <div className="settings-row-top" style={{ paddingTop: 10 }}>
                      <span className="theme-card-desc">
                        {isZh
                          ? `共 ${total} 条（最多保留 ${maxLogs} 条）· 第 ${safePage} / ${totalPages} 页`
                          : `Total ${total} (Max ${maxLogs}) · Page ${safePage} / ${totalPages}`}
                      </span>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button
                          className="settings-trigger"
                          disabled={safePage <= 1}
                          onClick={() => {
                            const next = Math.max(1, safePage - 1);
                            setLogPage(next);
                            void loadOverview(range, next);
                          }}
                        >
                          {isZh ? '上一页' : 'Prev'}
                        </button>
                        <button
                          className="settings-trigger"
                          disabled={safePage >= totalPages}
                          onClick={() => {
                            const next = Math.min(totalPages, safePage + 1);
                            setLogPage(next);
                            void loadOverview(range, next);
                          }}
                        >
                          {isZh ? '下一页' : 'Next'}
                        </button>
                      </div>
                    </div>
                  );
                })()}
              </div>
            </div>
          )}

          {tab === 'keys' && <ProviderKeysPanel lang={lang} />}

          {/* ================= 2. 模型 ================= */}
          {tab === 'models' && (
            <div className="settings-stack">
              <div className="settings-row-top" style={{ gap: 10 }}>
                <div style={{ display: 'flex', gap: 8, flex: 1 }}>
                  <input
                    className="field-input"
                    style={{ flex: 1 }}
                    placeholder="Search alias or model ID..."
                    value={modelSearch}
                    onChange={(e) => setModelSearch(e.target.value)}
                  />
                  <CustomSelect
                    value={modelCapFilter}
                    onChange={setModelCapFilter}
                    options={[
                      { value: 'all', label: 'All Types' },
                      ...ALL_CAPABILITIES.map((cap) => ({
                        value: cap,
                        label: CAPABILITY_LABELS[cap],
                      })),
                    ]}
                  />
                </div>
                <span className="gw-tooltip-wrap">
                  <button
                    className="send-btn gw-add-icon-btn"
                    aria-label={isZh ? '添加模型' : 'Add Model'}
                    onClick={() => {
                      setEditingModelId(null);
                      setMAlias('');
                      setPName('');
                      setPType('openai_compatible');
                      setPBaseUrl('');
                      setPApiKey('');
                      setMModelId('');
                      setMCapabilities(['llm']);
                      setMInPrice('0');
                      setMOutPrice('0');
                      setMSysPrompt('');
                      setKeySourceMode('pool');
                      setShowApiKey(false);
                      setAddModelOpen(true);
                    }}
                  >
                    <Plus size={16} strokeWidth={2} />
                  </button>
                  <span className="gw-tooltip">{isZh ? '添加模型' : 'Add Model'}</span>
                </span>
              </div>

              <div className="settings-list">
                {filteredModels.length === 0 ? (
                  <div className="settings-row-card" style={{ alignItems: 'center', padding: '32px 16px' }}>
                    <span className="theme-card-desc">No models added yet. Click "+" to get started.</span>
                  </div>
                ) : (
                  pagedModels.map((m) => {
                    const provider = providers.find((p) => p.id === m.provider_id);
                    const keyCount = provider?.keys.length ?? 0;
                    return (
                      <div key={m.id} className="settings-row-card">
                        <div className="settings-row-top">
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                            <span className="gw-tooltip-wrap">
                              <span
                                style={{
                                  width: 7,
                                  height: 7,
                                  borderRadius: '50%',
                                  display: 'inline-block',
                                  flexShrink: 0,
                                  background:
                                    m.health_status === 'error' || m.health_status === 'unavailable'
                                      ? '#e5484d'
                                      : m.health_status === 'rate_limited'
                                        ? '#e5a000'
                                        : '#30a46c',
                                }}
                              />
                              <span className="gw-tooltip" style={{ left: 0, right: 'auto' }}>
                                {m.health_reason || (isZh ? '模型正常可用' : 'Healthy')}
                              </span>
                            </span>
                            <strong>{m.alias || m.model_id}</strong>
                            {getModelCaps(m).map((cap) => (
                              <span key={cap} className="key-chip">
                                {CAPABILITY_LABELS[cap] || cap}
                              </span>
                            ))}
                            <span className="theme-card-desc">
                              {m.provider_name} → {m.model_id}
                            </span>
                            <span className="theme-card-desc">
                              · {keyCount} Key
                            </span>
                          </div>
                          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                            {testResult[m.provider_id] && (
                              <span className="theme-card-desc">{testResult[m.provider_id]}</span>
                            )}
                            <button
                              className="icon-btn"
                              title="Test connection"
                              onClick={async () => {
                                setTestResult((prev) => ({ ...prev, [m.provider_id]: 'Testing...' }));
                                const res = await api.testProvider(m.provider_id);
                                setTestResult((prev) => ({
                                  ...prev,
                                  [m.provider_id]: res.ok
                                    ? `OK (${res.latency_ms ?? 0}ms)`
                                    : `Failed: ${res.message}`,
                                }));
                              }}
                            >
                              <Zap size={13} />
                            </button>
                            <button
                              className="icon-btn"
                              title="Add upstream API key"
                              onClick={() => setAddKeyProviderId(m.provider_id)}
                            >
                              <Plus size={13} />
                            </button>
                            <button
                              className="icon-btn"
                              title="Edit model"
                              onClick={() => {
                                setEditingModelId(m.id);
                                setEditingProviderId(m.provider_id);
                                setMAlias(m.alias || m.model_id);
                                setPName(m.provider_name);
                                setPType(m.provider_type);
                                setPBaseUrl(m.provider_base_url || '');
                                setPApiKey('');
                                setMModelId(m.model_id);
                                setMCapabilities(getModelCaps(m));
                                setMInPrice(String(m.input_price_per_m ?? 0));
                                setMOutPrice(String(m.output_price_per_m ?? 0));
                                setMSysPrompt(m.system_prompt || '');
                                setShowApiKey(false);
                                setAddModelOpen(true);
                              }}
                            >
                              <Pencil size={13} />
                            </button>
                            <button
                              className="icon-btn"
                              title="Delete model"
                              onClick={async () => {
                                await api.deleteModel(m.id);
                                await loadModelsAndProviders();
                                onModelsChanged();
                              }}
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {filteredModels.length > LIST_PAGE_SIZE && (
                <div className="settings-row-top" style={{ padding: '4px 4px 0' }}>
                  <span className="theme-card-desc">
                    {isZh
                      ? `共 ${filteredModels.length} 个模型 · 第 ${safeModelPage} / ${modelTotalPages} 页（每页 ${LIST_PAGE_SIZE} 条）`
                      : `${filteredModels.length} models · Page ${safeModelPage} / ${modelTotalPages} (${LIST_PAGE_SIZE}/page)`}
                  </span>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      className="settings-trigger"
                      disabled={safeModelPage <= 1}
                      onClick={() => setModelPage(Math.max(1, safeModelPage - 1))}
                    >
                      {isZh ? '上一页' : 'Prev'}
                    </button>
                    <button
                      className="settings-trigger"
                      disabled={safeModelPage >= modelTotalPages}
                      onClick={() => setModelPage(Math.min(modelTotalPages, safeModelPage + 1))}
                    >
                      {isZh ? '下一页' : 'Next'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ================= 3. 用户管理 ================= */}
          {tab === 'users' && (
            <div className="settings-stack">
              <div className="settings-row-top" style={{ gap: 10 }}>
                <div style={{ display: 'flex', gap: 8, flex: 1 }}>
                  <input
                    className="field-input"
                    style={{ flex: 1 }}
                    placeholder={isZh ? '搜索用户名...' : 'Search username...'}
                    value={userSearch}
                    onChange={(e) => setUserSearch(e.target.value)}
                  />
                  <CustomSelect
                    value={userRoleFilter}
                    onChange={setUserRoleFilter}
                    options={[
                      { value: 'all', label: 'All Roles' },
                      { value: 'admin', label: 'Admin' },
                      { value: 'standard', label: 'Standard' },
                      { value: 'video', label: 'Video' },
                      { value: 'vip', label: 'VIP' },
                    ]}
                  />
                </div>
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  <span className="gw-tooltip-wrap">
                    <button
                      className="icon-btn"
                      style={{ width: 34, height: 34, borderRadius: 8 }}
                      aria-label={isZh ? '用户角色与权限规则' : 'Role & permission rules'}
                      onClick={() => setRoleRulesOpen(true)}
                    >
                      <AlertCircle size={16} />
                    </button>
                    <span className="gw-tooltip">
                      {isZh ? '用户角色与权限规则' : 'Role & permission rules'}
                    </span>
                  </span>
                  <span className="gw-tooltip-wrap">
                    <button
                      className="send-btn gw-add-icon-btn"
                      aria-label={isZh ? '添加用户' : 'Add User'}
                      onClick={() => {
                        setEditingUserId(null);
                        setUName('');
                        setUPass('');
                        handleRoleChange('standard');
                        setUBalance(100);
                        setUEnabled(true);
                        setShowUserPass(false);
                        setUserModalOpen(true);
                      }}
                    >
                      <Plus size={16} strokeWidth={2} />
                    </button>
                    <span className="gw-tooltip">{isZh ? '添加用户' : 'Add User'}</span>
                  </span>
                </div>
              </div>

              <div className="settings-row-top">
                <div className="mode-segmented">
                  {(
                    [
                      ['all', isZh ? `全部 ${users.length}` : `All ${users.length}`],
                      [
                        'enabled',
                        `${isZh ? '已启用' : 'Enabled'} ${users.filter((u) => u.enabled !== false).length}`,
                      ],
                      [
                        'disabled',
                        `${isZh ? '已禁用' : 'Disabled'} ${users.filter((u) => u.enabled === false).length}`,
                      ],
                    ] as const
                  ).map(([k, label]) => (
                    <button
                      key={k}
                      className={`mode-seg-btn ${userStatusFilter === k ? 'active' : ''}`}
                      onClick={() => setUserStatusFilter(k)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div
                style={{
                  borderRadius: 12,
                  background: 'var(--surface-elevated)',
                  padding: '6px 4px',
                  overflowX: 'auto',
                }}
              >
                <table className="gw-rules-table">
                  <thead>
                    <tr>
                      <th>{isZh ? '用户' : 'User'}</th>
                      <th>{isZh ? '角色' : 'Role'}</th>
                      <th>{isZh ? '余额' : 'Balance'}</th>
                      <th>{isZh ? '已消费' : 'Spent'}</th>
                      <th style={{ textAlign: 'right' }}>{isZh ? '操作' : 'Actions'}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pagedUsers.map((u) => {
                      const bal = Math.max(0, u.balance ?? 0);
                      const spent = Math.max(0, u.total_spent ?? 0);
                      return (
                        <tr key={u.id}>
                          <td style={{ whiteSpace: 'nowrap' }}>
                            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                              <strong>{u.username}</strong>
                              {u.enabled === false && <span className="key-chip">Disabled</span>}
                            </div>
                          </td>
                          <td style={{ whiteSpace: 'nowrap' }}>
                            <span className="key-chip">{u.role}</span>
                          </td>
                          <td
                            style={{
                              whiteSpace: 'nowrap',
                              fontFamily: 'var(--font-mono)',
                              fontWeight: 400,
                              color: 'var(--ink-primary)',
                            }}
                          >
                            ¥{bal.toFixed(2)}
                          </td>
                          <td
                            style={{
                              whiteSpace: 'nowrap',
                              fontFamily: 'var(--font-mono)',
                              fontWeight: 400,
                              color: 'var(--ink-primary)',
                            }}
                          >
                            ¥{spent.toFixed(4)}
                          </td>
                          <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                            <div style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                              {u.role !== 'admin' && u.id !== currentUser.id && (
                                <button
                                  className="icon-btn"
                                  title={
                                    u.enabled !== false
                                      ? isZh ? '禁用用户' : 'Disable user'
                                      : isZh ? '启用用户' : 'Enable user'
                                  }
                                  style={
                                    u.enabled === false
                                      ? { color: '#d93848' }
                                      : { color: 'var(--accent)' }
                                  }
                                  onClick={async () => {
                                    await api.updateUser(u.id, { enabled: u.enabled === false });
                                    await loadUsers();
                                  }}
                                >
                                  <Power size={13} />
                                </button>
                              )}
                              <button
                                className="icon-btn"
                                title={isZh ? '管理 API Keys' : 'Manage API Keys'}
                                onClick={() => setKeysModalUserId(u.id)}
                              >
                                <KeyRound size={13} />
                              </button>
                              <button
                                className="icon-btn"
                                title="Edit user"
                                onClick={() => {
                                  setEditingUserId(u.id);
                                  setUName(u.username);
                                  setUPass('');
                                  setURole(u.role);
                                  setURpm(u.rpm_limit ?? 20);
                                  setUConcurrency(u.max_concurrency);
                                  setUBalance(u.balance ?? 100);
                                  setUEnabled(u.enabled !== false);
                                  setShowUserPass(false);
                                  setUserModalOpen(true);
                                }}
                              >
                                <Pencil size={13} />
                              </button>
                              {u.id !== currentUser.id && (
                                <button
                                  className="icon-btn"
                                  title="Delete user"
                                  onClick={async () => {
                                    await api.deleteUser(u.id);
                                    await loadUsers();
                                  }}
                                >
                                  <Trash2 size={13} />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {filteredUsers.length > LIST_PAGE_SIZE && (
                <div className="settings-row-top" style={{ padding: '4px 4px 0' }}>
                  <span className="theme-card-desc">
                    {isZh
                      ? `共 ${filteredUsers.length} 位用户 · 第 ${safeUserPage} / ${userTotalPages} 页（每页 ${LIST_PAGE_SIZE} 条）`
                      : `${filteredUsers.length} users · Page ${safeUserPage} / ${userTotalPages} (${LIST_PAGE_SIZE}/page)`}
                  </span>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      className="settings-trigger"
                      disabled={safeUserPage <= 1}
                      onClick={() => setUserPage(Math.max(1, safeUserPage - 1))}
                    >
                      {isZh ? '上一页' : 'Prev'}
                    </button>
                    <button
                      className="settings-trigger"
                      disabled={safeUserPage >= userTotalPages}
                      onClick={() => setUserPage(Math.min(userTotalPages, safeUserPage + 1))}
                    >
                      {isZh ? '下一页' : 'Next'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ================= 4. 接口测试 ================= */}
          {tab === 'test' && (
            <div className="settings-stack">
              <div className="settings-row-card">
                <div className="settings-row-top">
                  <span className="theme-card-desc">
                    POST {testEndpointUrl}
                  </span>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                    <CustomSelect
                      value={testMode}
                      onChange={(v) => setTestMode(v as TestMode)}
                      options={ALL_CAPABILITIES.map((cap) => ({
                        value: cap,
                        label: CAPABILITY_LABELS[cap],
                      }))}
                    />
                    <button
                      className="settings-trigger"
                      onClick={() => void copyText('endpoint', testEndpointUrl)}
                    >
                      {copiedKey === 'endpoint' ? <Check size={12} /> : <Copy size={12} />}
                      <span>{isZh ? '复制地址' : 'Copy URL'}</span>
                    </button>
                  </div>
                </div>

                <div className="inline-form">
                  <CustomSelect
                    value={selectedTestKey}
                    onChange={setSelectedTestKey}
                    style={{ width: '100%' }}
                    placeholder="Select User & API Key"
                    options={users.flatMap((u) =>
                      (u.api_keys ?? []).map((k) => ({
                        value: k.api_key,
                        label: `${u.username} · ${k.name} (¥${(u.balance ?? 0).toFixed(2)})`,
                      }))
                    )}
                  />
                  <CustomSelect
                    value={selectedTestModel}
                    onChange={setSelectedTestModel}
                    style={{ width: '100%' }}
                    placeholder="Select Model"
                    options={models.map((m) => ({
                      value: m.alias || m.model_id,
                      label: `${m.alias || m.model_id} (${m.provider_name})`,
                    }))}
                  />
                </div>

                <textarea
                  className="composer-textarea"
                  style={{ border: '0.75px solid var(--hairline)', padding: 8, borderRadius: 4 }}
                  value={testPrompt}
                  onChange={(e) => setTestPrompt(e.target.value)}
                  rows={3}
                />

                {/* Multimodal Image Input Bar */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <label className="settings-trigger" style={{ cursor: 'pointer' }}>
                      <ImagePlus size={13} />
                      <span>{isZh ? '上传图片' : 'Upload Image'}</span>
                      <input
                        type="file"
                        accept="image/*"
                        multiple
                        style={{ display: 'none' }}
                        onChange={(e) => {
                          const files = Array.from(e.target.files || []);
                          files.forEach((file) => {
                            const reader = new FileReader();
                            reader.onload = () => {
                              if (typeof reader.result === 'string') {
                                setTestImages((prev) => [...prev, reader.result as string]);
                              }
                            };
                            reader.readAsDataURL(file);
                          });
                          e.target.value = '';
                        }}
                      />
                    </label>
                    <button
                      type="button"
                      className="settings-trigger"
                      onClick={() => setShowImageUrlBox((v) => !v)}
                    >
                      <Link2 size={13} />
                      <span>{isZh ? '图片 URL' : 'Image URL'}</span>
                    </button>
                  </div>

                  {showImageUrlBox && (
                    <div style={{ display: 'flex', gap: 6 }}>
                      <input
                        className="field-input"
                        style={{ flex: 1, height: 32 }}
                        placeholder="https://example.com/image.png"
                        value={testImageUrlInput}
                        onChange={(e) => setTestImageUrlInput(e.target.value)}
                      />
                      <button
                        type="button"
                        className="send-btn"
                        style={{ height: 32 }}
                        onClick={() => {
                          if (!testImageUrlInput.trim()) return;
                          setTestImages((prev) => [...prev, testImageUrlInput.trim()]);
                          setTestImageUrlInput('');
                          setShowImageUrlBox(false);
                        }}
                      >
                        {isZh ? '添加' : 'Add'}
                      </button>
                    </div>
                  )}

                  {testImages.length > 0 && (
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      {testImages.map((src, idx) => (
                        <div
                          key={idx}
                          style={{
                            position: 'relative',
                            width: 56,
                            height: 56,
                            borderRadius: 4,
                            overflow: 'hidden',
                            border: '0.75px solid var(--hairline-strong)',
                          }}
                        >
                          <img
                            src={src}
                            alt={`attachment-${idx}`}
                            style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                          />
                          <button
                            type="button"
                            className="icon-btn"
                            style={{
                              position: 'absolute',
                              top: 2,
                              right: 2,
                              width: 18,
                              height: 18,
                              background: 'rgba(0,0,0,0.65)',
                              color: '#fff',
                            }}
                            onClick={() =>
                              setTestImages((prev) => prev.filter((_, i) => i !== idx))
                            }
                          >
                            <X size={11} />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="settings-row-top">
                  <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                    {testMode === 'llm' && (
                      <label style={{ fontSize: 12, display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                        <input
                          type="checkbox"
                          checked={testThinking}
                          onChange={(e) => setTestThinking(e.target.checked)}
                        />
                        Thinking
                      </label>
                    )}
                    <label style={{ fontSize: 12, display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                      Concurrency
                      <input
                        className="field-input"
                        style={{ width: 64, height: 28 }}
                        type="text"
                        inputMode="numeric"
                        value={testConcurrency}
                        onChange={(e) => setTestConcurrency(e.target.value.replace(/[^\d]/g, ''))}
                        onBlur={() => {
                          const n = Math.max(1, Math.min(500, Number(testConcurrency) || 1));
                          setTestConcurrency(String(n));
                        }}
                      />
                    </label>
                  </div>
                  <button
                    className="send-btn"
                    disabled={testRunning || !selectedTestKey || !selectedTestModel}
                    onClick={() => void handleRunApiTest()}
                  >
                    <Play size={12} />
                    <span>{testRunning ? (isZh ? '测试中...' : 'Running...') : (isZh ? '发送测试请求' : 'Send Request')}</span>
                  </button>
                </div>
              </div>

              {testResults.length > 0 && (() => {
                const doneList = testResults.filter((r) => r.status !== -1);
                const okCount = testResults.filter((r) => r.status === 200).length;
                const failCount = testResults.filter((r) => r.status !== -1 && r.status !== 200).length;
                const avgMs =
                  doneList.length > 0
                    ? Math.round(doneList.reduce((s, r) => s + r.latencyMs, 0) / doneList.length)
                    : 0;
                const maxMs =
                  doneList.length > 0 ? Math.max(...doneList.map((r) => r.latencyMs)) : 0;

                const filteredResults = testResults.filter((r) => {
                  if (testStatusFilter === 'ok') return r.status === 200;
                  if (testStatusFilter === 'fail') return r.status !== -1 && r.status !== 200;
                  if (testStatusFilter === 'pending') return r.status === -1;
                  return true;
                });

                const PAGE_SIZE = 50;
                const totalPages = Math.max(1, Math.ceil(filteredResults.length / PAGE_SIZE));
                const safePage = Math.min(testPage, totalPages);
                const pageItems = filteredResults.slice(
                  (safePage - 1) * PAGE_SIZE,
                  safePage * PAGE_SIZE
                );

                return (
                  <div className="settings-row-card">
                    <div
                      className="settings-row-top"
                      style={{ flexWrap: 'nowrap', gap: 10, alignItems: 'center' }}
                    >
                      <span
                        className="theme-card-desc"
                        style={{
                          minWidth: 0,
                          flex: 1,
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          fontSize: 11,
                        }}
                        title={`Concurrency: ${testResults.length} · Done: ${doneList.length} · OK: ${okCount} · Fail: ${failCount} · Avg: ${avgMs}ms · Max: ${maxMs}ms · Tokens: ${testResults.reduce((s, r) => s + r.tokens, 0)}`}
                      >
                        Concurrency: {testResults.length} · Done: {doneList.length} · OK: {okCount} ·
                        Fail: {failCount} · Avg: {avgMs}ms · Max: {maxMs}ms · Tokens:{' '}
                        {testResults.reduce((s, r) => s + r.tokens, 0)}
                      </span>
                      <div className="mode-segmented" style={{ flexShrink: 0 }}>
                        {(
                          [
                            ['all', 'All'],
                            ['ok', 'OK'],
                            ['fail', 'Failed'],
                            ['pending', 'Pending'],
                          ] as const
                        ).map(([k, label]) => (
                          <button
                            key={k}
                            className={`mode-seg-btn ${testStatusFilter === k ? 'active' : ''}`}
                            onClick={() => {
                              setTestStatusFilter(k);
                              setTestPage(1);
                            }}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div
                      className="settings-list"
                      style={{ maxHeight: 300, overflowY: 'auto', paddingRight: 4 }}
                    >
                      {pageItems.map((r) => {
                        const isExpanded = expandedTestIdx === r.index;
                        return (
                          <div key={r.index} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                            <div
                              className="gw-test-row"
                              style={{ cursor: r.raw ? 'pointer' : 'default' }}
                              onClick={() =>
                                r.raw && setExpandedTestIdx(isExpanded ? null : r.index)
                              }
                            >
                              <span className="key-chip">#{r.index}</span>
                              <span className="key-chip">{r.status === -1 ? '...' : r.status}</span>
                              <span className="theme-card-desc">{r.latencyMs}ms</span>
                              <span className="theme-card-desc">{r.tokens} tok</span>
                              <span
                                style={{
                                  flex: 1,
                                  fontSize: 12,
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                {r.preview}
                              </span>
                            </div>
                            {isExpanded && r.raw && (
                              <div style={{ position: 'relative' }}>
                                <button
                                  className="icon-btn"
                                  style={{ position: 'absolute', top: 6, right: 6 }}
                                  title="Copy raw response"
                                  onClick={() => void copyText(`raw-${r.index}`, r.raw!)}
                                >
                                  {copiedKey === `raw-${r.index}` ? (
                                    <Check size={12} />
                                  ) : (
                                    <Copy size={12} />
                                  )}
                                </button>
                                <pre className="gw-json-pre">{r.raw}</pre>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    {totalPages > 1 && (
                      <div className="settings-row-top" style={{ paddingTop: 4 }}>
                        <span className="theme-card-desc">
                          Total {filteredResults.length} · Page {safePage} / {totalPages} (50/page)
                        </span>
                        <div style={{ display: 'flex', gap: 6 }}>
                          <button
                            className="settings-trigger"
                            disabled={safePage <= 1}
                            onClick={() => setTestPage((p) => Math.max(1, p - 1))}
                          >
                            Prev
                          </button>
                          <button
                            className="settings-trigger"
                            disabled={safePage >= totalPages}
                            onClick={() => setTestPage((p) => Math.min(totalPages, p + 1))}
                          >
                            Next
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>
          )}
        </section>
      </div>

      {/* 添加 / 编辑模型弹窗 */}
      {addModelOpen && (
        <div className="modal-backdrop" style={{ zIndex: 62 }} onClick={() => setAddModelOpen(false)}>
          <div className="dialog-card" style={{ width: 'min(520px, 92vw)' }} onClick={(e) => e.stopPropagation()}>
            <div className="settings-row-top">
              <div className="dialog-title">{editingModelId ? 'Edit Model' : 'Add Model'}</div>
              <button className="icon-btn" onClick={() => setAddModelOpen(false)}>
                <X size={15} />
              </button>
            </div>
            <form
              className="settings-stack"
              onSubmit={async (e) => {
                e.preventDefault();
                if (!mModelId.trim()) return;

                if (editingModelId) {
                  if (editingProviderId) {
                    await api.updateProvider(editingProviderId, {
                      name: pName.trim() || undefined,
                      type: pType,
                      base_url: pBaseUrl.trim() || undefined,
                    });
                    if (pApiKey.trim()) {
                      await api.addProviderKey(editingProviderId, pApiKey.trim());
                    }
                  }
                  await api.updateModel(editingModelId, {
                    alias: mAlias.trim() || mModelId.trim(),
                    model_id: mModelId.trim(),
                    display_name: mAlias.trim() || mModelId.trim(),
                    capability: mCapabilities.join(','),
                    capabilities: mCapabilities,
                    input_price_per_m: Number(mInPrice) || 0,
                    output_price_per_m: Number(mOutPrice) || 0,
                    system_prompt: mSysPrompt.trim() || undefined,
                  });
                } else {
                  const providerName = pName.trim() || pType;
                  const existing = providers.find(
                    (p) => p.name.toLowerCase() === providerName.toLowerCase() && p.type === pType
                  );
                  let providerId = existing?.id;
                  let dedicatedKey: string | undefined;
                  if (!providerId) {
                    const created = await api.createProvider({
                      name: providerName,
                      type: pType,
                      base_url: pBaseUrl.trim() || undefined,
                      api_key: pApiKey.trim() || undefined,
                    });
                    providerId = created.id;
                  } else if (keySourceMode === 'dedicated' && pApiKey.trim()) {
                    // 已有厂商时，新填写的 Key 默认作为该模型专属，不写入厂商公共密钥池
                    dedicatedKey = pApiKey.trim();
                  }

                  await api.createModel({
                    provider_id: providerId,
                    alias: mAlias.trim() || mModelId.trim(),
                    model_id: mModelId.trim(),
                    display_name: mAlias.trim() || mModelId.trim(),
                    capability: mCapabilities.join(','),
                    capabilities: mCapabilities,
                    system_prompt: mSysPrompt.trim() || undefined,
                    ...(dedicatedKey ? { dedicated_api_key: dedicatedKey } : {}),
                    is_default: models.length === 0,
                  } as Parameters<typeof api.createModel>[0]);
                }
                setEditingModelId(null);
                setAddModelOpen(false);
                await loadModelsAndProviders();
                onModelsChanged();
              }}
            >
              <input
                className="field-input"
                placeholder="Model Alias (optional, defaults to Model ID)"
                value={mAlias}
                onChange={(e) => setMAlias(e.target.value)}
              />
              <div className="inline-form">
                <input
                  className="field-input"
                  placeholder="Provider name (e.g. DeepSeek / OpenRouter)"
                  value={pName}
                  onChange={(e) => setPName(e.target.value)}
                  required
                />
                <CustomSelect
                  value={pType}
                  onChange={setPType}
                  options={[
                    { value: 'openai_compatible', label: 'OpenAI Compatible' },
                    { value: 'openai', label: 'OpenAI' },
                    { value: 'deepseek', label: 'DeepSeek' },
                    { value: 'doubao', label: 'Doubao (豆包 / 火山方舟)' },
                    { value: 'qwen', label: 'Qwen (通义千问 / DashScope)' },
                    { value: 'zhipu', label: 'Zhipu GLM (智谱)' },
                    { value: 'openrouter', label: 'OpenRouter' },
                    { value: 'gemini', label: 'Google Gemini' },
                    { value: 'anthropic', label: 'Anthropic Claude' },
                    { value: 'nvidia', label: 'NVIDIA NIM' },
                    { value: 'grok', label: 'xAI Grok' },
                    { value: 'ollama', label: 'Ollama (Local)' },
                  ]}
                />
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <span className="theme-card-desc">Capabilities:</span>
                {ALL_CAPABILITIES.map((cap) => {
                  const selected = mCapabilities.includes(cap);
                  return (
                    <button
                      key={cap}
                      type="button"
                      className={`settings-trigger ${selected ? 'active' : ''}`}
                      style={
                        selected
                          ? { borderColor: 'var(--accent)', color: 'var(--accent)', background: 'var(--accent-soft)' }
                          : undefined
                      }
                      onClick={() => toggleCapability(cap)}
                    >
                      {selected && <Check size={11} />}
                      <span>{CAPABILITY_LABELS[cap] || cap}</span>
                    </button>
                  );
                })}
              </div>
              <input
                className="field-input"
                placeholder={
                  pType === 'ollama'
                    ? 'Local model name (e.g. qwen2.5:7b / llama3.1)'
                    : 'Upstream model ID (e.g. deepseek-flash / gemini-2.5-flash)'
                }
                value={mModelId}
                onChange={(e) => setMModelId(e.target.value)}
                required
              />
              <input
                className="field-input"
                placeholder={
                  pType === 'ollama'
                    ? 'Ollama URL (default http://127.0.0.1:11434/v1)'
                    : pType === 'openrouter'
                      ? 'OpenRouter URL (default https://openrouter.ai/api/v1)'
                      : pType === 'deepseek'
                        ? 'DeepSeek URL (default https://api.deepseek.com/v1)'
                        : pType === 'doubao'
                          ? 'Doubao URL (default https://ark.cn-beijing.volces.com/api/v3)'
                          : pType === 'qwen'
                            ? 'Qwen URL (default https://dashscope.aliyuncs.com/compatible-mode/v1)'
                            : pType === 'zhipu'
                              ? 'Zhipu GLM URL (default https://open.bigmodel.cn/api/paas/v4)'
                              : 'Upstream Base URL (optional)'
                }
                value={pBaseUrl}
                onChange={(e) => setPBaseUrl(e.target.value)}
              />
              {pType !== 'ollama' && (() => {
                const matchedProvider = !editingModelId
                  ? providers.find(
                      (p) =>
                        p.name.toLowerCase() === (pName.trim() || pType).toLowerCase() &&
                        p.type === pType
                    )
                  : null;
                return (
                <>
                  {matchedProvider && (
                    <div
                      style={{
                        display: 'inline-flex',
                        gap: 4,
                        padding: 3,
                        borderRadius: 8,
                        background: 'var(--surface-hover)',
                        alignSelf: 'flex-start',
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setKeySourceMode('pool');
                          setPApiKey('');
                        }}
                        style={{
                          padding: '4px 10px',
                          borderRadius: 6,
                          border: 'none',
                          fontSize: 12,
                          cursor: 'pointer',
                          background: keySourceMode === 'pool' ? 'var(--accent)' : 'transparent',
                          color: keySourceMode === 'pool' ? 'var(--accent-ink)' : 'var(--ink-secondary)',
                        }}
                      >
                        使用已有厂商密钥池
                      </button>
                      <button
                        type="button"
                        onClick={() => setKeySourceMode('dedicated')}
                        style={{
                          padding: '4px 10px',
                          borderRadius: 6,
                          border: 'none',
                          fontSize: 12,
                          cursor: 'pointer',
                          background: keySourceMode === 'dedicated' ? 'var(--accent)' : 'transparent',
                          color: keySourceMode === 'dedicated' ? 'var(--accent-ink)' : 'var(--ink-secondary)',
                        }}
                      >
                        添加专属 Key（不入厂商池）
                      </button>
                    </div>
                  )}
                  {(!matchedProvider || keySourceMode === 'dedicated') && (
                  <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                    <input
                      className="field-input"
                      style={{ width: '100%', paddingRight: 36 }}
                      type={showApiKey ? 'text' : 'password'}
                      placeholder={
                        editingModelId
                          ? 'Add another API key to pool (optional)'
                          : matchedProvider
                            ? '输入该模型专属 API Key（仅此模型使用，不加入厂商密钥池）'
                            : 'API Key (required for new provider)'
                      }
                      value={pApiKey}
                      onChange={(e) => setPApiKey(e.target.value)}
                    />
                    <button
                      type="button"
                      className="icon-btn"
                      style={{ position: 'absolute', right: 5 }}
                      onClick={() => setShowApiKey((v) => !v)}
                      title={showApiKey ? 'Hide API key' : 'Show API key'}
                    >
                      {showApiKey ? <EyeOff size={14} /> : <Eye size={14} />}
                    </button>
                  </div>
                  )}
                </>
                );
              })()}
              <textarea
                className="composer-textarea"
                style={{ border: '0.75px solid var(--hairline)', padding: 8, borderRadius: 4 }}
                placeholder="System prompt (optional)"
                value={mSysPrompt}
                onChange={(e) => setMSysPrompt(e.target.value)}
                rows={2}
              />
              <div className="dialog-actions">
                <button className="settings-trigger" type="button" onClick={() => setAddModelOpen(false)}>
                  Cancel
                </button>
                <button className="send-btn" type="submit">
                  Save
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 添加 / 编辑用户弹窗 */}
      {userModalOpen && (
        <div className="modal-backdrop" style={{ zIndex: 62 }} onClick={() => setUserModalOpen(false)}>
          <div className="dialog-card" style={{ width: 'min(480px, 92vw)' }} onClick={(e) => e.stopPropagation()}>
            <div className="settings-row-top">
              <div className="dialog-title">{editingUserId ? 'Edit User' : 'Add User'}</div>
              <button className="icon-btn" onClick={() => setUserModalOpen(false)}>
                <X size={15} />
              </button>
            </div>
            <form
              className="settings-stack"
              onSubmit={async (e) => {
                e.preventDefault();
                const preset = ROLE_PRESETS[uRole] || ROLE_PRESETS.standard;
                if (editingUserId) {
                  await api.updateUser(editingUserId, {
                    role: uRole,
                    allowed_capabilities: preset.caps,
                    rpm_limit: uRpm,
                    max_concurrency: uConcurrency,
                    balance: uBalance,
                    is_vip: preset.isVip,
                    enabled: uEnabled,
                  });
                } else {
                  if (!uName.trim() || !uPass.trim()) return;
                  await api.createUser({
                    username: uName.trim(),
                    password: uPass,
                    role: uRole,
                    allowed_capabilities: preset.caps,
                    allowed_models: ['*'],
                    rpm_limit: uRpm,
                    max_concurrency: uConcurrency,
                    balance: uBalance,
                    is_vip: preset.isVip,
                  });
                }
                setUserModalOpen(false);
                setEditingUserId(null);
                await loadUsers();
              }}
            >
              <input
                className="field-input"
                placeholder="Username"
                value={uName}
                onChange={(e) => setUName(e.target.value)}
                disabled={Boolean(editingUserId)}
                required
              />
              {!editingUserId && (
                <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                  <input
                    className="field-input"
                    style={{ width: '100%', paddingRight: 36 }}
                    type={showUserPass ? 'text' : 'password'}
                    placeholder="Password"
                    value={uPass}
                    onChange={(e) => setUPass(e.target.value)}
                    required
                  />
                  <button
                    type="button"
                    className="icon-btn"
                    style={{ position: 'absolute', right: 5 }}
                    onClick={() => setShowUserPass((v) => !v)}
                    title={showUserPass ? 'Hide password' : 'Show password'}
                  >
                    {showUserPass ? <EyeOff size={14} /> : <Eye size={14} />}
                  </button>
                </div>
              )}
              <CustomSelect
                value={uRole}
                onChange={handleRoleChange}
                style={{ width: '100%' }}
                options={[
                  { value: 'standard', label: 'Standard (Text only)' },
                  { value: 'video', label: 'Video (Text + Image + Video)' },
                  { value: 'vip', label: 'VIP (All · High Concurrency)' },
                  { value: 'admin', label: 'Admin (Full Access)' },
                ]}
              />
              <div className="inline-form">
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <span className="theme-card-desc">{isZh ? '限流 (RPM)' : 'RPM Limit'}</span>
                  <input
                    className="field-input"
                    type="number"
                    min={1}
                    value={uRpm}
                    onChange={(e) => setURpm(Number(e.target.value))}
                  />
                </label>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <span className="theme-card-desc">{isZh ? '最大并发' : 'Max Concurrency'}</span>
                  <input
                    className="field-input"
                    type="number"
                    min={1}
                    value={uConcurrency}
                    onChange={(e) => setUConcurrency(Number(e.target.value))}
                  />
                </label>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <span className="theme-card-desc">{isZh ? '账户余额 (¥)' : 'Balance (¥)'}</span>
                  <input
                    className="field-input"
                    type="number"
                    step="0.01"
                    min={0}
                    value={uBalance}
                    onChange={(e) => setUBalance(Number(e.target.value))}
                  />
                </label>
              </div>
              {editingUserId && (() => {
                const editingUser = users.find((u) => u.id === editingUserId);
                const userKeys = editingUser?.api_keys ?? [];
                return (
                  <>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <div className="settings-row-top">
                        <span className="theme-card-desc">API Keys</span>
                        <button
                          type="button"
                          className="settings-trigger"
                          style={{ height: 26, fontSize: 11 }}
                          onClick={async () => {
                            await api.createUserKey(editingUserId, `Key #${userKeys.length + 1}`);
                            await loadUsers();
                          }}
                        >
                          <Plus size={11} />
                          <span>{isZh ? '新增 Key' : 'Add Key'}</span>
                        </button>
                      </div>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 140, overflowY: 'auto' }}>
                        {userKeys.map((k) => (
                          <div
                            key={k.id}
                            className="gw-test-row"
                            style={{ justifyContent: 'space-between', padding: '5px 8px' }}
                          >
                            <span style={{ fontSize: 12, fontFamily: 'var(--font-mono)' }}>
                              <strong>{k.name}</strong> · {k.api_key_masked}
                            </span>
                            <div style={{ display: 'flex', gap: 4 }}>
                              <button
                                type="button"
                                className="icon-btn"
                                title={isZh ? '复制完整 Key' : 'Copy full key'}
                                onClick={() => void copyText(`modal-k-${k.id}`, k.api_key)}
                              >
                                {copiedKey === `modal-k-${k.id}` ? <Check size={12} /> : <Copy size={12} />}
                              </button>
                              <button
                                type="button"
                                className="icon-btn"
                                title={isZh ? '删除 Key' : 'Delete key'}
                                onClick={async () => {
                                  await api.deleteUserKey(editingUserId, k.id);
                                  await loadUsers();
                                }}
                              >
                                <Trash2 size={12} />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>

                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5, color: 'var(--ink-secondary)' }}>
                      <input
                        type="checkbox"
                        checked={uEnabled}
                        onChange={(e) => setUEnabled(e.target.checked)}
                      />
                      <span>{isZh ? '启用该账号' : 'Account enabled'}</span>
                    </label>
                  </>
                );
              })()}
              <div className="dialog-actions">
                <button className="settings-trigger" type="button" onClick={() => setUserModalOpen(false)}>
                  Cancel
                </button>
                <button className="send-btn" type="submit">
                  Save
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {keysModalUserId && (() => {
        const targetUser = users.find((u) => u.id === keysModalUserId);
        if (!targetUser) return null;
        return (
          <div className="modal-backdrop" onClick={() => setKeysModalUserId(null)}>
            <div
              className="modal-card"
              style={{ width: 'min(520px, 92vw)', flexDirection: 'column', padding: 20, gap: 14 }}
              onClick={(e) => e.stopPropagation()}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  <KeyRound size={15} />
                  <strong>
                    {targetUser.username} · {isZh ? 'API Keys 管理' : 'API Keys'}
                  </strong>
                </div>
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <button
                    className="send-btn"
                    style={{ height: 28, padding: '0 10px', fontSize: 12 }}
                    onClick={async () => {
                      await api.createUserKey(
                        targetUser.id,
                        `Key #${(targetUser.api_keys?.length ?? 0) + 1}`
                      );
                      await loadUsers();
                    }}
                  >
                    <Plus size={12} />
                    <span>{isZh ? '签发新 Key' : 'New Key'}</span>
                  </button>
                  <button className="icon-btn" onClick={() => setKeysModalUserId(null)}>
                    <X size={15} />
                  </button>
                </div>
              </div>

              <div className="settings-list" style={{ maxHeight: 320, overflowY: 'auto' }}>
                {(targetUser.api_keys ?? []).length === 0 ? (
                  <div className="theme-card-desc" style={{ padding: 12 }}>
                    {isZh ? '暂无 API Key，点击右上角签发。' : 'No API keys yet.'}
                  </div>
                ) : (
                  (targetUser.api_keys ?? []).map((k) => (
                    <div key={k.id} className="settings-row-card">
                      <div className="settings-row-top">
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                          <strong style={{ fontSize: 12.5 }}>{k.name}</strong>
                          <span className="theme-card-desc" style={{ fontFamily: 'var(--font-mono)' }}>
                            {k.api_key_masked}
                          </span>
                        </div>
                        <div style={{ display: 'inline-flex', gap: 4 }}>
                          <button
                            className="icon-btn"
                            title={isZh ? '复制完整 Key' : 'Copy full key'}
                            onClick={() => void copyText(k.id, k.api_key)}
                          >
                            {copiedKey === k.id ? <Check size={13} /> : <Copy size={13} />}
                          </button>
                          <button
                            className="icon-btn"
                            title={isZh ? '删除 Key' : 'Delete key'}
                            onClick={async () => {
                              await api.deleteUserKey(targetUser.id, k.id);
                              await loadUsers();
                            }}
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {roleRulesOpen && (
        <div className="modal-backdrop" onClick={() => setRoleRulesOpen(false)}>
          <div
            className="modal-card"
            style={{
              width: 'min(720px, 92vw)',
              height: 'auto',
              flexDirection: 'column',
              padding: 18,
              gap: 12,
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <AlertCircle size={15} />
                <strong>{isZh ? '用户角色与权限规则' : 'User Roles & Permission Rules'}</strong>
              </div>
              <button className="icon-btn" onClick={() => setRoleRulesOpen(false)}>
                <X size={15} />
              </button>
            </div>
            <div
              style={{
                borderRadius: 12,
                background: 'var(--surface-sidebar)',
                padding: '6px 4px',
                overflowX: 'auto',
              }}
            >
              <table className="gw-rules-table">
                <thead>
                  <tr>
                    <th>{isZh ? '角色' : 'Role'}</th>
                    <th>{isZh ? '可用能力与权限' : 'Capabilities & Permissions'}</th>
                    <th>{isZh ? '默认配额' : 'Default Quota'}</th>
                    <th>{isZh ? '调度与安全规则' : 'Routing & Guardrails'}</th>
                  </tr>
                </thead>
                <tbody>
                  {[
                    {
                      role: 'admin',
                      name: isZh ? '管理员' : 'Admin',
                      caps: isZh ? '全部模型能力 + AI 网关控制台' : 'All capabilities + AI Gateway',
                      quota: isZh ? 'RPM 不限 / 20+ 并发' : 'Unlimited RPM / 20+ conc',
                      note: isZh ? '全局管理与优先调度' : 'Full control & priority',
                    },
                    {
                      role: 'standard',
                      name: isZh ? '普通用户' : 'Standard',
                      caps: isZh ? '仅文本对话（禁用图片/视觉）' : 'Text only (Image blocked)',
                      quota: isZh ? '20 RPM / 2 并发' : '20 RPM / 2 conc',
                      note: isZh ? '多模态模型也会拦截图片' : 'Blocks image on multimodal',
                    },
                    {
                      role: 'video',
                      name: isZh ? '视频用户' : 'Video',
                      caps: isZh ? '文本 + 图片 + 视频' : 'Text + Image + Video',
                      quota: isZh ? '60 RPM / 5 并发' : '60 RPM / 5 conc',
                      note: isZh ? '按余额扣减，归零熔断' : 'Balance-gated (402)',
                    },
                    {
                      role: 'vip',
                      name: isZh ? 'VIP 用户' : 'VIP',
                      caps: isZh ? '全部模型能力' : 'All model capabilities',
                      quota: isZh ? '300 RPM / 20 并发' : '300 RPM / 20 conc',
                      note: isZh ? '优先队列 + 多 Key 池分流' : 'Priority + key pool scaling',
                    },
                  ].map((item) => (
                    <tr key={item.role}>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                          <strong>{item.name}</strong>
                          <span className="key-chip">{item.role}</span>
                        </div>
                      </td>
                      <td style={{ fontWeight: 400 }}>{item.caps}</td>
                      <td
                        style={{
                          whiteSpace: 'nowrap',
                          fontFamily: 'var(--font-mono)',
                          fontSize: 12,
                          fontWeight: 400,
                        }}
                      >
                        {item.quota}
                      </td>
                      <td style={{ color: 'var(--ink-secondary)', fontWeight: 400 }}>{item.note}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div style={{ fontSize: 12, color: 'var(--ink-secondary)', padding: '0 4px' }}>
              {isZh
                ? '注：以上为角色默认预设，管理员编辑单个用户时可单独覆盖 RPM、最大并发、余额及模型白名单。'
                : 'Note: Role defaults above can be overridden per user (RPM, concurrency, balance, and model whitelist) when editing.'}
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={addKeyProviderId !== null}
        title="Add Upstream API Key"
        message="Add a new API key to this provider's key pool for VIP concurrency load balancing and failover."
        confirmText="Add"
        cancelText="Cancel"
        inputPlaceholder="sk-..."
        onConfirm={async (val) => {
          if (!addKeyProviderId || !val) return;
          const pid = addKeyProviderId;
          setAddKeyProviderId(null);
          await api.addProviderKey(pid, val);
          await loadModelsAndProviders();
        }}
        onCancel={() => setAddKeyProviderId(null)}
      />

      {/* 请求明细 JSON 详情弹窗 */}
      {logDetail && (() => {
        const formatJson = (raw: string) => {
          try {
            return JSON.stringify(JSON.parse(raw), null, 2);
          } catch {
            return raw;
          }
        };
        const extractContent = (raw: string) => {
          try {
            const parsed = JSON.parse(raw);
            if (parsed?.choices?.[0]?.message?.content) return String(parsed.choices[0].message.content);
            if (typeof parsed?.content === 'string') return parsed.content;
            if (parsed?.error?.message) return String(parsed.error.message);
            return JSON.stringify(parsed, null, 2);
          } catch {
            return raw;
          }
        };

        const extractRequestContent = (raw: string) => {
          try {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed?.messages)) {
              return parsed.messages
                .map((m: { role?: string; content?: unknown }) => {
                  const text =
                    typeof m.content === 'string'
                      ? m.content
                      : Array.isArray(m.content)
                        ? m.content
                            .map((part: { type?: string; text?: string; image_url?: { url?: string } }) =>
                              part.type === 'image_url'
                                ? `[Image: ${(part.image_url?.url || '').slice(0, 60)}]`
                                : part.text || ''
                            )
                            .join('\n')
                        : JSON.stringify(m.content);
                  return `[${m.role || 'user'}]\n${text}`;
                })
                .join('\n\n');
            }
            if (parsed?.input !== undefined) {
              return Array.isArray(parsed.input)
                ? parsed.input.map((x: unknown) => String(x)).join('\n')
                : String(parsed.input);
            }
            return JSON.stringify(parsed, null, 2);
          } catch {
            return raw;
          }
        };

        const dispatchText = formatJson(logDetail.dispatch_params_json);
        const reqText =
          reqViewMode === 'content'
            ? extractRequestContent(logDetail.request_json)
            : formatJson(logDetail.request_json);
        const respText =
          respViewMode === 'content'
            ? extractContent(logDetail.response_json)
            : formatJson(logDetail.response_json);

        return (
          <div className="modal-backdrop" style={{ zIndex: 65 }} onClick={() => setLogDetail(null)}>
            <div
              className="modal-card"
              style={{ height: 'min(620px, 88vh)', flexDirection: 'column', padding: 20, gap: 12 }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="modal-header">
                <span className="modal-breadcrumb">
                  REQUEST DETAIL // {logDetail.exposed_alias} · HTTP {logDetail.status_code}
                </span>
                <button className="icon-btn" onClick={() => setLogDetail(null)}>
                  <X size={16} />
                </button>
              </div>
              <div style={{ overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div>
                  <div className="settings-row-top" style={{ marginBottom: 4 }}>
                    <span className="theme-card-desc">Dispatch Params</span>
                    <button
                      className="icon-btn"
                      title="Copy"
                      onClick={() => void copyText('log-dispatch', dispatchText)}
                    >
                      {copiedKey === 'log-dispatch' ? <Check size={12} /> : <Copy size={12} />}
                    </button>
                  </div>
                  <pre className="gw-json-pre">{dispatchText}</pre>
                </div>

                <div>
                  <div className="settings-row-top" style={{ marginBottom: 4 }}>
                    <span className="theme-card-desc">Request</span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <div className="mode-segmented">
                        <button
                          className={`mode-seg-btn ${reqViewMode === 'json' ? 'active' : ''}`}
                          onClick={() => setReqViewMode('json')}
                        >
                          JSON
                        </button>
                        <button
                          className={`mode-seg-btn ${reqViewMode === 'content' ? 'active' : ''}`}
                          onClick={() => setReqViewMode('content')}
                        >
                          Content
                        </button>
                      </div>
                      <button
                        className="icon-btn"
                        title="Copy"
                        onClick={() => void copyText('log-req', reqText)}
                      >
                        {copiedKey === 'log-req' ? <Check size={12} /> : <Copy size={12} />}
                      </button>
                    </div>
                  </div>
                  <pre className="gw-json-pre">{reqText}</pre>
                </div>

                <div>
                  <div className="settings-row-top" style={{ marginBottom: 4 }}>
                    <span className="theme-card-desc">Response</span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <div className="mode-segmented">
                        <button
                          className={`mode-seg-btn ${respViewMode === 'json' ? 'active' : ''}`}
                          onClick={() => setRespViewMode('json')}
                        >
                          JSON
                        </button>
                        <button
                          className={`mode-seg-btn ${respViewMode === 'content' ? 'active' : ''}`}
                          onClick={() => setRespViewMode('content')}
                        >
                          Content
                        </button>
                      </div>
                      <button
                        className="icon-btn"
                        title="Copy"
                        onClick={() => void copyText('log-resp', respText)}
                      >
                        {copiedKey === 'log-resp' ? <Check size={12} /> : <Copy size={12} />}
                      </button>
                    </div>
                  </div>
                  <pre className="gw-json-pre">{respText}</pre>
                </div>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
