import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  ArrowLeft,
  BookOpen,
  Code2,
  Copy,
  Check,
  Database,
  FileText,
  GitBranch,
  History,
  MessageSquarePlus,
  Plus,
  RefreshCw,
  Send,
  Settings,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { ModelOption } from '../../stores/appStore';
import type { Lang } from '../../stores/i18n';
import {
  kbApi,
  type KbCitation,
  type KbCollection,
  type KbDocument,
  type KbPreviewData,
  type KbSession,
  type KbSettingsResponse,
  type KbTrace,
} from './kbApi';

interface KnowledgeBaseAppProps {
  open: boolean;
  lang: Lang;
  models: ModelOption[];
  onClose: () => void;
}

interface KbMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  citations?: KbCitation[];
  trace?: KbTrace;
}

interface KbTooltipProps {
  label: string;
  subLabel?: string;
  placement?: 'top' | 'bottom';
  wrapperStyle?: React.CSSProperties;
  children: React.ReactNode;
}

const KbTooltip: React.FC<KbTooltipProps> = ({
  label,
  subLabel,
  placement = 'top',
  wrapperStyle,
  children,
}) => {
  const triggerRef = useRef<HTMLSpanElement | null>(null);
  const tipRef = useRef<HTMLDivElement | null>(null);
  const [hovered, setHovered] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number; ready: boolean }>({
    top: -9999,
    left: -9999,
    ready: false,
  });

  useLayoutEffect(() => {
    if (!hovered || !triggerRef.current || !tipRef.current) return;
    const anchor = triggerRef.current.getBoundingClientRect();
    const tip = tipRef.current.getBoundingClientRect();
    const gap = 7;
    const pad = 8;

    let top =
      placement === 'bottom'
        ? anchor.bottom + gap
        : anchor.top - tip.height - gap;

    if (placement === 'top' && top < pad) {
      top = anchor.bottom + gap;
    } else if (placement === 'bottom' && top + tip.height > window.innerHeight - pad) {
      top = anchor.top - tip.height - gap;
    }

    let left = anchor.left + anchor.width / 2 - tip.width / 2;
    left = Math.max(pad, Math.min(left, window.innerWidth - tip.width - pad));

    setCoords({ top, left, ready: true });
  }, [hovered, label, subLabel, placement]);

  useEffect(() => {
    if (!hovered) return;
    const dismiss = () => setHovered(false);
    window.addEventListener('scroll', dismiss, true);
    window.addEventListener('blur', dismiss);
    return () => {
      window.removeEventListener('scroll', dismiss, true);
      window.removeEventListener('blur', dismiss);
    };
  }, [hovered]);

  return (
    <span
      ref={triggerRef}
      onMouseEnter={() => {
        setCoords({ top: -9999, left: -9999, ready: false });
        setHovered(true);
      }}
      onMouseLeave={() => setHovered(false)}
      onMouseDown={() => setHovered(false)}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        ...wrapperStyle,
      }}
    >
      {children}
      {hovered &&
        label &&
        createPortal(
          <div
            ref={tipRef}
            role="tooltip"
            className="kb-floating-tooltip"
            style={{
              top: coords.top,
              left: coords.left,
              visibility: coords.ready ? 'visible' : 'hidden',
            }}
          >
            <div>{label}</div>
            {subLabel && <div className="kb-floating-tooltip-sub">{subLabel}</div>}
          </div>,
          document.body
        )}
    </span>
  );
};

function collapseSectionCitations(section: string, validIds: Set<number>): string {
  // 先保护行内代码 `...`，避免误改代码中的数组下标
  const inlineCodes: string[] = [];
  const masked = section.replace(/`[^`\n]+`/g, (code) => {
    const token = `\x00ICODE_${inlineCodes.length}\x00`;
    inlineCodes.push(code);
    return token;
  });

  const citeRe = /(?<![A-Za-z0-9_\\])([ \t]*)\[(\d{1,2})\](?!\()/g;
  const matches: Array<{ start: number; end: number; num: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = citeRe.exec(masked)) !== null) {
    const num = Number(m[2]);
    if (validIds.has(num)) {
      matches.push({ start: m.index, end: m.index + m[0].length, num });
    }
  }

  let result = masked;
  if (matches.length > 1) {
    const keep = new Set<number>();
    let activeIdx = 0;
    let activeNum = matches[0].num;

    for (let i = 1; i < matches.length; i++) {
      const gapText = masked.slice(matches[i - 1].end, matches[i].start);
      const hasRealContent = /[A-Za-z0-9\u4e00-\u9fff]/.test(gapText);

      if (!hasRealContent) {
        // 同一位置并列堆砌的角标（如 [1][2]）只保留第一个
        continue;
      }

      if (matches[i].num === activeNum) {
        // 同一段落/同源连续块内相同索引：移至该同源片段末尾，移除前句重复角标
        activeIdx = i;
      } else {
        // 切换到新来源索引：保留上一段末尾角标，开启新索引段
        keep.add(activeIdx);
        activeIdx = i;
        activeNum = matches[i].num;
      }
    }
    keep.add(activeIdx);

    let built = '';
    let cursor = 0;
    for (let i = 0; i < matches.length; i++) {
      if (keep.has(i)) continue;
      built += masked.slice(cursor, matches[i].start);
      cursor = matches[i].end;
    }
    built += masked.slice(cursor);
    result = built;
  }

  return result.replace(/\x00ICODE_(\d+)\x00/g, (_full, idxStr) => inlineCodes[Number(idxStr)] ?? '');
}

function injectCitationLinks(markdown: string, citations?: KbCitation[]): string {
  if (!citations || citations.length === 0) return markdown;
  const validIds = new Set(citations.map((c) => c.citation_index));

  // 保护三反引号代码块，不修改代码块内部内容
  const segments = markdown.split(/(```[\s\S]*?```)/g);
  const listBlockRe = /^\s*(?:[-*+]|\d+[.)])\s/;
  const headingRe = /^\s*#{1,6}\s/;

  return segments
    .map((seg, idx) => {
      if (idx % 2 === 1) return seg;

      // 按空行切分段落；连续列表项（即使中间有空行）合并为同一列表块做同源角标归并
      const rawParts = seg.split(/(\n[ \t]*\n+)/);
      const mergedBlocks: Array<{ text: string; isSep: boolean }> = [];

      for (let i = 0; i < rawParts.length; i++) {
        const part = rawParts[i];
        if (i % 2 === 1) {
          mergedBlocks.push({ text: part, isSep: true });
          continue;
        }
        const prevBlock = mergedBlocks.length >= 2 ? mergedBlocks[mergedBlocks.length - 2] : null;
        if (
          prevBlock &&
          !prevBlock.isSep &&
          !headingRe.test(part) &&
          listBlockRe.test(prevBlock.text.trimStart()) &&
          listBlockRe.test(part.trimStart())
        ) {
          const sep = mergedBlocks.pop()!;
          prevBlock.text += sep.text + part;
        } else {
          mergedBlocks.push({ text: part, isSep: false });
        }
      }

      const normalized = mergedBlocks
        .map((b) => {
          if (b.isSep) return b.text;
          // 若同一块内含多级标题，按标题行再细分
          const subSections = b.text.split(/(?=^\s*#{1,6}\s)/m);
          return subSections.map((sub) => collapseSectionCitations(sub, validIds)).join('');
        })
        .join('');

      // 将保留下来的有效角标转为可点击行内链接（排除 \sqrt[3] 与变量下标 a[1]）
      return normalized.replace(/(?<![A-Za-z0-9_\\])\[(\d{1,2})\](?!\()/g, (full, numStr) => {
        const num = Number(numStr);
        if (!validIds.has(num)) return full;
        return `[${num}](#kb-cite-${num})`;
      });
    })
    .join('');
}

