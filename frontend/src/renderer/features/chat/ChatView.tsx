import React, { useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import 'katex/dist/katex.min.css';
import {
  ChevronDown,
  ChevronRight,
  Copy,
  Check,
  PanelLeft,
  RotateCcw,
  ArrowUp,
  Square,
  Layers,
  Pencil,
  Paperclip,
  Mic,
  MicOff,
  FolderOpen,
  FileText,
  X,
  Zap,
} from 'lucide-react';
import { BUILT_IN_APPS } from '../../apps/registry';
import { CustomSelect } from '../../components/CustomSelect';
import { HeroEmblem } from '../../components/HeroEmblem';
import { ToolApprovalModal } from '../tools/ToolApprovalModal';
import { ToolStepsList } from '../tools/ToolStepsList';
import { api, type ChatMetrics, type ToolApprovalEvent } from '../../services/api';
import {
  CAPABILITY_LABELS,
  type Conversation,
  type ModelOption,
  type ThemeId,
} from '../../stores/appStore';
import { I18N, type Lang } from '../../stores/i18n';

interface ChatViewProps {
  theme: ThemeId;
  lang: Lang;
  username: string;
  sidebarCollapsed: boolean;
  onToggleSidebar: () => void;
  conversation: Conversation;
  models: ModelOption[];
  isStreaming: boolean;
  onChangeModel: (modelId: string) => void;
  onSendMessage: (text: string, images?: string[]) => void;
  onStopStreaming: () => void;
  onRegenerate: () => void;
  onRecallMessage: (msgId: string, content: string) => void;
  recalledDraft?: { id: number; text: string } | null;
  projects: string[];
  currentProject: string;
  metrics?: ChatMetrics | null;
  onChangeProject: (folder: string) => void;
  onRefreshModels?: () => void;
  canUseImage?: boolean;
  isAdmin?: boolean;
  onOpenApp?: (appId: string) => void;
  pendingApproval?: ToolApprovalEvent | null;
  approvalSubmitting?: boolean;
  onApprovalDecision?: (approved: boolean, remember: boolean, feedback?: string) => void;
  toolStepsAutoCollapse?: boolean;
}

export const ChatView: React.FC<ChatViewProps> = ({
  theme,
  lang,
  username,
  sidebarCollapsed,
  onToggleSidebar,
  conversation,
  models,
  isStreaming,
  onChangeModel,
  onSendMessage,
  onStopStreaming,
  onRegenerate,
  onRecallMessage,
  recalledDraft,
  projects,
  currentProject,
  metrics,
  onChangeProject,
  onRefreshModels,
  canUseImage = true,
  isAdmin = false,
  onOpenApp,
  pendingApproval = null,
  approvalSubmitting = false,
  onApprovalDecision,
  toolStepsAutoCollapse = true,
}) => {
  const t = I18N[lang];
  const [input, setInput] = useState('');
  const [attachedFiles, setAttachedFiles] = useState<
    { name: string; kind: 'image' | 'text'; content: string }[]
  >([]);
  const [isRecording, setIsRecording] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [previewImage, setPreviewImage] = useState<string | null>(null);
  const [previewFile, setPreviewFile] = useState<{ name: string; body: string } | null>(null);
  const [mentionOpen, setMentionOpen] = useState(false);
  const [mentionQuery, setMentionQuery] = useState('');
  const [mentionFiles, setMentionFiles] = useState<{ name: string; rel_path: string }[]>([]);
  const [mentionIdx, setMentionIdx] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const [expandedThinking, setExpandedThinking] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [appMenuOpen, setAppMenuOpen] = useState(false);
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const [probingModels, setProbingModels] = useState(false);
  const [probeError, setProbeError] = useState('');
  const [probedHealth, setProbedHealth] = useState<
    Record<
      string,
      {
        healthStatus: 'ok' | 'rate_limited' | 'error' | 'unavailable';
        healthReason: string;
        latencyMs: number;
      }
    >
  >({});

  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!pendingApproval) return;
    requestAnimationFrame(() => {
      const el = scrollRef.current;
      if (el) el.scrollTop = el.scrollHeight;
    });
  }, [pendingApproval]);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const appMenuRef = useRef<HTMLDivElement | null>(null);
  const modelMenuRef = useRef<HTMLDivElement | null>(null);
  const userScrolledUpRef = useRef(false);

  useEffect(() => {
    if (!appMenuOpen && !modelMenuOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (appMenuRef.current && !appMenuRef.current.contains(e.target as Node)) {
        setAppMenuOpen(false);
      }
      if (modelMenuRef.current && !modelMenuRef.current.contains(e.target as Node)) {
        setModelMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [appMenuOpen, modelMenuOpen]);

  useEffect(() => {
    if (!recalledDraft) return;
    setInput(recalledDraft.text);
    setTimeout(() => textareaRef.current?.focus(), 0);
  }, [recalledDraft]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el || userScrolledUpRef.current) return;
    el.scrollTop = el.scrollHeight;
  }, [conversation.messages, isStreaming]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    userScrolledUpRef.current = distanceFromBottom > 80;
  };

  const handleSubmit = () => {
    const trimmed = input.trim();
    if ((!trimmed && attachedFiles.length === 0) || isStreaming) return;
    userScrolledUpRef.current = false;
    const textFiles = attachedFiles.filter((f) => f.kind === 'text');
    const imageUrls = attachedFiles.filter((f) => f.kind === 'image').map((f) => f.content);
    const filesBlock = textFiles
      .map((f) => `[File: ${f.name}]\n\`\`\`\n${f.content}\n\`\`\``)
      .join('\n\n');
    const finalMsg = [filesBlock, trimmed].filter(Boolean).join('\n\n');
    onSendMessage(finalMsg, imageUrls.length > 0 ? imageUrls : undefined);
    setInput('');
    setAttachedFiles([]);
  };

  const handleToggleVoice = async () => {
    setVoiceError(null);
    if (isRecording) {
      mediaRecorderRef.current?.stop();
      setIsRecording(false);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      audioChunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((track) => track.stop());
        const blob = new Blob(audioChunksRef.current, { type: 'audio/webm' });
        try {
          const res = await api.transcribeAudio(blob);
          if (res.text) {
            setInput((prev) => (prev ? `${prev} ${res.text}` : res.text));
          }
        } catch (err) {
          setVoiceError(err instanceof Error ? err.message : 'Voice transcription failed');
        }
      };
      recorder.start();
      mediaRecorderRef.current = recorder;
      setIsRecording(true);
    } catch {
      setVoiceError(lang === 'zh' ? '无法访问麦克风权限' : 'Microphone permission denied');
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    setVoiceError(null);
    files.forEach((file) => {
      const isImage = file.type.startsWith('image/');
      const isPdf =
        file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
      if (isImage && !canUseImage) {
        setVoiceError(
          lang === 'zh'
            ? '当前账号未开通图片能力，无法上传图片'
            : 'Image upload is disabled for this account'
        );
        return;
      }
      if (isPdf) {
        void api
          .parseFile(file)
          .then((res) => {
            setAttachedFiles((prev) => [
              ...prev,
              {
                name: `${file.name} (${res.pages}p)`,
                kind: 'text',
                content: res.text,
              },
            ]);
          })
          .catch((err) => {
            setVoiceError(
              err instanceof Error
                ? err.message
                : lang === 'zh'
                  ? 'PDF 解析失败'
                  : 'PDF parse failed'
            );
          });
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        const res = reader.result;
        if (typeof res === 'string') {
          setAttachedFiles((prev) => [
            ...prev,
            {
              name: file.name,
              kind: isImage ? 'image' : 'text',
              content: isImage ? res : res.slice(0, 20000),
            },
          ]);
        }
      };
      if (isImage) {
        reader.readAsDataURL(file);
      } else {
        reader.readAsText(file, 'utf-8');
      }
    });
    e.target.value = '';
  };

  useEffect(() => {
    if (!mentionOpen || !currentProject) {
      setMentionFiles([]);
      return;
    }
    let cancelled = false;
    void api
      .listProjectFiles(currentProject, mentionQuery)
      .then((list) => {
        if (!cancelled) {
          setMentionFiles(list);
          setMentionIdx(0);
        }
      })
      .catch(() => {
        if (!cancelled) setMentionFiles([]);
      });
    return () => {
      cancelled = true;
    };
  }, [mentionOpen, mentionQuery, currentProject]);

  const handleSelectMentionFile = async (item: { name: string; rel_path: string }) => {
    setMentionOpen(false);
    setInput((prev) => prev.replace(/@[^\s@]*$/, `@${item.name} `));
    setTimeout(() => textareaRef.current?.focus(), 0);
    if (!currentProject) return;
    try {
      const res = await api.readProjectFile(currentProject, item.rel_path);
      setAttachedFiles((prev) => {
        if (prev.some((f) => f.name === res.filename)) return prev;
        return [...prev, { name: res.filename, kind: 'text', content: res.text }];
      });
    } catch (err) {
      setVoiceError(
        err instanceof Error
          ? err.message
          : lang === 'zh'
            ? '读取项目文件失败'
            : 'Failed to read project file'
      );
    }
  };

  const handleInputChange = (val: string) => {
    setInput(val);
    if (currentProject) {
      const m = val.match(/(?:^|\s)@([^\s@]*)$/);
      if (m) {
        setMentionQuery(m[1]);
        setMentionOpen(true);
        return;
      }
    }
    setMentionOpen(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (mentionOpen && mentionFiles.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setMentionIdx((i) => (i + 1) % mentionFiles.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setMentionIdx((i) => (i - 1 + mentionFiles.length) % mentionFiles.length);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        void handleSelectMentionFile(mentionFiles[mentionIdx]);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setMentionOpen(false);
        return;
      }
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  };

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1500);
    } catch {
      // ignore clipboard errors in restricted environments
    }
  };

  const groupedModels = models.reduce<Record<string, ModelOption[]>>((acc, m) => {
    const caps =
      m.capabilities && m.capabilities.length > 0
        ? m.capabilities
        : m.capability.split(',').map((s) => s.trim()).filter(Boolean);
    for (const cap of caps) {
      const groupKey = CAPABILITY_LABELS[cap] || cap;
      if (!acc[groupKey]) acc[groupKey] = [];
      acc[groupKey].push(m);
    }
    return acc;
  }, {});

  return (
    <main className="main-area">
      <header className="topbar">
        <div className="topbar-left">
          <button
            className="icon-btn"
            onClick={onToggleSidebar}
            title={sidebarCollapsed ? t.expandSidebar : t.collapseSidebar}
          >
            <PanelLeft size={16} strokeWidth={1.5} />
          </button>
          <span className="topbar-title">{conversation.title || t.newChatTitle}</span>
        </div>
      </header>

      <div className="chat-scroll" ref={scrollRef} onScroll={handleScroll}>
        {conversation.messages.length === 0 ? (
          <div className="welcome-stage">
            <div className="welcome-emblem-box">
              <HeroEmblem theme={theme} size={300} />
            </div>
            <h1 className="welcome-heading">DESKTOP AGENT</h1>
            <p className="welcome-sub">{t.greeting(username)}</p>
          </div>
        ) : (
          <div className="chat-container">
            {conversation.messages.map((msg, idx) => {
              const isLast = idx === conversation.messages.length - 1;
              const isThinkingOpen = expandedThinking[msg.id] ?? false;

              if (msg.role === 'user') {
                const fileBlocks: { name: string; body: string }[] = [];
                const cleanText = msg.content
                  .replace(/\[File:\s*([^\]]+)\]\n```\n([\s\S]*?)\n```/g, (_m, fname, fbody) => {
                    fileBlocks.push({ name: String(fname).trim(), body: String(fbody) });
                    return '';
                  })
                  .trim();

                return (
                  <div key={msg.id} className="msg-row user">
                    <span className="msg-meta">{lang === 'zh' ? '我' : 'YOU'}</span>
                    <div className="msg-bubble-user">
                      {msg.images && msg.images.length > 0 && (
                        <div
                          style={{
                            display: 'flex',
                            gap: 8,
                            flexWrap: 'wrap',
                            marginBottom: fileBlocks.length > 0 || cleanText ? 8 : 0,
                          }}
                        >
                          {msg.images.map((src, i) => (
                            <img
                              key={i}
                              src={src}
                              alt={`upload-${i}`}
                              title={lang === 'zh' ? '点击查看大图' : 'Click to zoom'}
                              onClick={() => setPreviewImage(src)}
                              style={{
                                maxWidth: 180,
                                maxHeight: 130,
                                borderRadius: 6,
                                objectFit: 'cover',
                                cursor: 'zoom-in',
                                border: '0.75px solid var(--hairline)',
                              }}
                            />
                          ))}
                        </div>
                      )}
                      {fileBlocks.length > 0 && (
                        <div
                          style={{
                            display: 'flex',
                            gap: 8,
                            flexWrap: 'wrap',
                            marginBottom: cleanText ? 10 : 0,
                          }}
                        >
                          {fileBlocks.map((fb, idx) => {
                            const cleanName = fb.name.replace(/\s*\(\d+p\)$/, '').trim();
                            const dotIdx = cleanName.lastIndexOf('.');
                            const ext = (dotIdx >= 0 ? cleanName.slice(dotIdx + 1) : 'FILE').toUpperCase().slice(0, 4);
                            const baseName = dotIdx > 0 ? cleanName.slice(0, dotIdx) : cleanName;
                            const badgeBg =
                              ext === 'PDF'
                                ? '#dc4c4c'
                                : ext === 'DOC' || ext === 'DOCX'
                                  ? '#2b6cb0'
                                  : ext === 'XLS' || ext === 'XLSX' || ext === 'CSV'
                                    ? '#2f855a'
                                    : '#5a67d8';
                            return (
                              <button
                                key={`${fb.name}-${idx}`}
                                type="button"
                                className="file-attach-card"
                                onClick={async () => {
                                  const desktopApi = (
                                    window as unknown as {
                                      desktopApi?: {
                                        openLocalFile?: (
                                          fp: string,
                                          proj?: string
                                        ) => Promise<{ ok: boolean }>;
                                      };
                                    }
                                  ).desktopApi;
                                  if (desktopApi?.openLocalFile) {
                                    const res = await desktopApi.openLocalFile(
                                      cleanName,
                                      currentProject || undefined
                                    );
                                    if (res?.ok) return;
                                  }
                                  setPreviewFile(fb);
                                }}
                                title={
                                  lang === 'zh'
                                    ? `点击打开 ${cleanName}`
                                    : `Click to open ${cleanName}`
                                }
                              >
                                <span className="file-ext-badge" style={{ background: badgeBg }}>
                                  {ext}
                                </span>
                                <span className="file-attach-name">{baseName}</span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                      {cleanText && (
                        <span>
                          {cleanText.split(/(@[^\s@]+)/g).map((part, pIdx) => {
                            if (part.startsWith('@') && part.length > 1) {
                              const refName = part.slice(1);
                              return (
                                <button
                                  key={pIdx}
                                  type="button"
                                  className="inline-file-mention"
                                  onClick={async () => {
                                    const desktopApi = (
                                      window as unknown as {
                                        desktopApi?: {
                                          openLocalFile?: (
                                            fp: string,
                                            proj?: string
                                          ) => Promise<{ ok: boolean }>;
                                        };
                                      }
                                    ).desktopApi;
                                    if (desktopApi?.openLocalFile) {
                                      const res = await desktopApi.openLocalFile(
                                        refName,
                                        currentProject || undefined
                                      );
                                      if (res?.ok) return;
                                    }
                                    const matched = fileBlocks.find((f) =>
                                      f.name.includes(refName)
                                    );
                                    if (matched) setPreviewFile(matched);
                                  }}
                                >
                                  <FileText size={12} style={{ flexShrink: 0 }} />
                                  <span>{refName}</span>
                                </button>
                              );
                            }
                            return <React.Fragment key={pIdx}>{part}</React.Fragment>;
                          })}
                        </span>
                      )}
                    </div>
                    <div className="msg-actions">
                      <button
                        className="icon-btn"
                        title={lang === 'zh' ? '复制' : 'Copy'}
                        onClick={() => void handleCopy(msg.id, cleanText || msg.content)}
                      >
                        {copiedId === msg.id ? <Check size={12} /> : <Copy size={12} />}
                      </button>
                      {!isStreaming && (
                        <button
                          className="icon-btn"
                          title={lang === 'zh' ? '撤回并编辑' : 'Recall & Edit'}
                          onClick={() => onRecallMessage(msg.id, cleanText || msg.content)}
                        >
                          <Pencil size={12} />
                        </button>
                      )}
                    </div>
                  </div>
                );
              }

              return (
                <div key={msg.id} className="msg-row assistant">
                  <span className="msg-meta">
                    {lang === 'zh' ? '助手' : 'ASSISTANT'} {msg.modelId ? `// ${msg.modelId}` : ''}
                  </span>

                  {msg.thinking && (
                    <div className="thinking-box">
                      <button
                        className={`thinking-toggle ${isLast && isStreaming && !msg.content ? 'thinking-active' : ''}`}
                        onClick={() =>
                          setExpandedThinking((prev) => ({
                            ...prev,
                            [msg.id]: !isThinkingOpen,
                          }))
                        }
                      >
                        {isThinkingOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                        <span>{t.thinkingProcess}</span>
                      </button>
                      {isThinkingOpen && <div className="thinking-content">{msg.thinking}</div>}
                    </div>
                  )}

                  {msg.segments && msg.segments.length > 0 ? (
                    msg.segments.map((seg, sIdx) =>
                      seg.type === 'tools' ? (
                        <ToolStepsList
                          key={`seg-tools-${sIdx}`}
                          steps={seg.steps}
                          defaultCollapsed={toolStepsAutoCollapse}
                        />
                      ) : (
                        <div key={`seg-text-${sIdx}`} className="msg-assistant-body">
                          <ReactMarkdown
                            remarkPlugins={[remarkGfm, remarkMath]}
                            rehypePlugins={[rehypeKatex]}
                          >
                            {seg.text
                              .replace(/\\\[([\s\S]*?)\\\]/g, (_m, inner) => `$$${inner}$$`)
                              .replace(/\\\(([\s\S]*?)\\\)/g, (_m, inner) => `$${inner}$`)}
                          </ReactMarkdown>
                        </div>
                      )
                    )
                  ) : (
                    <>
                      {msg.toolSteps && msg.toolSteps.length > 0 && (
                        <ToolStepsList
                          steps={msg.toolSteps}
                          defaultCollapsed={toolStepsAutoCollapse}
                        />
                      )}

                      {isLast && isStreaming && !msg.thinking && !msg.content && !msg.toolSteps?.length && (
                        <div className="thinking-box">
                          <span className="thinking-toggle thinking-active" style={{ cursor: 'default' }}>
                            <span>{lang === 'zh' ? '思考中...' : 'THINKING...'}</span>
                          </span>
                        </div>
                      )}

                      <div className="msg-assistant-body">
                        <ReactMarkdown
                          remarkPlugins={[remarkGfm, remarkMath]}
                          rehypePlugins={[rehypeKatex]}
                        >
                          {msg.content
                            .replace(/\\\[([\s\S]*?)\\\]/g, (_m, inner) => `$$${inner}$$`)
                            .replace(/\\\(([\s\S]*?)\\\)/g, (_m, inner) => `$${inner}$`)}
                        </ReactMarkdown>
                      </div>
                    </>
                  )}

                  <div className="msg-actions">
                    <button
                      className="icon-btn"
                      title="Copy"
                      onClick={() => handleCopy(msg.id, msg.content)}
                    >
                      {copiedId === msg.id ? <Check size={13} /> : <Copy size={13} />}
                    </button>
                    {isLast && !isStreaming && (
                      <button className="icon-btn" title="Regenerate" onClick={onRegenerate}>
                        <RotateCcw size={13} />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <section className="composer-wrap">
        <div className="composer-inner">
          {(() => {
            const selModel = models.find((m) => m.id === conversation.modelId);
            if (
              !selModel ||
              (selModel.healthStatus !== 'error' && selModel.healthStatus !== 'unavailable')
            ) {
              return null;
            }
            return (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  padding: '8px 12px',
                  borderRadius: 10,
                  background: 'rgba(229, 72, 77, 0.1)',
                  color: '#e5484d',
                  fontSize: 12.5,
                }}
              >
                <span>
                  {lang === 'zh'
                    ? `当前模型不可用：${selModel.healthReason || 'API Key 已过期或无效'}`
                    : `Model unavailable: ${selModel.healthReason || 'API Key expired or invalid'}`}
                </span>
                {isAdmin && onOpenApp && (
                  <button
                    type="button"
                    onClick={() => onOpenApp('ai-gateway')}
                    style={{
                      border: 'none',
                      borderRadius: 6,
                      padding: '4px 10px',
                      background: '#e5484d',
                      color: '#ffffff',
                      fontSize: 12,
                      cursor: 'pointer',
                      flexShrink: 0,
                    }}
                  >
                    {lang === 'zh' ? '前往 AI 网关更新' : 'Update in AI Gateway'}
                  </button>
                )}
              </div>
            );
          })()}
          {pendingApproval && onApprovalDecision && (
            <ToolApprovalModal
              approval={pendingApproval}
              submitting={approvalSubmitting}
              onDecision={onApprovalDecision}
            />
          )}
          <div className="composer-box">
            {/* 输入框顶部上下文栏：左侧选择所属项目文件夹，右侧显示实时 Token HUD */}
            <div className="composer-context-bar">
              <div className="composer-context-left">
                <FolderOpen size={13} style={{ color: 'var(--ink-muted)', flexShrink: 0 }} />
                <CustomSelect
                  value={currentProject}
                  onChange={onChangeProject}
                  style={{ minWidth: 0 }}
                  options={[
                    { value: '', label: lang === 'zh' ? '无项目文件夹' : 'No Project' },
                    ...projects.map((p) => ({
                      value: p,
                      label: p.split(/[\\/]/).filter(Boolean).pop() || p,
                    })),
                  ]}
                />
              </div>

              {(() => {
                const inferContextWindow = (modelId: string): number => {
                  const m = (modelId || '').toLowerCase();
                  if (
                    m.includes('deepseek-flash') ||
                    m.includes('deepseek-v4') ||
                    m.includes('gemini-2') ||
                    m.includes('gemini-1.5') ||
                    m.includes('gemini-3')
                  ) {
                    return 1000000;
                  }
                  if (m.includes('claude')) return 200000;
                  if (m.includes('deepseek-chat') || m.includes('deepseek-reasoner')) return 128000;
                  if (m.includes('gpt-4') || m.includes('gpt-5') || m.includes('o1') || m.includes('o3')) return 128000;
                  return 128000;
                };

                const tokensPerSec = metrics ? metrics.tokensPerSec : 0;
                const inputTokens = metrics ? metrics.inputTokens : 0;
                const outputTokens = metrics ? metrics.outputTokens : 0;
                const cacheHitTokens = metrics ? metrics.cacheHitTokens : 0;
                const cacheHitPct =
                  inputTokens > 0 ? ((cacheHitTokens / inputTokens) * 100).toFixed(1) : '0.0';
                const totalUsed = inputTokens + outputTokens;
                const ctxWin = metrics?.contextWindow || inferContextWindow(conversation.modelId);
                const contextRemaining =
                  metrics?.contextRemaining !== undefined
                    ? metrics.contextRemaining
                    : Math.max(0, ctxWin - totalUsed);
                const usedPct =
                  ctxWin > 0 ? Math.min(100, Math.round((totalUsed / ctxWin) * 100)) : 0;
                const radius = 5.5;
                const circumference = 2 * Math.PI * radius;
                const dashOffset = circumference * (1 - usedPct / 100);
                const fmtK = (n: number) =>
                  n >= 1000 ? `${(n / 1000).toFixed(1)}K` : n.toLocaleString();

                return (
                  <div className="composer-metrics">
                    <span>{tokensPerSec} tok/s</span>
                    <span className="composer-metrics-dot">·</span>
                    <span>
                      {lang === 'zh' ? '缓存命中' : 'Cache'} {cacheHitPct}%
                    </span>
                    <span className="composer-metrics-dot">·</span>
                    <span className="composer-ctx-ring-wrap">
                      <svg
                        className="composer-ctx-ring"
                        width="14"
                        height="14"
                        viewBox="0 0 14 14"
                        aria-hidden="true"
                      >
                        <circle
                          cx="7"
                          cy="7"
                          r={radius}
                          fill="none"
                          stroke="var(--hairline-strong)"
                          strokeWidth="1.75"
                        />
                        <circle
                          cx="7"
                          cy="7"
                          r={radius}
                          fill="none"
                          stroke="var(--accent)"
                          strokeWidth="1.75"
                          strokeLinecap="round"
                          strokeDasharray={circumference}
                          strokeDashoffset={dashOffset}
                          transform="rotate(-90 7 7)"
                        />
                      </svg>
                      <span className="composer-ctx-pct">{usedPct}%</span>
                    </span>

                    {/* 主题适配的自定义悬浮详情卡片 */}
                    <div className="composer-metrics-popover">
                      <div className="composer-metrics-row">
                        <span className="composer-metrics-label">
                          {lang === 'zh' ? '输入 / 输出' : 'In / Out'}
                        </span>
                        <span className="composer-metrics-val">
                          {inputTokens.toLocaleString()} / {outputTokens.toLocaleString()}
                        </span>
                      </div>
                      <div className="composer-metrics-row">
                        <span className="composer-metrics-label">
                          {lang === 'zh' ? '缓存命中' : 'Cache Hit'}
                        </span>
                        <span className="composer-metrics-val">
                          {cacheHitTokens.toLocaleString()} ({cacheHitPct}%)
                        </span>
                      </div>
                      <div className="composer-metrics-divider" />
                      <div className="composer-metrics-row">
                        <span className="composer-metrics-label">
                          {lang === 'zh' ? '上下文已用' : 'Context Used'}
                        </span>
                        <span className="composer-metrics-val">
                          {fmtK(totalUsed)} / {fmtK(ctxWin)} ({usedPct}%)
                        </span>
                      </div>
                      <div className="composer-metrics-row">
                        <span className="composer-metrics-label">
                          {lang === 'zh' ? '上下文剩余' : 'Context Left'}
                        </span>
                        <span className="composer-metrics-val accent">
                          {fmtK(contextRemaining)}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })()}
            </div>

            <div className="composer-card" style={{ position: 'relative' }}>
            {mentionOpen && (
              <div
                className="model-picker-popover"
                style={{
                  left: 12,
                  right: 'auto',
                  bottom: 'calc(100% + 8px)',
                  minWidth: 280,
                  maxWidth: 420,
                  maxHeight: 220,
                }}
              >
                <div className="app-popover-header">
                  {lang === 'zh' ? '引用项目文件 (@)' : 'MENTION PROJECT FILE (@)'}
                </div>
                {mentionFiles.length === 0 ? (
                  <div className="app-popover-empty">
                    {lang === 'zh' ? '未找到匹配文件' : 'No matching files'}
                  </div>
                ) : (
                  mentionFiles.map((item, idx) => (
                    <button
                      key={item.rel_path}
                      type="button"
                      className={`app-popover-item ${idx === mentionIdx ? 'active' : ''}`}
                      onClick={() => void handleSelectMentionFile(item)}
                    >
                      <span
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 6,
                          minWidth: 0,
                          overflow: 'hidden',
                        }}
                      >
                        <FileText size={12} style={{ color: 'var(--accent)', flexShrink: 0 }} />
                        <span
                          style={{
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {item.rel_path}
                        </span>
                      </span>
                    </button>
                  ))
                )}
              </div>
            )}
            {attachedFiles.length > 0 && (
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                {attachedFiles.map((f, idx) =>
                  f.kind === 'image' ? (
                    <div
                      key={`${f.name}-${idx}`}
                      style={{
                        position: 'relative',
                        width: 48,
                        height: 48,
                        borderRadius: 4,
                        overflow: 'hidden',
                        border: '0.75px solid var(--hairline-strong)',
                      }}
                    >
                      <img
                        src={f.content}
                        alt={f.name}
                        style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                      />
                      <button
                        type="button"
                        className="icon-btn"
                        style={{
                          position: 'absolute',
                          top: 2,
                          right: 2,
                          width: 16,
                          height: 16,
                          background: 'rgba(0,0,0,0.65)',
                          color: '#fff',
                        }}
                        onClick={() =>
                          setAttachedFiles((prev) => prev.filter((_, i) => i !== idx))
                        }
                      >
                        <X size={10} />
                      </button>
                    </div>
                  ) : (
                    <span
                      key={`${f.name}-${idx}`}
                      className="key-chip"
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
                    >
                      <Paperclip size={11} />
                      <span>{f.name}</span>
                      <button
                        type="button"
                        className="icon-btn"
                        style={{ width: 16, height: 16 }}
                        onClick={() =>
                          setAttachedFiles((prev) => prev.filter((_, i) => i !== idx))
                        }
                      >
                        <X size={10} />
                      </button>
                    </span>
                  )
                )}
              </div>
            )}
            <textarea
              ref={textareaRef}
              className="composer-textarea"
              placeholder={
                currentProject
                  ? lang === 'zh'
                    ? '输入消息...（输入 @ 引用项目文件，Enter 发送）'
                    : 'Message Desktop Agent... (@ to mention project files, Enter to send)'
                  : t.inputPlaceholder
              }
              value={input}
              onChange={(e) => handleInputChange(e.target.value)}
              onKeyDown={handleKeyDown}
              rows={2}
            />
            <div className="composer-toolbar">
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <label
                  className="icon-btn"
                  style={{ width: 32, height: 32 }}
                  title={lang === 'zh' ? '上传文件' : 'Upload file'}
                >
                  <Paperclip size={14} strokeWidth={1.5} />
                  <input
                    type="file"
                    multiple
                    accept={
                      canUseImage
                        ? undefined
                        : '.pdf,.txt,.md,.json,.csv,.py,.ts,.tsx,.js,.jsx,.html,.css,.xml,.yaml,.yml,.log,.sql,.sh,.bat'
                    }
                    style={{ display: 'none' }}
                    onChange={handleFileUpload}
                  />
                </label>

                <button
                  type="button"
                  className="icon-btn"
                  style={{
                    width: 32,
                    height: 32,
                    background: isRecording ? 'rgba(217, 56, 72, 0.12)' : undefined,
                    color: isRecording ? '#d93848' : undefined,
                  }}
                  title={
                    isRecording
                      ? lang === 'zh' ? '停止录音并转文字' : 'Stop recording'
                      : lang === 'zh' ? '语音输入' : 'Voice input'
                  }
                  onClick={() => void handleToggleVoice()}
                >
                  {isRecording ? <Mic size={14} strokeWidth={1.5} /> : <MicOff size={14} strokeWidth={1.5} />}
                </button>
                {voiceError && (
                  <span style={{ fontSize: 11, color: '#d93848' }}>{voiceError}</span>
                )}

                <div className="model-picker-wrap" ref={modelMenuRef}>
                {(() => {
                  const activeModelObj = models.find((m) => m.id === conversation.modelId);
                  const activeProbed = probedHealth[conversation.modelId];
                  const baseHealth = activeModelObj?.healthStatus || 'ok';
                  const activeHealth = activeProbed ? activeProbed.healthStatus : baseHealth;
                  const activeReason = activeProbed?.healthReason || activeModelObj?.healthReason;
                  return (
                    <button
                      type="button"
                      className={`model-picker-trigger ${modelMenuOpen ? 'active' : ''}`}
                      title={activeReason || undefined}
                      onClick={() => {
                        const next = !modelMenuOpen;
                        setModelMenuOpen(next);
                        if (next && onRefreshModels) onRefreshModels();
                      }}
                    >
                      <span className={`model-health-dot ${activeHealth}`} />
                      <span>
                        {activeModelObj?.displayName || conversation.modelId}
                      </span>
                      <ChevronDown size={12} />
                    </button>
                  );
                })()}

                {modelMenuOpen && (
                  <div className="model-picker-popover">
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        padding: '4px 8px 6px',
                        borderBottom: '0.75px solid var(--hairline)',
                        marginBottom: 4,
                      }}
                    >
                      <span
                        style={{
                          fontFamily: 'var(--font-mono)',
                          fontSize: 10,
                          letterSpacing: '0.1em',
                          color: 'var(--ink-muted)',
                          textTransform: 'uppercase',
                        }}
                      >
                        {lang === 'zh' ? '选择模型' : 'MODELS'}
                      </span>
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        {probeError && (
                          <span style={{ fontSize: 10, color: '#d93848', fontFamily: 'var(--font-mono)' }}>
                            {probeError}
                          </span>
                        )}
                        <button
                          type="button"
                          className={`icon-btn ${probingModels ? 'zap-probing' : ''}`}
                          disabled={probingModels}
                          title={
                            lang === 'zh'
                              ? '实测全部模型可用性（极简 1-token 探活）'
                              : 'Live probe all models (1-token ping)'
                          }
                          style={{
                            width: 24,
                            height: 24,
                            color: probingModels ? 'var(--accent)' : 'var(--ink-secondary)',
                          }}
                          onClick={async (e) => {
                            e.stopPropagation();
                            if (probingModels) return;
                            setProbingModels(true);
                            setProbeError('');
                            try {
                              const res = await api.probeModels();
                              const next: typeof probedHealth = {};
                              for (const [mid, info] of Object.entries(res.results || {})) {
                                next[mid] = {
                                  healthStatus: info.health_status,
                                  healthReason: info.health_reason,
                                  latencyMs: info.latency_ms,
                                };
                              }
                              setProbedHealth(next);
                            } catch (err) {
                              setProbeError(
                                err instanceof Error && err.message.includes('404')
                                  ? lang === 'zh' ? '请重启应用' : 'Restart app'
                                  : lang === 'zh' ? '检测失败' : 'Failed'
                              );
                            } finally {
                              setProbingModels(false);
                            }
                          }}
                        >
                          <Zap size={13} />
                        </button>
                      </div>
                    </div>
                    {Object.entries(groupedModels).map(([group, list]) => (
                      <div key={group} className="model-picker-group">
                        <div className="app-popover-header">{group}</div>
                        {list.map((m) => {
                          const isSelected = m.id === conversation.modelId;
                          const probed = probedHealth[m.id];
                          const baseHs = m.healthStatus || 'ok';
                          const hs = probed ? probed.healthStatus : baseHs;
                          const reason = probed?.healthReason || m.healthReason;
                          const latencyMs = probed?.latencyMs ?? 0;
                          const dotTitle =
                            reason ||
                            (hs === 'ok'
                              ? latencyMs > 0
                                ? `${lang === 'zh' ? '可用' : 'Available'} (${latencyMs}ms)`
                                : lang === 'zh' ? '可用' : 'Available'
                              : hs);
                          return (
                            <button
                              key={`${group}-${m.id}`}
                              type="button"
                              className={`app-popover-item ${isSelected ? 'active' : ''}`}
                              title={dotTitle}
                              onClick={() => {
                                onChangeModel(m.id);
                                setModelMenuOpen(false);
                              }}
                            >
                              <span
                                style={{
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  whiteSpace: 'nowrap',
                                  opacity: hs === 'unavailable' ? 0.55 : 1,
                                }}
                              >
                                {m.displayName}
                              </span>
                              <span
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: 6,
                                  marginLeft: 10,
                                  flexShrink: 0,
                                }}
                              >
                                {latencyMs > 0 && (
                                  <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--ink-muted)' }}>
                                    {latencyMs}ms
                                  </span>
                                )}
                                {isSelected && <Check size={13} color="var(--accent)" />}
                                <span className={`model-health-dot ${hs}`} />
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    ))}
                  </div>
                )}
              </div>
              </div>

              {isStreaming ? (
                <button
                  className="send-btn send-btn-circle"
                  onClick={onStopStreaming}
                  title={lang === 'zh' ? '停止生成' : 'Stop'}
                >
                  <Square size={12} fill="currentColor" />
                </button>
              ) : (
                <button
                  className="send-btn send-btn-circle"
                  onClick={handleSubmit}
                  disabled={!input.trim() && attachedFiles.length === 0}
                  title={lang === 'zh' ? '发送' : 'Send'}
                >
                  <ArrowUp size={16} strokeWidth={2} />
                </button>
              )}
            </div>
            </div>
          </div>

          <div className="app-switcher-wrap" ref={appMenuRef}>
            <button
              className={`app-switcher-btn ${appMenuOpen ? 'active' : ''}`}
              onClick={() => setAppMenuOpen((v) => !v)}
              title={t.apps}
            >
              <Layers size={13} strokeWidth={1.5} />
              <span>{t.apps}</span>
            </button>

            {appMenuOpen && (
              <div className="app-switcher-popover">
                <div className="app-popover-header">{t.builtInApps}</div>
                <button
                  className="app-popover-item active"
                  onClick={() => setAppMenuOpen(false)}
                >
                  <span>{t.chatWorkspace}</span>
                  <Check size={13} color="var(--accent)" />
                </button>
                {BUILT_IN_APPS.filter((a) => !a.adminOnly || isAdmin).map((appItem) => (
                  <button
                    key={appItem.id}
                    className="app-popover-item"
                    title={lang === 'zh' ? appItem.descriptionZh : appItem.description}
                    onClick={() => {
                      setAppMenuOpen(false);
                      onOpenApp?.(appItem.id);
                    }}
                  >
                    <span>{lang === 'zh' ? appItem.nameZh : appItem.name}</span>
                  </button>
                ))}
                {BUILT_IN_APPS.filter((a) => !a.adminOnly || isAdmin).length === 0 && (
                  <div className="app-popover-empty">{t.appsEmpty}</div>
                )}
              </div>
            )}
          </div>
        </div>
      </section>
      {previewImage && (
        <div
          className="modal-backdrop"
          style={{ zIndex: 120 }}
          onClick={() => setPreviewImage(null)}
        >
          <img
            src={previewImage}
            alt="preview"
            style={{
              maxWidth: '88vw',
              maxHeight: '86vh',
              borderRadius: 8,
              boxShadow: '0 16px 48px rgba(0,0,0,0.45)',
            }}
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}

      {previewFile && (
        <div
          className="modal-backdrop"
          style={{ zIndex: 120 }}
          onClick={() => setPreviewFile(null)}
        >
          <div
            className="modal-card"
            style={{ width: 'min(760px, 90vw)', maxHeight: '80vh', flexDirection: 'column', padding: 18, gap: 12 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 500, fontSize: 13 }}>
                <FileText size={14} style={{ color: 'var(--accent)' }} />
                <span>{previewFile.name}</span>
              </span>
              <div style={{ display: 'inline-flex', gap: 6 }}>
                <button
                  className="icon-btn"
                  title="Copy"
                  onClick={() => void handleCopy(`file-${previewFile.name}`, previewFile.body)}
                >
                  {copiedId === `file-${previewFile.name}` ? <Check size={14} /> : <Copy size={14} />}
                </button>
                <button className="icon-btn" onClick={() => setPreviewFile(null)}>
                  <X size={15} />
                </button>
              </div>
            </div>
            <pre
              className="gw-json-pre"
              style={{ flex: 1, maxHeight: '64vh', overflowY: 'auto', whiteSpace: 'pre-wrap' }}
            >
              {previewFile.body}
            </pre>
          </div>
        </div>
      )}
    </main>
  );
};
