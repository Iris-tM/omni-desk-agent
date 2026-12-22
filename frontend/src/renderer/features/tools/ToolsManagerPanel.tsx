import React, { useEffect, useMemo, useState } from 'react';
import { FolderOpen, Plus, RefreshCw, Search, Shield, X } from 'lucide-react';
import {
  createLocalTool,
  listTools,
  openToolsFolder,
  reloadTools,
  updateToolEnabled,
  type ToolInfo,
} from '../../services/api';
import type { Lang } from '../../stores/i18n';

interface ToolsManagerPanelProps {
  lang: Lang;
}

const PAGE_SIZE = 10;

export const ToolsManagerPanel: React.FC<ToolsManagerPanelProps> = ({ lang }) => {
  const [tools, setTools] = useState<ToolInfo[]>([]);
  const [sandboxMode, setSandboxMode] = useState('approval-only');
  const [loading, setLoading] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [sourceFilter, setSourceFilter] = useState<'all' | 'builtin' | 'local' | 'mcp'>('all');
  const [page, setPage] = useState(1);

  const [addOpen, setAddOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newRisk, setNewRisk] = useState<'safe' | 'confirm' | 'dangerous'>('safe');
  const [newDeferred, setNewDeferred] = useState(true);
  const [newCode, setNewCode] = useState('');
  const [creating, setCreating] = useState(false);
  const [createErr, setCreateErr] = useState<string | null>(null);

  const fetchList = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await listTools();
      setTools(data.tools);
      setSandboxMode(data.sandbox.mode);
    } catch (err) {
      setError(String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchList();
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return tools.filter((t) => {
      if (sourceFilter !== 'all' && t.source !== sourceFilter) return false;
      if (q && !t.name.toLowerCase().includes(q) && !t.description.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [tools, query, sourceFilter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageItems = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const handleToggle = async (tool: ToolInfo) => {
    const next = !tool.enabled;
    setTools((prev) => prev.map((t) => (t.name === tool.name ? { ...t, enabled: next } : t)));
    try {
      await updateToolEnabled(tool.name, next);
    } catch {
      setTools((prev) => prev.map((t) => (t.name === tool.name ? { ...t, enabled: !next } : t)));
    }
  };

  const handleReload = async () => {
    setReloading(true);
    try {
      await reloadTools();
      await fetchList();
    } finally {
      setReloading(false);
    }
  };

  const handleOpenFolder = async () => {
    try {
      await openToolsFolder();
    } catch (err) {
      setError(String(err));
    }
  };

  const handleCreateTool = async () => {
    setCreateErr(null);
    if (!newName.trim()) {
      setCreateErr(lang === 'zh' ? '请填写工具名称（如 my_tool）' : 'Tool name is required');
      return;
    }
    setCreating(true);
    try {
      await createLocalTool({
        name: newName.trim(),
        description: newDesc.trim(),
        risk_level: newRisk,
        deferred: newDeferred,
        code: newCode,
      });
      setNewName('');
      setNewDesc('');
      setNewCode('');
      setAddOpen(false);
      await fetchList();
    } catch (err) {
      setCreateErr(err instanceof Error ? err.message : String(err));
    } finally {
      setCreating(false);
    }
  };

  const riskBadge = (risk: ToolInfo['risk_level']) => {
    const cfg =
      risk === 'safe'
        ? { bg: 'rgba(22, 163, 74, 0.14)', color: '#16a34a', label: 'safe' }
        : risk === 'confirm'
          ? { bg: 'rgba(217, 119, 6, 0.14)', color: '#d97706', label: 'confirm' }
          : { bg: 'rgba(217, 72, 72, 0.14)', color: '#d94848', label: 'dangerous' };
    return (
      <span
        style={{
          fontSize: 11,
          fontWeight: 600,
          padding: '2px 7px',
          borderRadius: 999,
          background: cfg.bg,
          color: cfg.color,
        }}
      >
        {cfg.label}
      </span>
    );
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <div>
          <h2 style={{ fontSize: 15, fontWeight: 500, marginBottom: 4 }}>
            {lang === 'zh' ? '工具管理' : 'Tool Management'}
          </h2>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--ink-muted)' }}>
            <Shield size={13} />
            <span>
              {sandboxMode === 'approval-only'
                ? lang === 'zh'
                  ? '沙盒状态：仅审批模式（Fail-Closed）'
                  : 'Sandbox: Approval-only (Fail-Closed)'
                : 'Sandbox: OS Sandbox'}
            </span>
          </div>
        </div>

        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <button
            type="button"
            className="icon-btn"
            aria-label={lang === 'zh' ? '添加本地工具' : 'Add local tool'}
            onClick={() => {
              setCreateErr(null);
              setAddOpen((v) => !v);
            }}
            style={{
              width: 30,
              height: 30,
              borderRadius: 8,
              background: addOpen ? 'var(--accent)' : 'var(--surface-hover)',
              color: addOpen ? 'var(--accent-ink)' : 'var(--ink-primary)',
            }}
          >
            {addOpen ? <X size={14} /> : <Plus size={14} />}
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label={lang === 'zh' ? '打开工具文件夹' : 'Open tools folder'}
            onClick={() => void handleOpenFolder()}
            style={{
              width: 30,
              height: 30,
              borderRadius: 8,
              background: 'var(--surface-hover)',
            }}
          >
            <FolderOpen size={14} />
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label={lang === 'zh' ? '重新加载工具' : 'Reload tools'}
            disabled={reloading}
            onClick={() => void handleReload()}
            style={{
              width: 30,
              height: 30,
              borderRadius: 8,
              background: 'var(--surface-hover)',
            }}
          >
            <RefreshCw size={14} />
          </button>
        </div>
      </div>

      {/* 内联添加本地工具表单 */}
      {addOpen && (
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
          <div style={{ fontSize: 13, fontWeight: 500, color: 'var(--ink-primary)' }}>
            {lang === 'zh' ? '新建本地扩展工具（自动生成 .py 并加载）' : 'Create Local Tool (.py)'}
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder={lang === 'zh' ? '工具名（snake_case，如 weather_query）' : 'Tool name (snake_case)'}
              style={{
                flex: 1,
                height: 30,
                padding: '0 10px',
                borderRadius: 8,
                border: 'none',
                outline: 'none',
                background: 'var(--surface-code)',
                color: 'var(--ink-primary)',
                fontSize: 12.5,
              }}
            />
            <div style={{ display: 'inline-flex', gap: 2, padding: 2, borderRadius: 8, background: 'var(--surface-code)' }}>
              {(['safe', 'confirm', 'dangerous'] as const).map((lvl) => (
                <button
                  key={lvl}
                  type="button"
                  onClick={() => setNewRisk(lvl)}
                  style={{
                    padding: '3px 8px',
                    borderRadius: 6,
                    border: 'none',
                    fontSize: 11.5,
                    cursor: 'pointer',
                    background: newRisk === lvl ? 'var(--accent)' : 'transparent',
                    color: newRisk === lvl ? 'var(--accent-ink)' : 'var(--ink-secondary)',
                  }}
                >
                  {lvl}
                </button>
              ))}
            </div>
          </div>
          <input
            value={newDesc}
            onChange={(e) => setNewDesc(e.target.value)}
            placeholder={lang === 'zh' ? '工具用途描述（供模型判断何时调用）' : 'Description for the model'}
            style={{
              width: '100%',
              height: 30,
              padding: '0 10px',
              borderRadius: 8,
              border: 'none',
              outline: 'none',
              background: 'var(--surface-code)',
              color: 'var(--ink-primary)',
              fontSize: 12.5,
            }}
          />
          <textarea
            value={newCode}
            onChange={(e) => setNewCode(e.target.value)}
            rows={4}
            placeholder={
              lang === 'zh'
                ? '可选：粘贴完整 Python Tool 类代码；留空将自动生成标准模板文件'
                : 'Optional: paste full Python Tool class code (leave blank for boilerplate)'
            }
            style={{
              width: '100%',
              padding: '8px 10px',
              borderRadius: 8,
              border: 'none',
              outline: 'none',
              background: 'var(--surface-code)',
              color: 'var(--ink-primary)',
              fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
              fontSize: 12,
              resize: 'vertical',
            }}
          />
          {createErr && <div style={{ fontSize: 12, color: '#d94848' }}>{createErr}</div>}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <button
              type="button"
              onClick={() => setNewDeferred((v) => !v)}
              style={{
                padding: '4px 10px',
                borderRadius: 7,
                border: 'none',
                fontSize: 12,
                cursor: 'pointer',
                background: 'var(--surface-active)',
                color: 'var(--ink-primary)',
              }}
            >
              {newDeferred
                ? lang === 'zh'
                  ? '加载模式：按需懒加载'
                  : 'Mode: Deferred'
                : lang === 'zh'
                  ? '加载模式：常驻核心'
                  : 'Mode: Eager'}
            </button>
            <button
              type="button"
              disabled={creating}
              onClick={() => void handleCreateTool()}
              style={{
                padding: '5px 14px',
                borderRadius: 8,
                border: 'none',
                fontSize: 12.5,
                fontWeight: 500,
                cursor: creating ? 'not-allowed' : 'pointer',
                background: 'var(--accent)',
                color: 'var(--accent-ink)',
                opacity: creating ? 0.6 : 1,
              }}
            >
              {creating ? (lang === 'zh' ? '创建中...' : 'Creating...') : lang === 'zh' ? '创建并加载' : 'Create & Load'}
            </button>
          </div>
        </div>
      )}

      {/* 搜索与来源筛选 */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <div style={{ position: 'relative', flex: 1 }}>
          <Search
            size={13}
            style={{ position: 'absolute', left: 9, top: '50%', transform: 'translateY(-50%)', color: 'var(--ink-muted)' }}
          />
          <input
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(1);
            }}
            placeholder={lang === 'zh' ? '搜索工具名或描述...' : 'Search tools...'}
            style={{
              width: '100%',
              height: 30,
              paddingLeft: 28,
              paddingRight: 10,
              borderRadius: 8,
              border: 'none',
              outline: 'none',
              background: 'var(--surface-hover)',
              color: 'var(--ink-primary)',
              fontSize: 12.5,
            }}
          />
        </div>
        {(['all', 'builtin', 'local', 'mcp'] as const).map((src) => (
          <button
            key={src}
            type="button"
            onClick={() => {
              setSourceFilter(src);
              setPage(1);
            }}
            style={{
              padding: '5px 9px',
              borderRadius: 8,
              border: 'none',
              fontSize: 12,
              cursor: 'pointer',
              background:
                sourceFilter === src
                  ? 'var(--accent)'
                  : 'var(--surface-hover)',
              color: sourceFilter === src ? 'var(--accent-ink)' : 'var(--ink-secondary)',
            }}
          >
            {src === 'all' ? (lang === 'zh' ? '全部' : 'All') : src}
          </button>
        ))}
      </div>

      {error && <div style={{ fontSize: 12, color: '#ef4444' }}>{error}</div>}

      {/* 合并无细线紧凑列表 */}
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
          <div style={{ fontSize: 12.5, color: 'var(--ink-muted)', padding: '12px 14px' }}>
            {lang === 'zh' ? '加载中...' : 'Loading...'}
          </div>
        ) : pageItems.length === 0 ? (
          <div style={{ fontSize: 12.5, color: 'var(--ink-muted)', padding: '12px 14px' }}>
            {lang === 'zh' ? '暂无匹配的工具' : 'No matching tools'}
          </div>
        ) : (
          pageItems.map((tool) => (
            <div
              key={tool.name}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                padding: '9px 14px',
              }}
            >
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <code style={{ fontSize: 12.5, fontWeight: 500, color: 'var(--ink-primary)' }}>{tool.name}</code>
                  {riskBadge(tool.risk_level)}
                  <span style={{ fontSize: 11, color: 'var(--ink-muted)' }}>{tool.source}</span>
                  {tool.deferred && (
                    <span
                      style={{
                        fontSize: 10.5,
                        padding: '1px 6px',
                        borderRadius: 999,
                        background: 'var(--surface-active)',
                        color: 'var(--ink-secondary)',
                      }}
                    >
                      {lang === 'zh' ? '懒加载' : 'deferred'}
                    </span>
                  )}
                </div>
                <div
                  style={{
                    fontSize: 12,
                    color: 'var(--ink-secondary)',
                    marginTop: 2,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {tool.description}
                </div>
              </div>

              <button
                type="button"
                onClick={() => void handleToggle(tool)}
                style={{
                  padding: '4px 10px',
                  borderRadius: 7,
                  border: 'none',
                  fontSize: 11.5,
                  cursor: 'pointer',
                  flexShrink: 0,
                  background: tool.enabled ? 'var(--accent)' : 'var(--surface-active)',
                  color: tool.enabled ? 'var(--accent-ink)' : 'var(--ink-secondary)',
                  fontWeight: tool.enabled ? 500 : 400,
                }}
              >
                {tool.enabled ? (lang === 'zh' ? '已启用' : 'On') : lang === 'zh' ? '已禁用' : 'Off'}
              </button>
            </div>
          ))
        )}
      </div>

      {/* 超过 10 条自动分页 */}
      {totalPages > 1 && (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 8, fontSize: 12 }}>
          <button
            type="button"
            disabled={safePage <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            style={{
              padding: '3px 9px',
              borderRadius: 6,
              border: 'none',
              background: 'var(--surface-hover)',
              color: 'var(--ink-primary)',
              cursor: safePage <= 1 ? 'not-allowed' : 'pointer',
              opacity: safePage <= 1 ? 0.5 : 1,
            }}
          >
            {lang === 'zh' ? '上一页' : 'Prev'}
          </button>
          <span style={{ color: 'var(--ink-muted)' }}>
            {safePage} / {totalPages}
          </span>
          <button
            type="button"
            disabled={safePage >= totalPages}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            style={{
              padding: '3px 9px',
              borderRadius: 6,
              border: 'none',
              background: 'var(--surface-hover)',
              color: 'var(--ink-primary)',
              cursor: safePage >= totalPages ? 'not-allowed' : 'pointer',
              opacity: safePage >= totalPages ? 0.5 : 1,
            }}
          >
            {lang === 'zh' ? '下一页' : 'Next'}
          </button>
        </div>
      )}
    </div>
  );
};