function renderFileBadge(fileType: string) {
  const ext = fileType.toLowerCase();
  const cfg =
    ext === 'pdf'
      ? { bg: '#dc2626', color: '#ffffff', label: 'PDF' }
      : ext === 'docx' || ext === 'doc'
        ? { bg: '#2563eb', color: '#ffffff', label: 'DOC' }
        : ext === 'xlsx' || ext === 'xls' || ext === 'csv'
          ? { bg: '#16a34a', color: '#ffffff', label: 'XLS' }
          : { bg: 'var(--surface-active)', color: 'var(--ink-secondary)', label: ext.toUpperCase().slice(0, 3) || 'TXT' };
  return (
    <span
      style={{
        width: 30,
        height: 22,
        borderRadius: 6,
        flexShrink: 0,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        fontSize: 10,
        fontWeight: 700,
        letterSpacing: '0.02em',
        background: cfg.bg,
        color: cfg.color,
      }}
    >
      {cfg.label}
    </span>
  );
}

export const KnowledgeBaseApp: React.FC<KnowledgeBaseAppProps> = ({
  open,
  lang,
  models,
  onClose,
}) => {
  const [collections, setCollections] = useState<KbCollection[]>([]);
  const [activeKbId, setActiveKbId] = useState<string | null>(null);
  const [docs, setDocs] = useState<KbDocument[]>([]);
  const [newKbName, setNewKbName] = useState('');
  const [creatingKb, setCreatingKb] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadQueue, setUploadQueue] = useState<
    Array<{ id: string; filename: string; progress: number; status: 'pending' | 'uploading' | 'error'; error?: string }>
  >([]);

  const [messages, setMessages] = useState<KbMessage[]>([]);
  const [sessions, setSessions] = useState<KbSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [question, setQuestion] = useState('');
  const [selectedModel, setSelectedModel] = useState<string>('');
  const [streaming, setStreaming] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // 弹窗状态
  const [preview, setPreview] = useState<KbPreviewData | null>(null);
  const [previewTab, setPreviewTab] = useState<'markdown' | 'chunks'>('markdown');
  const [activeChunkIndex, setActiveChunkIndex] = useState<number | null>(null);
  const [traceModal, setTraceModal] = useState<KbTrace | null>(null);
  const [jsonModal, setJsonModal] = useState<KbTrace | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<'models' | 'prompts' | 'ocr' | 'storage'>('models');
  const [kbSettings, setKbSettings] = useState<KbSettingsResponse | null>(null);
  const [savingSettings, setSavingSettings] = useState(false);
  const [reindexing, setReindexing] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!selectedModel && models.length > 0) {
      setSelectedModel(models[0].id);
    }
  }, [models, selectedModel]);

  const loadCollections = async () => {
    const list = await kbApi.listCollections();
    setCollections(list);
    if (list.length > 0 && (!activeKbId || !list.some((c) => c.id === activeKbId))) {
      setActiveKbId(list[0].id);
    }
  };

  useEffect(() => {
    if (preview && previewTab === 'chunks' && activeChunkIndex !== null) {
      const el = document.getElementById(`kb-preview-chunk-${activeChunkIndex}`);
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [preview, previewTab, activeChunkIndex]);

  useEffect(() => {
    if (open) {
      void loadCollections();
    }
  }, [open]);

  const loadSessionMessages = async (kbId: string, sid?: string) => {
    const rows = await kbApi.listMessages(kbId, sid);
    setMessages(
      rows.map((r) => ({
        id: r.id,
        role: r.role,
        content: r.content,
        citations: r.citations ?? undefined,
        trace: r.trace ?? undefined,
      }))
    );
  };

  useEffect(() => {
    if (!open || !activeKbId) {
      setDocs([]);
      setSessions([]);
      setActiveSessionId(null);
      setMessages([]);
      return;
    }
    void kbApi.listDocuments(activeKbId).then(setDocs);
    void kbApi.listSessions(activeKbId).then((list) => {
      setSessions(list);
      if (list.length > 0) {
        setActiveSessionId(list[0].id);
        void loadSessionMessages(activeKbId, list[0].id);
      } else {
        setActiveSessionId(null);
        setMessages([]);
      }
    });
  }, [open, activeKbId]);

  if (!open) return null;

  const activeKb = collections.find((c) => c.id === activeKbId) ?? null;

  const handleCreateKb = async () => {
    if (!newKbName.trim()) return;
    setCreatingKb(true);
    try {
      const created = await kbApi.createCollection(newKbName.trim());
      setNewKbName('');
      await loadCollections();
      setActiveKbId(created.id);
    } finally {
      setCreatingKb(false);
    }
  };

  const handleUploadFiles = async (files: FileList | null) => {
    if (!files || !activeKbId) return;
    const arr = Array.from(files);
    const items = arr.map((f, i) => ({
      id: `up-${Date.now()}-${i}`,
      filename: f.name,
      progress: 15,
      status: 'pending' as const,
    }));
    setUploadQueue((prev) => [...items, ...prev]);
    setUploading(true);
    try {
      for (let i = 0; i < arr.length; i++) {
        const f = arr[i];
        const qItem = items[i];
        setUploadQueue((prev) =>
          prev.map((x) => (x.id === qItem.id ? { ...x, status: 'uploading', progress: 45 } : x))
        );
        const timer = setInterval(() => {
          setUploadQueue((prev) =>
            prev.map((x) =>
              x.id === qItem.id && x.status === 'uploading' && x.progress < 90
                ? { ...x, progress: x.progress + 8 }
                : x
            )
          );
        }, 350);
        try {
          await kbApi.uploadDocument(activeKbId, f);
          clearInterval(timer);
          setUploadQueue((prev) => prev.filter((x) => x.id !== qItem.id));
          setDocs(await kbApi.listDocuments(activeKbId));
          await loadCollections();
        } catch (err) {
          clearInterval(timer);
          setUploadQueue((prev) =>
            prev.map((x) =>
              x.id === qItem.id
                ? { ...x, status: 'error', progress: 100, error: err instanceof Error ? err.message : String(err) }
                : x
            )
          );
        }
      }
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleAsk = async () => {
    const q = question.trim();
    if (!q || !activeKbId || !selectedModel || streaming) return;
    const userMsg: KbMessage = { id: `u-${Date.now()}`, role: 'user', content: q };
    const replyId = `a-${Date.now() + 1}`;
    const history = messages.map((m) => ({ role: m.role, content: m.content }));
    setMessages((prev) => [...prev, userMsg, { id: replyId, role: 'assistant', content: '' }]);
    setQuestion('');
    setStreaming(true);

    try {
      await kbApi.streamChat(
        activeKbId,
        selectedModel,
        q,
        history,
        {
          onSession: (sid) => {
            setActiveSessionId(sid);
            void kbApi.listSessions(activeKbId).then(setSessions);
          },
          onDelta: (delta) => {
            setMessages((prev) =>
              prev.map((m) => (m.id === replyId ? { ...m, content: m.content + delta } : m))
            );
          },
          onCitations: (citations) => {
            setMessages((prev) =>
              prev.map((m) => (m.id === replyId ? { ...m, citations } : m))
            );
          },
          onTrace: (trace) => {
            setMessages((prev) =>
              prev.map((m) => (m.id === replyId ? { ...m, trace } : m))
            );
          },
          onError: (err) => {
            setMessages((prev) =>
              prev.map((m) => (m.id === replyId ? { ...m, content: `${m.content}\n\n> ${err}` } : m))
            );
          },
        },
        activeSessionId
      );
    } finally {
      setStreaming(false);
    }
  };

  const openSettings = async () => {
    setSettingsOpen(true);
    setKbSettings(await kbApi.getSettings());
  };

  const updateSettingField = (key: string, value: unknown) => {
    setKbSettings((prev) =>
      prev ? { ...prev, settings: { ...prev.settings, [key]: value } } : prev
    );
  };

  const saveSettingsNow = async (patch?: Record<string, unknown>) => {
    if (!kbSettings) return;
    setSavingSettings(true);
    try {
      const updated = await kbApi.updateSettings(patch ?? kbSettings.settings);
      setKbSettings((prev) => (prev ? { ...prev, settings: updated } : prev));
    } finally {
      setSavingSettings(false);
    }
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 800,
        display: 'flex',
        background: 'var(--bg-center)',
        color: 'var(--ink-primary)',
        WebkitAppRegion: 'no-drag',
      } as React.CSSProperties}
    >
      {/* 左栏：知识库列表 + 设置 */}
      <aside
        style={{
          width: 240,
          background: 'var(--surface-sidebar)',
          display: 'flex',
          flexDirection: 'column',
          padding: '38px 12px 12px',
          gap: 10,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <KbTooltip label={lang === 'zh' ? '返回主对话界面' : 'Back to main chat'} placement="bottom">
            <button
              type="button"
              className="kb-btn-subtle"
              onClick={onClose}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                padding: '5px 10px',
                borderRadius: 8,
                border: 'none',
                background: 'var(--surface-hover)',
                color: 'var(--ink-primary)',
                fontSize: 12.5,
                cursor: 'pointer',
              }}
            >
              <ArrowLeft size={14} />
              <span>{lang === 'zh' ? '返回对话' : 'Back'}</span>
            </button>
          </KbTooltip>
          <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>Qdrant</span>
        </div>

        <div style={{ display: 'flex', gap: 6 }}>
          <input
            value={newKbName}
            onChange={(e) => setNewKbName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void handleCreateKb();
            }}
            placeholder={lang === 'zh' ? '新建知识库名称...' : 'New KB name...'}
            style={{
              flex: 1,
              height: 30,
              padding: '0 9px',
              borderRadius: 8,
              border: 'none',
              outline: 'none',
              background: 'var(--surface-hover)',
              color: 'var(--ink-primary)',
              fontSize: 12.5,
            }}
          />
          <KbTooltip
            label={
              !newKbName.trim()
                ? lang === 'zh'
                  ? '输入名称后新建知识库'
                  : 'Enter a name to create KB'
                : lang === 'zh'
                  ? '新建知识库'
                  : 'Create KB'
            }
          >
            <button
              type="button"
              disabled={creatingKb || !newKbName.trim()}
              onClick={() => void handleCreateKb()}
              style={{
                width: 30,
                height: 30,
                borderRadius: 8,
                border: 'none',
                background: 'var(--accent)',
                color: 'var(--accent-ink)',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: !newKbName.trim() ? 'not-allowed' : 'pointer',
                opacity: !newKbName.trim() ? 0.5 : 1,
              }}
            >
              <Plus size={14} />
            </button>
          </KbTooltip>
        </div>

        <div style={{ flex: 1, overflow: 'auto', display: 'flex', flexDirection: 'column', gap: 4 }}>
          {collections.map((c) => {
            const active = c.id === activeKbId;
            return (
              <div
                key={c.id}
                className={`kb-list-item ${active ? 'active' : ''}`}
                onClick={() => setActiveKbId(c.id)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 6,
                  padding: '8px 10px',
                  borderRadius: 9,
                  cursor: 'pointer',
                  background: active ? 'var(--surface-active)' : 'transparent',
                  color: 'var(--ink-primary)',
                }}
              >
                <KbTooltip
                  label={c.name}
                  subLabel={lang === 'zh' ? '点击切换至该知识库' : 'Click to switch KB'}
                  wrapperStyle={{ minWidth: 0, flex: 1 }}
                >
                  <div style={{ minWidth: 0, width: '100%', display: 'flex', alignItems: 'center', gap: 8 }}>
                    <BookOpen size={14} style={{ color: 'var(--ink-muted)', flexShrink: 0 }} />
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {c.name}
                      </div>
                      <div style={{ fontSize: 11, color: 'var(--ink-muted)' }}>{c.doc_count} 份资料</div>
                    </div>
                  </div>
                </KbTooltip>
                <KbTooltip label={lang === 'zh' ? '删除知识库' : 'Delete KB'}>
                  <button
                    type="button"
                    className="kb-icon-btn danger"
                    aria-label={lang === 'zh' ? '删除知识库' : 'Delete KB'}
                    onClick={(e) => {
                      e.stopPropagation();
                      void kbApi.deleteCollection(c.id).then(loadCollections);
                    }}
                  >
                    <Trash2 size={13} />
                  </button>
                </KbTooltip>
              </div>
            );
          })}
        </div>

        <KbTooltip
          label={lang === 'zh' ? '配置模型、提示词、OCR 与向量索引' : 'Configure models, prompts, OCR & index'}
          wrapperStyle={{ width: '100%' }}
        >
          <button
            type="button"
            className="kb-btn-subtle"
            onClick={() => void openSettings()}
            style={{
              width: '100%',
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              padding: '8px 10px',
              borderRadius: 9,
              border: 'none',
              background: 'var(--surface-hover)',
              color: 'var(--ink-primary)',
              fontSize: 12.5,
              cursor: 'pointer',
            }}
          >
            <Settings size={14} />
            <span>{lang === 'zh' ? '知识库设置' : 'KB Settings'}</span>
          </button>
        </KbTooltip>
      </aside>

      {/* 中栏：当前知识库资料列表 */}
      <section
        style={{
          width: 300,
          background: 'var(--surface-elevated)',
          borderRight: '1px solid var(--surface-active)',
          display: 'flex',
          flexDirection: 'column',
          padding: '38px 14px 14px',
          gap: 10,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <div style={{ fontSize: 14, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {activeKb ? activeKb.name : lang === 'zh' ? '请先创建知识库' : 'Create a KB'}
          </div>
          {activeKb && (
            <>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".pdf,.docx,.md,.txt,.csv,.xlsx"
                style={{ display: 'none' }}
                onChange={(e) => void handleUploadFiles(e.target.files)}
              />
              <KbTooltip
                label={lang === 'zh' ? '支持 PDF / Word / Excel / CSV / MD / TXT' : 'Supports PDF / Word / Excel / CSV / MD / TXT'}
                placement="bottom"
              >
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => fileInputRef.current?.click()}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 5,
                    padding: '5px 10px',
                    borderRadius: 8,
                    border: 'none',
                    background: 'var(--accent)',
                    color: 'var(--accent-ink)',
                    fontSize: 12,
                    fontWeight: 500,
                    cursor: uploading ? 'not-allowed' : 'pointer',
                    flexShrink: 0,
                  }}
                >
                  <Upload size={13} />
                  <span>{uploading ? '解析中...' : '上传资料'}</span>
                </button>
              </KbTooltip>
            </>
          )}
        </div>

        <div style={{ flex: 1, overflow: 'auto', display: 'flex', flexDirection: 'column', gap: 6 }}>
          {uploadQueue.map((item) => (
            <div
              key={item.id}
              style={{
                padding: '9px 10px',
                borderRadius: 10,
                background: 'var(--surface-hover)',
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
                  <FileText size={14} style={{ color: 'var(--accent)', flexShrink: 0 }} />
                  <span style={{ fontSize: 12.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {item.filename}
                  </span>
                </div>
                <span style={{ fontSize: 11, color: item.status === 'error' ? '#d94848' : 'var(--ink-muted)', flexShrink: 0 }}>
                  {item.status === 'error' ? '失败' : item.status === 'uploading' ? `${item.progress}%` : '排队中'}
                </span>
              </div>
              <div style={{ height: 4, borderRadius: 999, background: 'var(--surface-active)', overflow: 'hidden' }}>
                <div
                  style={{
                    width: `${item.progress}%`,
                    height: '100%',
                    borderRadius: 999,
                    background: item.status === 'error' ? '#d94848' : 'var(--accent)',
                    transition: 'width 0.25s ease',
                  }}
                />
              </div>
              <div style={{ fontSize: 11, color: item.status === 'error' ? '#d94848' : 'var(--ink-muted)' }}>
                {item.status === 'error'
                  ? item.error || '解析失败'
                  : item.status === 'uploading'
                    ? '解析文本、切分向量并写入 Qdrant...'
                    : '等待处理...'}
              </div>
            </div>
          ))}

          {docs.length === 0 && uploadQueue.length === 0 ? (
            <div style={{ fontSize: 12.5, color: 'var(--ink-muted)', padding: '20px 0', textAlign: 'center' }}>
              {activeKb ? '点击右上角上传 PDF / Word / Excel / MD / TXT' : '左侧新建或选择一个知识库'}
            </div>
          ) : (
            docs.map((d) => (
              <div
                key={d.id}
                className="kb-doc-card"
                onClick={() =>
                  void kbApi.previewDocument(d.id).then((data) => {
                    setActiveChunkIndex(null);
                    setPreview(data);
                    setPreviewTab('markdown');
                  })
                }
              >
                <KbTooltip
                  label={d.filename}
                  subLabel={lang === 'zh' ? '点击预览提取内容与向量分块' : 'Click to preview content & chunks'}
                  wrapperStyle={{ minWidth: 0, flex: 1 }}
                >
                  <div style={{ minWidth: 0, width: '100%', display: 'flex', alignItems: 'center', gap: 9 }}>
                    {renderFileBadge(d.file_type)}
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 12.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {d.filename}
                      </div>
                      <div style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                        {d.chunk_count} 块
                      </div>
                    </div>
                  </div>
                </KbTooltip>
                <KbTooltip label={lang === 'zh' ? '删除资料' : 'Delete document'}>
                  <button
                    type="button"
                    className="kb-icon-btn danger"
                    aria-label={lang === 'zh' ? '删除资料' : 'Delete document'}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (!activeKbId) return;
                      void kbApi.deleteDocument(d.id).then(async () => {
                        setDocs(await kbApi.listDocuments(activeKbId));
                        await loadCollections();
                      });
                    }}
                  >
                    <Trash2 size={13} />
                  </button>
                </KbTooltip>
              </div>
            ))
          )}
        </div>
      </section>

      {/* 右栏：知识库 RAG 问答流 */}
      <main style={{ flex: 1, display: 'flex', flexDirection: 'column', padding: '38px 16px 16px', gap: 12, minWidth: 0, position: 'relative' }}>
        {activeKb && (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <div style={{ fontSize: 13, color: 'var(--ink-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {sessions.find((s) => s.id === activeSessionId)?.title || (lang === 'zh' ? '新对话' : 'New Chat')}
            </div>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <KbTooltip label={lang === 'zh' ? '新建对话' : 'New Chat'} placement="bottom">
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={lang === 'zh' ? '新建对话' : 'New Chat'}
                  onClick={() => {
                    setActiveSessionId(null);
                    setMessages([]);
                    setHistoryOpen(false);
                  }}
                  style={{ width: 30, height: 30, borderRadius: 8, background: 'var(--surface-hover)' }}
                >
                  <MessageSquarePlus size={14} />
                </button>
              </KbTooltip>
              <KbTooltip label={lang === 'zh' ? '历史对话记录' : 'Chat History'} placement="bottom">
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={lang === 'zh' ? '历史对话记录' : 'Chat History'}
                  onClick={() => setHistoryOpen((v) => !v)}
                  style={{
                    width: 30,
                    height: 30,
                    borderRadius: 8,
                    background: historyOpen ? 'var(--accent)' : 'var(--surface-hover)',
                    color: historyOpen ? 'var(--accent-ink)' : 'var(--ink-primary)',
                  }}
                >
                  <History size={14} />
                </button>
              </KbTooltip>
            </div>
          </div>
        )}

        {historyOpen && activeKb && (
          <div
            style={{
              position: 'absolute',
              top: 74,
              right: 16,
              width: 280,
              maxHeight: 320,
              overflow: 'auto',
              zIndex: 20,
              borderRadius: 12,
              background: 'var(--surface-modal)',
              boxShadow: '0 10px 30px rgba(0,0,0,0.18)',
              padding: 6,
              display: 'flex',
              flexDirection: 'column',
              gap: 2,
            }}
          >
            {sessions.length === 0 ? (
              <div style={{ padding: '12px 10px', fontSize: 12, color: 'var(--ink-muted)', textAlign: 'center' }}>
                暂无历史对话
              </div>
            ) : (
              sessions.map((s) => (
                <div
                  key={s.id}
                  className={`kb-list-item ${s.id === activeSessionId ? 'active' : ''}`}
                  onClick={() => {
                    setActiveSessionId(s.id);
                    setHistoryOpen(false);
                    void loadSessionMessages(activeKb.id, s.id);
                  }}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 6,
                    padding: '7px 10px',
                    borderRadius: 8,
                    cursor: 'pointer',
                    background: s.id === activeSessionId ? 'var(--surface-active)' : 'transparent',
                  }}
                >
                  <span style={{ fontSize: 12.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {s.title}
                  </span>
                  <KbTooltip label={lang === 'zh' ? '删除对话记录' : 'Delete chat'}>
                    <button
                      type="button"
                      className="kb-icon-btn danger"
                      aria-label={lang === 'zh' ? '删除对话记录' : 'Delete chat'}
                      onClick={(e) => {
                        e.stopPropagation();
                        void kbApi.deleteSession(s.id).then(async () => {
                          const next = await kbApi.listSessions(activeKb.id);
                          setSessions(next);
                          if (activeSessionId === s.id) {
                            setActiveSessionId(null);
                            setMessages([]);
                          }
                        });
                      }}
                    >
                      <Trash2 size={12} />
                    </button>
                  </KbTooltip>
                </div>
              ))
            )}
          </div>
        )}
        <div style={{ flex: 1, overflow: 'auto', display: 'flex', flexDirection: 'column', gap: 14 }}>
          {messages.length === 0 ? (
            <div style={{ margin: 'auto', textAlign: 'center', color: 'var(--ink-muted)', fontSize: 13 }}>
              <Database size={28} style={{ opacity: 0.45, marginBottom: 8 }} />
              <div>基于当前知识库提问，支持 Qdrant 混合检索、引用角标与探索链路图谱</div>
            </div>
          ) : (
            messages.map((m) => (
              <div
                key={m.id}
                style={{
                  alignSelf: m.role === 'user' ? 'flex-end' : 'flex-start',
                  maxWidth: m.role === 'user' ? '75%' : '92%',
                  padding: m.role === 'user' ? '9px 14px' : '4px 0',
                  borderRadius: 12,
                  background: m.role === 'user' ? 'var(--surface-hover)' : 'transparent',
                }}
              >
                {m.role === 'assistant' && m.trace && (
                  <div style={{ fontSize: 11.5, color: 'var(--ink-muted)', marginBottom: 4 }}>
                    用时 {(m.trace.total_ms / 1000).toFixed(2)}s
                  </div>
                )}
                <div className="msg-assistant-body" style={{ fontSize: 13.5, lineHeight: 1.65 }}>
                  <ReactMarkdown
                    remarkPlugins={[remarkGfm]}
                    components={{
                      a: ({ href, children, ...props }) => {
                        if (href && href.startsWith('#kb-cite-')) {
                          const idx = Number(href.slice('#kb-cite-'.length));
                          const cite = m.citations?.find((c) => c.citation_index === idx);
                          return (
                            <sup style={{ margin: '0 2px', verticalAlign: 'super', fontSize: '0.75em' }}>
                              <KbTooltip
                                label={cite ? `${cite.filename} · 分块 #${cite.chunk_index}` : `引用 ${idx}`}
                                subLabel={cite ? (lang === 'zh' ? '点击定位查看原分块' : 'Click to inspect chunk') : undefined}
                              >
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (!cite) return;
                                    void kbApi.previewDocument(cite.doc_id).then((data) => {
                                      setActiveChunkIndex(cite.chunk_index);
                                      setPreview(data);
                                      setPreviewTab('chunks');
                                    });
                                  }}
                                  style={{
                                    border: 'none',
                                    background: 'var(--accent-soft)',
                                    color: 'var(--accent)',
                                    borderRadius: 4,
                                    padding: '0 4px',
                                    fontSize: 'inherit',
                                    fontWeight: 600,
                                    cursor: 'pointer',
                                    lineHeight: 1.3,
                                  }}
                                >
                                  [{children}]
                                </button>
                              </KbTooltip>
                            </sup>
                          );
                        }
                        return (
                          <a href={href} target="_blank" rel="noreferrer" {...props}>
                            {children}
                          </a>
                        );
                      },
                    }}
                  >
                    {injectCitationLinks(m.content || (streaming ? '检索与生成中...' : ''), m.citations)}
                  </ReactMarkdown>
                </div>

                {m.role === 'assistant' && m.trace && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 8 }}>
                    <KbTooltip label={lang === 'zh' ? '复制回答内容' : 'Copy answer'}>
                      <button
                        type="button"
                        className="kb-trace-action"
                        onClick={() => {
                          void navigator.clipboard.writeText(m.content);
                          setCopiedId(m.id);
                          setTimeout(() => setCopiedId(null), 1200);
                        }}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 4,
                          border: 'none',
                          background: 'transparent',
                          color: 'var(--ink-muted)',
                          fontSize: 12,
                          cursor: 'pointer',
                        }}
                      >
                        {copiedId === m.id ? <Check size={12} /> : <Copy size={12} />}
                        <span>复制</span>
                      </button>
                    </KbTooltip>
                    <KbTooltip label={lang === 'zh' ? '查看 RAG 检索与耗时链路图谱' : 'Inspect RAG pipeline trace'}>
                      <button
                        type="button"
                        className="kb-trace-action"
                        onClick={() => setTraceModal(m.trace!)}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 4,
                          border: 'none',
                          background: 'transparent',
                          color: 'var(--ink-muted)',
                          fontSize: 12,
                          cursor: 'pointer',
                        }}
                      >
                        <GitBranch size={12} />
                        <span>探索链路图</span>
                      </button>
                    </KbTooltip>
                    <KbTooltip label={lang === 'zh' ? '查看完整链路追踪 JSON' : 'View raw trace JSON'}>
                      <button
                        type="button"
                        className="kb-trace-action"
                        onClick={() => setJsonModal(m.trace!)}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 4,
                          border: 'none',
                          background: 'transparent',
                          color: 'var(--ink-muted)',
                          fontSize: 12,
                          cursor: 'pointer',
                        }}
                      >
                        <Code2 size={12} />
                        <span>链路 JSON</span>
                      </button>
                    </KbTooltip>
                  </div>
                )}
              </div>
            ))
          )}
        </div>

        {/* 底部问答输入区 */}
        <div
          style={{
            borderRadius: 12,
            background: 'var(--surface-hover)',
            padding: '10px 12px',
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
          }}
        >
          <textarea
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void handleAsk();
              }
            }}
            rows={2}
            placeholder={activeKb ? `基于「${activeKb.name}」提问... (Enter 发送)` : '请先在左侧新建知识库'}
            style={{
              width: '100%',
              border: 'none',
              outline: 'none',
              background: 'transparent',
              color: 'var(--ink-primary)',
              fontSize: 13.5,
              resize: 'none',
            }}
          />
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <select
              value={selectedModel}
              onChange={(e) => setSelectedModel(e.target.value)}
              style={{
                border: 'none',
                borderRadius: 8,
                padding: '4px 8px',
                background: 'var(--surface-code)',
                color: 'var(--ink-primary)',
                fontSize: 12,
                outline: 'none',
              }}
            >
              {models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.displayName}
                </option>
              ))}
            </select>
            <KbTooltip
              label={
                !activeKb
                  ? lang === 'zh'
                    ? '请先选择或创建知识库'
                    : 'Select or create a KB first'
                  : streaming
                    ? lang === 'zh'
                      ? '正在生成回答...'
                      : 'Generating...'
                    : !question.trim()
                      ? lang === 'zh'
                        ? '输入问题后发送 (Enter)'
                        : 'Type a question to send (Enter)'
                      : lang === 'zh'
                        ? '发送提问 (Enter)'
                        : 'Send question (Enter)'
              }
            >
              <button
                type="button"
                disabled={streaming || !question.trim() || !activeKb}
                onClick={() => void handleAsk()}
                style={{
                  width: 32,
                  height: 32,
                  borderRadius: 999,
                  border: 'none',
                  background: 'var(--accent)',
                  color: 'var(--accent-ink)',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: streaming || !question.trim() || !activeKb ? 'not-allowed' : 'pointer',
                  opacity: streaming || !question.trim() || !activeKb ? 0.5 : 1,
                }}
              >
                <Send size={14} />
              </button>
            </KbTooltip>
          </div>
        </div>
      </main>

      {/* 文档预览弹窗（提取内容 / 向量分块） */}
      {preview && (
        <div className="modal-backdrop" onClick={() => setPreview(null)}>
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: '80vw',
              maxWidth: 860,
              height: '78vh',
              borderRadius: 14,
              background: 'var(--surface-modal)',
              padding: 16,
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div style={{ fontSize: 14, fontWeight: 500 }}>{preview.document.filename}</div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                {(['markdown', 'chunks'] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setPreviewTab(tab)}
                    style={{
                      padding: '4px 10px',
                      borderRadius: 7,
                      border: 'none',
                      fontSize: 12,
                      cursor: 'pointer',
                      background: previewTab === tab ? 'var(--accent)' : 'var(--surface-hover)',
                      color: previewTab === tab ? 'var(--accent-ink)' : 'var(--ink-secondary)',
                    }}
                  >
                    {tab === 'markdown' ? '提取内容' : `向量分块 (${preview.chunks.length})`}
                  </button>
                ))}
                <KbTooltip label={lang === 'zh' ? '关闭预览' : 'Close'}>
                  <button className="icon-btn" onClick={() => setPreview(null)}>
                    <X size={15} />
                  </button>
                </KbTooltip>
              </div>
            </div>
            <div style={{ flex: 1, overflow: 'auto', padding: 12, borderRadius: 10, background: 'var(--surface-code)' }}>
              {previewTab === 'markdown' ? (
                <div className="msg-assistant-body" style={{ fontSize: 13 }}>
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>{preview.markdown}</ReactMarkdown>
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {preview.chunks.map((ck) => {
                    const isHighlighted = ck.chunk_index === activeChunkIndex;
                    return (
                      <div
                        id={`kb-preview-chunk-${ck.chunk_index}`}
                        key={ck.id}
                        style={{
                          padding: 12,
                          borderRadius: 10,
                          background: isHighlighted ? 'var(--accent-soft)' : 'var(--surface-modal)',
                          fontSize: 12.5,
                          lineHeight: 1.6,
                          transition: 'background 0.2s ease',
                        }}
                      >
                        <div
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            color: isHighlighted ? 'var(--accent)' : 'var(--ink-muted)',
                            fontWeight: isHighlighted ? 600 : 400,
                            fontSize: 11.5,
                            marginBottom: 6,
                          }}
                        >
                          <span>#{String(ck.chunk_index).padStart(2, '0')}</span>
                          <span>{ck.char_count} 字</span>
                        </div>
                        <div style={{ whiteSpace: 'pre-wrap' }}>{ck.content}</div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* RAG 探索链路图谱弹窗 */}
      {traceModal && (
        <div className="modal-backdrop" onClick={() => setTraceModal(null)}>
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: '90vw',
              maxWidth: 740,
              borderRadius: 14,
              background: 'var(--surface-modal)',
              padding: 18,
              display: 'flex',
              flexDirection: 'column',
              gap: 14,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div style={{ fontSize: 14.5, fontWeight: 500 }}>
                RAG 探索链路图谱 · 总耗时 {(traceModal.total_ms / 1000).toFixed(2)}s
              </div>
              <KbTooltip label={lang === 'zh' ? '关闭' : 'Close'}>
                <button className="icon-btn" onClick={() => setTraceModal(null)}>
                  <X size={15} />
                </button>
              </KbTooltip>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10 }}>
              {[
                {
                  title: '1. 意图路由',
                  active: true,
                  detail: `决策：${traceModal.route.decision} (${traceModal.route.elapsed_ms}ms)`,
                },
                {
                  title: '2. 混合文本检索',
                  active: traceModal.branches.hybrid_text.activated,
                  detail: `向量 ${traceModal.branches.hybrid_text.vector_hits} + BM25 ${traceModal.branches.hybrid_text.bm25_hits} → 融合 ${traceModal.branches.hybrid_text.fused_count} 条 (${traceModal.branches.hybrid_text.elapsed_ms}ms)`,
                },
                {
                  title: '3. Rerank 精排',
                  active: traceModal.rerank.activated,
                  detail: `模型：${traceModal.rerank.model}`,
                },
                {
                  title: '4. 大模型生成',
                  active: true,
                  detail: `${traceModal.generation.model} (${traceModal.generation.elapsed_ms}ms)`,
                },
              ].map((node) => (
                <div
                  key={node.title}
                  style={{
                    padding: 12,
                    borderRadius: 10,
                    background: node.active ? 'var(--accent-soft)' : 'var(--surface-hover)',
                    color: 'var(--ink-primary)',
                  }}
                >
                  <div style={{ fontSize: 12.5, fontWeight: 600, marginBottom: 4 }}>{node.title}</div>
                  <div style={{ fontSize: 11.5, color: 'var(--ink-secondary)', lineHeight: 1.5 }}>{node.detail}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 链路 JSON 弹窗 */}
      {jsonModal && (
        <div className="modal-backdrop" onClick={() => setJsonModal(null)}>
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: '80vw',
              maxWidth: 680,
              maxHeight: '75vh',
              borderRadius: 14,
              background: 'var(--surface-modal)',
              padding: 16,
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontSize: 14, fontWeight: 500 }}>链路追踪 JSON</span>
              <KbTooltip label={lang === 'zh' ? '关闭' : 'Close'}>
                <button className="icon-btn" onClick={() => setJsonModal(null)}>
                  <X size={15} />
                </button>
              </KbTooltip>
            </div>
            <pre
              style={{
                flex: 1,
                overflow: 'auto',
                padding: 12,
                borderRadius: 10,
                background: 'var(--surface-code)',
                fontSize: 12,
                margin: 0,
              }}
            >
              {JSON.stringify(jsonModal, null, 2)}
            </pre>
          </div>
        </div>
      )}

      {/* 知识库设置弹窗（4 标签页） */}
      {settingsOpen && kbSettings && (
        <div className="modal-backdrop" onClick={() => setSettingsOpen(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <aside className="modal-nav">
              <div className="modal-nav-title">知识库设置</div>
              {(
                [
                  ['models', '模型配置'],
                  ['prompts', '问答配置'],
                  ['ocr', 'OCR 解析'],
                  ['storage', '存储与索引'],
                ] as const
              ).map(([tab, label]) => (
                <button
                  key={tab}
                  className={`modal-nav-item ${settingsTab === tab ? 'active' : ''}`}
                  onClick={() => setSettingsTab(tab)}
                >
                  <span>{label}</span>
                </button>
              ))}
            </aside>
            <section className="modal-body" style={{ overflow: 'auto' }}>
              <div className="modal-header" style={{ justifyContent: 'flex-end', borderBottom: 'none', paddingBottom: 0 }}>
                <KbTooltip label={lang === 'zh' ? '关闭设置' : 'Close'}>
                  <button className="icon-btn" onClick={() => setSettingsOpen(false)}>
                    <X size={16} />
                  </button>
                </KbTooltip>
              </div>

              {settingsTab === 'models' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <h3 style={{ fontSize: 14.5, fontWeight: 500 }}>模型与召回配置</h3>
                  {(
                    [
                      ['embedding_model', 'Embedding 向量模型（留空使用本地轻量向量）'],
                      ['vision_ocr_model', '视觉 OCR 模型'],
                      ['text_rerank_model', '文本 Rerank 重排模型'],
                    ] as const
                  ).map(([key, label]) => (
                    <div key={key} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                      <label style={{ fontSize: 12.5 }}>{label}</label>
                      <input
                        value={String(kbSettings.settings[key] ?? '')}
                        onChange={(e) => updateSettingField(key, e.target.value)}
                        placeholder="输入 AI 网关已配置的模型 ID"
                        style={{
                          height: 32,
                          padding: '0 10px',
                          borderRadius: 8,
                          border: 'none',
                          background: 'var(--surface-hover)',
                          color: 'var(--ink-primary)',
                          fontSize: 12.5,
                        }}
                      />
                    </div>
                  ))}
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
                    {(
                      [
                        ['vector_top_k', '向量召回数量'],
                        ['rerank_top_n', '精排条数'],
                        ['sql_min_rows', 'SQL 入库最小行数'],
                      ] as const
                    ).map(([key, label]) => (
                      <div key={key} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                        <label style={{ fontSize: 12 }}>{label}</label>
                        <input
                          type="number"
                          value={Number(kbSettings.settings[key] ?? 0)}
                          onChange={(e) => updateSettingField(key, Number(e.target.value))}
                          style={{
                            height: 30,
                            padding: '0 8px',
                            borderRadius: 8,
                            border: 'none',
                            background: 'var(--surface-hover)',
                            color: 'var(--ink-primary)',
                            fontSize: 12.5,
                          }}
                        />
                      </div>
                    ))}
                  </div>
                  <button
                    type="button"
                    disabled={savingSettings}
                    onClick={() => void saveSettingsNow()}
                    style={{
                      alignSelf: 'flex-end',
                      padding: '6px 14px',
                      borderRadius: 8,
                      border: 'none',
                      background: 'var(--accent)',
                      color: 'var(--accent-ink)',
                      fontSize: 12.5,
                      cursor: 'pointer',
                    }}
                  >
                    {savingSettings ? '保存中...' : '保存配置'}
                  </button>
                </div>
              )}

              {settingsTab === 'prompts' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <h3 style={{ fontSize: 14.5, fontWeight: 500 }}>系统提示词配置</h3>
                  {(
                    [
                      ['prompt_qa', '问答输出系统提示词'],
                      ['prompt_router', '意图路由与 Query 改写提示词'],
                      ['prompt_direct', '直接回复/拒答引导提示词'],
                      ['prompt_sql', '大表 Text-to-SQL 提示词'],
                      ['prompt_graph', '知识图谱抽取提示词'],
                      ['prompt_excel_split', 'Excel 大小表智能分流提示词'],
                    ] as const
                  ).map(([key, label]) => (
                    <div key={key} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span style={{ fontSize: 12.5 }}>{label}</span>
                        <button
                          type="button"
                          onClick={() => updateSettingField(key, kbSettings.defaults[key])}
                          style={{ border: 'none', background: 'transparent', color: 'var(--ink-muted)', fontSize: 11.5, cursor: 'pointer' }}
                        >
                          恢复默认
                        </button>
                      </div>
                      <textarea
                        rows={3}
                        value={String(kbSettings.settings[key] ?? '')}
                        onChange={(e) => updateSettingField(key, e.target.value)}
                        style={{
                          padding: 8,
                          borderRadius: 8,
                          border: 'none',
                          background: 'var(--surface-hover)',
                          color: 'var(--ink-primary)',
                          fontSize: 12,
                          resize: 'vertical',
                        }}
                      />
                    </div>
                  ))}
                  <button
                    type="button"
                    disabled={savingSettings}
                    onClick={() => void saveSettingsNow()}
                    style={{
                      alignSelf: 'flex-end',
                      padding: '6px 14px',
                      borderRadius: 8,
                      border: 'none',
                      background: 'var(--accent)',
                      color: 'var(--accent-ink)',
                      fontSize: 12.5,
                      cursor: 'pointer',
                    }}
                  >
                    保存全部提示词
                  </button>
                </div>
              )}

              {settingsTab === 'ocr' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <h3 style={{ fontSize: 14.5, fontWeight: 500 }}>OCR 解析配置</h3>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                      <label style={{ fontSize: 12 }}>单文件并发解析页数</label>
                      <input
                        type="number"
                        value={Number(kbSettings.settings.ocr_concurrency ?? 5)}
                        onChange={(e) => updateSettingField('ocr_concurrency', Number(e.target.value))}
                        style={{ height: 30, padding: '0 8px', borderRadius: 8, border: 'none', background: 'var(--surface-hover)', color: 'var(--ink-primary)' }}
                      />
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                      <label style={{ fontSize: 12 }}>原文定位清晰度 (DPI)</label>
                      <input
                        type="number"
                        value={Number(kbSettings.settings.ocr_dpi ?? 115)}
                        onChange={(e) => updateSettingField('ocr_dpi', Number(e.target.value))}
                        style={{ height: 30, padding: '0 8px', borderRadius: 8, border: 'none', background: 'var(--surface-hover)', color: 'var(--ink-primary)' }}
                      />
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={savingSettings}
                    onClick={() => void saveSettingsNow()}
                    style={{
                      alignSelf: 'flex-end',
                      padding: '6px 14px',
                      borderRadius: 8,
                      border: 'none',
                      background: 'var(--accent)',
                      color: 'var(--accent-ink)',
                      fontSize: 12.5,
                      cursor: 'pointer',
                    }}
                  >
                    保存 OCR 配置
                  </button>
                </div>
              )}

              {settingsTab === 'storage' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <h3 style={{ fontSize: 14.5, fontWeight: 500 }}>存储与索引</h3>
                  <div style={{ borderRadius: 10, background: 'var(--surface-hover)', padding: 12, display: 'flex', flexDirection: 'column', gap: 8, fontSize: 12.5 }}>
                    <div>向量数据库：{kbSettings.storage.engine}</div>
                    <div style={{ color: 'var(--ink-secondary)', wordBreak: 'break-all' }}>
                      向量路径：{kbSettings.storage.qdrant_path}
                    </div>
                    <div style={{ color: 'var(--ink-secondary)', wordBreak: 'break-all' }}>
                      解析 Markdown 路径：{kbSettings.storage.parsed_md_path}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={reindexing}
                    onClick={async () => {
                      setReindexing(true);
                      try {
                        await kbApi.reindexAll();
                      } finally {
                        setReindexing(false);
                      }
                    }}
                    style={{
                      alignSelf: 'flex-end',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 6,
                      padding: '6px 14px',
                      borderRadius: 8,
                      border: 'none',
                      background: 'var(--accent)',
                      color: 'var(--accent-ink)',
                      fontSize: 12.5,
                      cursor: 'pointer',
                    }}
                  >
                    <RefreshCw size={13} />
                    <span>{reindexing ? '重建中...' : '重建全部向量索引'}</span>
                  </button>
                </div>
              )}
            </section>
          </div>
        </div>
      )}
    </div>
  );
};
