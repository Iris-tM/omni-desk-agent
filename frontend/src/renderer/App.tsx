import React, { useEffect, useRef, useState } from 'react';
import {
  Plus,
  Settings,
  Pencil,
  Trash2,
  LogOut,
  Folder,
  FolderPlus,
  X,
  Search,
  Loader2,
  ChevronDown,
  ChevronRight,
  MoreVertical,
  Pin,
  Copy,
  FolderOpen,
  MessageSquareDot,
} from 'lucide-react';
import { AiGatewayApp } from './apps/ai-gateway';
import { KnowledgeBaseApp } from './apps/knowledge-base';
import { AmbientCanvas } from './components/AmbientCanvas';
import { ConfirmDialog } from './components/ConfirmDialog';
import { LoginView } from './components/LoginView';
import { SettingsModal } from './components/SettingsModal';
import { ChatView } from './features/chat/ChatView';
import {
  api,
  getToken,
  resolveToolApproval,
  setToken,
  streamChat,
  type ApiUser,
  type ChatMetrics,
  type ToolApprovalEvent,
} from './services/api';
import {
  DEFAULT_MODELS,
  type ColorMode,
  type Conversation,
  type DarkThemeId,
  type LightThemeId,
  type MessageSegment,
  type ModelOption,
  type ThemeId,
  type ToolStepItem,
} from './stores/appStore';
import { I18N, type Lang } from './stores/i18n';

export const App: React.FC = () => {
  const [lang, setLang] = useState<Lang>(() => {
    const saved = localStorage.getItem('desktop-agent-lang') as Lang | null;
    return saved === 'zh' ? 'zh' : 'en';
  });
  const [pendingApproval, setPendingApproval] = useState<ToolApprovalEvent | null>(null);
  const [approvalSubmitting, setApprovalSubmitting] = useState(false);
  const [toolStepsAutoCollapse, setToolStepsAutoCollapse] = useState<boolean>(() => {
    const saved = localStorage.getItem('desktop-agent-tool-collapse');
    return saved === null ? true : saved === 'true';
  });
  const t = I18N[lang];

  useEffect(() => {
    localStorage.setItem('desktop-agent-lang', lang);
    document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
  }, [lang]);

  const [colorMode, setColorMode] = useState<ColorMode>(() => {
    const saved = localStorage.getItem('desktop-agent-color-mode') as ColorMode | null;
    return saved && ['light', 'dark', 'system'].includes(saved) ? saved : 'system';
  });
  const [lightTheme, setLightTheme] = useState<LightThemeId>(() => {
    const saved = localStorage.getItem('desktop-agent-light-theme') as LightThemeId | null;
    return saved && ['apple-light', 'snow', 'vermilion'].includes(saved) ? saved : 'apple-light';
  });
  const [darkTheme, setDarkTheme] = useState<DarkThemeId>(() => {
    const saved = localStorage.getItem('desktop-agent-dark-theme') as DarkThemeId | null;
    return saved && ['apple-dark', 'astrolabe', 'noel', 'starlight'].includes(saved)
      ? saved
      : 'apple-dark';
  });
  const [systemPrefersDark, setSystemPrefersDark] = useState<boolean>(() =>
    window.matchMedia('(prefers-color-scheme: dark)').matches
  );

  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => setSystemPrefersDark(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const effectiveIsDark = colorMode === 'dark' || (colorMode === 'system' && systemPrefersDark);
  const theme: ThemeId = effectiveIsDark ? darkTheme : lightTheme;

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('desktop-agent-color-mode', colorMode);
    localStorage.setItem('desktop-agent-light-theme', lightTheme);
    localStorage.setItem('desktop-agent-dark-theme', darkTheme);
    const desktopApi = (
      window as unknown as { desktopApi?: { setTitleBarTheme?: (dark: boolean) => void } }
    ).desktopApi;
    desktopApi?.setTitleBarTheme?.(effectiveIsDark);
  }, [theme, colorMode, lightTheme, darkTheme, effectiveIsDark]);

  // Auth & Backend state
  const [currentUser, setCurrentUser] = useState<ApiUser | null>(null);
  const [authChecked, setAuthChecked] = useState(false);

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [projects, setProjects] = useState<string[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('desktop-agent-projects') || '[]');
      return Array.isArray(saved) ? saved : [];
    } catch {
      return [];
    }
  });
  const [convProjects, setConvProjects] = useState<Record<string, string>>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('desktop-agent-conv-projects') || '{}');
      return saved && typeof saved === 'object' ? saved : {};
    } catch {
      return {};
    }
  });
  const [expandedProjects, setExpandedProjects] = useState<Record<string, boolean>>({});
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => {
    const saved = Number(localStorage.getItem('desktop-agent-sidebar-width'));
    return Number.isFinite(saved) && saved >= 220 && saved <= 440 ? saved : 268;
  });
  const [isResizing, setIsResizing] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [gatewayOpen, setGatewayOpen] = useState(false);
  const [kbOpen, setKbOpen] = useState(false);
  const [convSearchOpen, setConvSearchOpen] = useState(false);
  const [convSearchQuery, setConvSearchQuery] = useState('');
  const [models, setModels] = useState<ModelOption[]>(DEFAULT_MODELS);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [draftConv, setDraftConv] = useState<Conversation | null>(null);
  const [activeId, setActiveId] = useState<string>('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [confirmBeforeDelete, setConfirmBeforeDelete] = useState<boolean>(() => {
    const saved = localStorage.getItem('desktop-agent-confirm-delete');
    return saved === null ? true : saved === 'true';
  });
  const [pendingRecall, setPendingRecall] = useState<{ msgId: string; content: string } | null>(null);
  const [recalledDraft, setRecalledDraft] = useState<{ id: number; text: string } | null>(null);
  const [confirmBeforeRecall, setConfirmBeforeRecall] = useState<boolean>(() => {
    const saved = localStorage.getItem('desktop-agent-confirm-recall');
    return saved === null ? true : saved === 'true';
  });
  const [streamingMap, setStreamingMap] = useState<Record<string, boolean>>({});
  const [unreadMap, setUnreadMap] = useState<Record<string, boolean>>({});
  const [showAllRecents, setShowAllRecents] = useState(false);
  const [recentsExpanded, setRecentsExpanded] = useState(true);
  const [projectsSectionExpanded, setProjectsSectionExpanded] = useState(true);
  const [pinnedProjects, setPinnedProjects] = useState<string[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('desktop-agent-pinned-projects') || '[]');
      return Array.isArray(saved) ? saved : [];
    } catch {
      return [];
    }
  });
  const [pinnedConvs, setPinnedConvs] = useState<string[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('desktop-agent-pinned-convs') || '[]');
      return Array.isArray(saved) ? saved : [];
    } catch {
      return [];
    }
  });
  const [ctxMenu, setCtxMenu] = useState<
    | { kind: 'project'; proj: string; x: number; y: number }
    | { kind: 'conv'; conv: Conversation; x: number; y: number }
    | null
  >(null);
  const [metricsMap, setMetricsMap] = useState<Record<string, ChatMetrics>>({});
  const activeIdRef = useRef<string>('');
  activeIdRef.current = activeId;

  useEffect(() => {
    localStorage.setItem('desktop-agent-sidebar-width', String(sidebarWidth));
  }, [sidebarWidth]);

  useEffect(() => {
    if (!isResizing) return;
    const handleMouseMove = (e: MouseEvent) => {
      const next = Math.max(220, Math.min(440, e.clientX));
      setSidebarWidth(next);
    };
    const handleMouseUp = () => setIsResizing(false);
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [isResizing]);

  useEffect(() => {
    localStorage.setItem('desktop-agent-confirm-delete', String(confirmBeforeDelete));
  }, [confirmBeforeDelete]);

  useEffect(() => {
    localStorage.setItem('desktop-agent-confirm-recall', String(confirmBeforeRecall));
  }, [confirmBeforeRecall]);

  useEffect(() => {
    localStorage.setItem('desktop-agent-pinned-projects', JSON.stringify(pinnedProjects));
  }, [pinnedProjects]);

  useEffect(() => {
    localStorage.setItem('desktop-agent-pinned-convs', JSON.stringify(pinnedConvs));
  }, [pinnedConvs]);

  useEffect(() => {
    if (!ctxMenu) return;
    const close = () => setCtxMenu(null);
    window.addEventListener('click', close);
    window.addEventListener('scroll', close, true);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [ctxMenu]);

  const abortMapRef = useRef<Record<string, AbortController>>({});

  const loadModels = async (): Promise<ModelOption[]> => {
    try {
      const list = await api.listModels();
      if (list.length > 0) {
        const mapped: ModelOption[] = list.map((m) => ({
          id: m.model_id,
          provider: m.provider_name,
          displayName: m.display_name,
          capability: m.capability,
          capabilities: m.capabilities ?? m.capability.split(',').map((s) => s.trim()).filter(Boolean),
          healthStatus: m.health_status ?? 'ok',
          healthReason: m.health_reason ?? '',
        }));
        setModels(mapped);
        return mapped;
      }
    } catch {
      // fallback
    }
    return DEFAULT_MODELS;
  };

  const loadWorkspace = async () => {
    const loadedModels = await loadModels();
    // 启动后静默执行一次零 Token 鉴权预检，提前发现过期/失效 API Key
    window.setTimeout(async () => {
      try {
        const res = await api.authCheckModels();
        if (res.changed || res.invalid_count > 0) {
          await loadModels();
        }
      } catch {
        // ignore network errors during background pre-check
      }
    }, 3000);
    const defaultModelId = loadedModels[0]?.id ?? DEFAULT_MODELS[0].id;
    const convs = await api.listConversations();
    if (convs.length === 0) {
      const draftId = `draft-${Date.now()}`;
      setConversations([]);
      setDraftConv({
        id: draftId,
        title: 'New Chat',
        modelId: defaultModelId,
        updatedAt: new Date().toISOString(),
        messages: [],
      });
      setActiveId(draftId);
    } else {
      setDraftConv(null);
      const mapped: Conversation[] = convs.map((c) => ({
        id: c.id,
        title: c.title,
        modelId: c.model_id || defaultModelId,
        updatedAt: c.updated_at,
        messages: [],
      }));
      setConversations(mapped);
      setActiveId(mapped[0].id);
      const msgs = await api.getMessages(mapped[0].id);
      setConversations((prev) =>
        prev.map((c) =>
          c.id === mapped[0].id
            ? {
                ...c,
                messages: msgs
                  .filter((m) => m.role === 'user' || m.role === 'assistant')
                  .map((m) => ({
                    id: m.id,
                    role: m.role as 'user' | 'assistant',
                    content: m.content,
                    thinking: m.thinking ?? undefined,
                    toolSteps: m.tool_steps ?? undefined,
                    modelId: m.model_id ?? undefined,
                    createdAt: m.created_at,
                  })),
              }
            : c
        )
      );
    }
  };

  useEffect(() => {
    const init = async () => {
      if (getToken()) {
        try {
          const me = await api.getMe();
          setCurrentUser(me);
          await loadWorkspace();
        } catch {
          setToken(null);
        }
      }
      setAuthChecked(true);
    };
    void init();
  }, []);

  const handleSelectConversation = async (id: string) => {
    setDraftConv(null);
    setActiveId(id);
    setUnreadMap((prev) => {
      if (!prev[id]) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
    try {
      const msgs = await api.getMessages(id);
      setConversations((prev) =>
        prev.map((c) =>
          c.id === id
            ? {
                ...c,
                messages: msgs
                  .filter((m) => m.role === 'user' || m.role === 'assistant')
                  .map((m) => ({
                    id: m.id,
                    role: m.role as 'user' | 'assistant',
                    content: m.content,
                    thinking: m.thinking ?? undefined,
                    toolSteps: m.tool_steps ?? undefined,
                    modelId: m.model_id ?? undefined,
                    createdAt: m.created_at,
                  })),
              }
            : c
        )
      );
    } catch {
      // ignore
    }
  };

  const handleNewChat = async (projectFolder?: string) => {
    const currentModelId =
      activeConv?.modelId || models[0]?.id || DEFAULT_MODELS[0].id;
    const inheritedProj = activeConv ? convProjects[activeConv.id] || '' : '';
    const targetProj = projectFolder !== undefined ? projectFolder : inheritedProj;
    const draftId = `draft-${Date.now()}`;
    setDraftConv({
      id: draftId,
      title: 'New Chat',
      modelId: currentModelId,
      updatedAt: new Date().toISOString(),
      messages: [],
    });
    if (targetProj) {
      setConvProjects((prev) => ({ ...prev, [draftId]: targetProj }));
      setExpandedProjects((prev) => ({ ...prev, [targetProj]: true }));
    }
    setActiveId(draftId);
  };

  const executeDeleteConv = async (id: string) => {
    await api.deleteConversation(id);
    const remaining = conversations.filter((c) => c.id !== id);
    if (remaining.length === 0) {
      setConversations([]);
      await handleNewChat();
    } else {
      setConversations(remaining);
      if (activeId === id) {
        await handleSelectConversation(remaining[0].id);
      }
    }
  };

  const handleDeleteConv = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!confirmBeforeDelete) {
      void executeDeleteConv(id);
      return;
    }
    setPendingDeleteId(id);
  };

  const confirmDeleteConv = async (dontAskAgain?: boolean) => {
    if (!pendingDeleteId) return;
    const id = pendingDeleteId;
    setPendingDeleteId(null);
    if (dontAskAgain) {
      setConfirmBeforeDelete(false);
    }
    await executeDeleteConv(id);
  };

  const handleStartRename = (conv: Conversation, e: React.MouseEvent) => {
    e.stopPropagation();
    setEditingId(conv.id);
    setEditingTitle(conv.title);
  };

  const handleCommitRename = async () => {
    if (!editingId) return;
    const trimmed = editingTitle.trim();
    if (trimmed) {
      await api.updateConversation(editingId, { title: trimmed });
      setConversations((prev) =>
        prev.map((c) => (c.id === editingId ? { ...c, title: trimmed } : c))
      );
    }
    setEditingId(null);
  };

  const handleChangeModel = async (modelId: string) => {
    if (!activeConv) return;
    if (draftConv && activeConv.id === draftConv.id) {
      setDraftConv((prev) => (prev ? { ...prev, modelId } : null));
      return;
    }
    await api.updateConversation(activeConv.id, { model_id: modelId });
    setConversations((prev) =>
      prev.map((c) => (c.id === activeConv.id ? { ...c, modelId } : c))
    );
  };

  const handleStopStreaming = () => {
    if (!activeConv) return;
    const ctrl = abortMapRef.current[activeConv.id];
    if (ctrl) {
      ctrl.abort();
      delete abortMapRef.current[activeConv.id];
    }
    setStreamingMap((prev) => ({ ...prev, [activeConv.id]: false }));
  };

  const runStream = async (
    convId: string,
    modelId: string,
    text: string,
    images?: string[]
  ) => {
    const replyId = `msg-${Date.now() + 1}`;
    setConversations((prev) =>
      prev.map((c) =>
        c.id === convId
          ? {
              ...c,
              updatedAt: new Date().toISOString(),
              messages: [
                ...c.messages,
                {
                  id: replyId,
                  role: 'assistant',
                  modelId,
                  content: '',
                  createdAt: new Date().toISOString(),
                },
              ],
            }
          : c
      )
    );

    const controller = new AbortController();
    abortMapRef.current[convId] = controller;
    setStreamingMap((prev) => ({ ...prev, [convId]: true }));

    try {
      await streamChat(
        convId,
        modelId,
        text,
        {
          onThinking: (delta) => {
            setConversations((prev) =>
              prev.map((c) =>
                c.id === convId
                  ? {
                      ...c,
                      messages: c.messages.map((m) =>
                        m.id === replyId
                          ? { ...m, thinking: (m.thinking ?? '') + delta }
                          : m
                      ),
                    }
                  : c
              )
            );
          },
          onDelta: (delta) => {
            setConversations((prev) =>
              prev.map((c) =>
                c.id === convId
                  ? {
                      ...c,
                      messages: c.messages.map((m) => {
                        if (m.id !== replyId) return m;
                        const segs: MessageSegment[] = [...(m.segments ?? [])];
                        const last = segs[segs.length - 1];
                        if (last && last.type === 'text') {
                          segs[segs.length - 1] = { type: 'text', text: last.text + delta };
                        } else {
                          segs.push({ type: 'text', text: delta });
                        }
                        return { ...m, content: m.content + delta, segments: segs };
                      }),
                    }
                  : c
              )
            );
          },
          onToolApproval: (evt) => {
            setPendingApproval(evt);
            const step: ToolStepItem = {
              id: evt.tool_call_id,
              toolName: evt.tool_name,
              arguments: evt.arguments,
              status: 'running',
            };
            setConversations((prev) =>
              prev.map((c) =>
                c.id === convId
                  ? {
                      ...c,
                      messages: c.messages.map((m) => {
                        if (m.id !== replyId) return m;
                        const existing = m.toolSteps ?? [];
                        const nextSteps = existing.some((s) => s.id === step.id)
                          ? existing
                          : [...existing, step];
                        const segs: MessageSegment[] = [...(m.segments ?? [])];
                        const last = segs[segs.length - 1];
                        if (last && last.type === 'tools') {
                          const has = last.steps.some((s) => s.id === step.id);
                          segs[segs.length - 1] = {
                            type: 'tools',
                            steps: has ? last.steps : [...last.steps, step],
                          };
                        } else {
                          segs.push({ type: 'tools', steps: [step] });
                        }
                        return { ...m, toolSteps: nextSteps, segments: segs };
                      }),
                    }
                  : c
              )
            );
          },
          onToolCall: (evt) => {
            const step: ToolStepItem = {
              id: evt.tool_call_id,
              toolName: evt.tool_name,
              arguments: evt.arguments,
              status: 'running',
            };
            setConversations((prev) =>
              prev.map((c) =>
                c.id === convId
                  ? {
                      ...c,
                      messages: c.messages.map((m) => {
                        if (m.id !== replyId) return m;
                        const existing = m.toolSteps ?? [];
                        const nextSteps = existing.some((s) => s.id === step.id)
                          ? existing.map((s) => (s.id === step.id ? { ...s, arguments: step.arguments, status: 'running' as const } : s))
                          : [...existing, step];
                        const segs: MessageSegment[] = [...(m.segments ?? [])];
                        const last = segs[segs.length - 1];
                        if (last && last.type === 'tools') {
                          const has = last.steps.some((s) => s.id === step.id);
                          segs[segs.length - 1] = {
                            type: 'tools',
                            steps: has
                              ? last.steps.map((s) => (s.id === step.id ? { ...s, arguments: step.arguments, status: 'running' as const } : s))
                              : [...last.steps, step],
                          };
                        } else {
                          segs.push({ type: 'tools', steps: [step] });
                        }
                        return { ...m, toolSteps: nextSteps, segments: segs };
                      }),
                    }
                  : c
              )
            );
          },
          onToolResult: (evt) => {
            const nextStatus =
              (evt.status as ToolStepItem['status']) || (evt.ok ? 'success' : 'error');
            setConversations((prev) =>
              prev.map((c) =>
                c.id === convId
                  ? {
                      ...c,
                      messages: c.messages.map((m) => {
                        if (m.id !== replyId) return m;
                        const existing = m.toolSteps ?? [];
                        const found = existing.some((s) => s.id === evt.tool_call_id);
                        const updatedStep: ToolStepItem = {
                          id: evt.tool_call_id,
                          toolName: evt.tool_name,
                          arguments: {},
                          status: nextStatus,
                          output: evt.output,
                          durationMs: evt.duration_ms,
                          spillPath: evt.spill_path,
                        };
                        const nextSteps = found
                          ? existing.map((s) =>
                              s.id === evt.tool_call_id
                                ? { ...s, status: nextStatus, output: evt.output, durationMs: evt.duration_ms, spillPath: evt.spill_path }
                                : s
                            )
                          : [...existing, updatedStep];

                        let segUpdated = false;
                        const segs: MessageSegment[] = (m.segments ?? []).map((seg) => {
                          if (seg.type !== 'tools') return seg;
                          if (seg.steps.some((s) => s.id === evt.tool_call_id)) {
                            segUpdated = true;
                            return {
                              type: 'tools',
                              steps: seg.steps.map((s) =>
                                s.id === evt.tool_call_id
                                  ? { ...s, status: nextStatus, output: evt.output, durationMs: evt.duration_ms, spillPath: evt.spill_path }
                                  : s
                              ),
                            };
                          }
                          return seg;
                        });
                        if (!segUpdated) {
                          const last = segs[segs.length - 1];
                          if (last && last.type === 'tools') {
                            segs[segs.length - 1] = { type: 'tools', steps: [...last.steps, updatedStep] };
                          } else {
                            segs.push({ type: 'tools', steps: [updatedStep] });
                          }
                        }
                        return { ...m, toolSteps: nextSteps, segments: segs };
                      }),
                    }
                  : c
              )
            );
          },
          onUsage: (metrics) => {
            setMetricsMap((prev) => ({ ...prev, [convId]: metrics }));
          },
          onError: (errMsg) => {
            setConversations((prev) =>
              prev.map((c) =>
                c.id === convId
                  ? {
                      ...c,
                      messages: c.messages.map((m) =>
                        m.id === replyId
                          ? {
                              ...m,
                              content:
                                m.content +
                                (m.content ? '\n\n' : '') +
                                `> ⚠️ ${errMsg}`,
                            }
                          : m
                      ),
                    }
                  : c
              )
            );
          },
          onDone: () => {
            setStreamingMap((prev) => ({ ...prev, [convId]: false }));
            if (activeIdRef.current !== convId) {
              setUnreadMap((prev) => ({ ...prev, [convId]: true }));
            }
          },
        },
        controller.signal,
        images,
        convProjects[convId] || undefined
      );
    } catch {
      // Aborted by user
    } finally {
      setStreamingMap((prev) => ({ ...prev, [convId]: false }));
      delete abortMapRef.current[convId];
    }
  };

  const handleSendMessage = async (text: string, images?: string[]) => {
    if (!activeConv) return;
    const isDraft = Boolean(draftConv && activeConv.id === draftConv.id);
    const deriveTitle = (raw: string): string => {
      const stripped = raw.replace(/\[File:\s*([^\]]+)\]\n```\n[\s\S]*?\n```/g, '').trim();
      if (stripped) return stripped.slice(0, 20);
      const fileMatch = raw.match(/\[File:\s*([^\]]+)\]/);
      if (fileMatch) {
        return fileMatch[1].replace(/\s*\(\d+p\)$/, '').trim().slice(0, 20);
      }
      return images && images.length > 0 ? 'Image Chat' : 'New Chat';
    };
    const autoTitle =
      isDraft || activeConv.messages.length === 0
        ? deriveTitle(text)
        : activeConv.title;

    let targetConvId = activeConv.id;
    const targetModelId = activeConv.modelId;

    if (isDraft) {
      const created = await api.createConversation(autoTitle, targetModelId);
      targetConvId = created.id;
      const draftProj = convProjects[activeConv.id];
      if (draftProj) {
        setConvProjects((prev) => {
          const next = { ...prev, [created.id]: draftProj };
          delete next[activeConv.id];
          return next;
        });
      }
      const persistedConv: Conversation = {
        id: created.id,
        title: autoTitle,
        modelId: created.model_id || targetModelId,
        updatedAt: new Date().toISOString(),
        messages: [
          {
            id: `msg-${Date.now()}`,
            role: 'user',
            content: text,
            images,
            createdAt: new Date().toISOString(),
          },
        ],
      };
      setDraftConv(null);
      setConversations((prev) => [persistedConv, ...prev]);
      setActiveId(created.id);
    } else {
      if (activeConv.messages.length === 0) {
        void api.updateConversation(activeConv.id, { title: autoTitle });
      }
      setConversations((prev) =>
        prev.map((c) =>
          c.id === activeConv.id
            ? {
                ...c,
                title: autoTitle,
                updatedAt: new Date().toISOString(),
                messages: [
                  ...c.messages,
                  {
                    id: `msg-${Date.now()}`,
                    role: 'user',
                    content: text,
                    images,
                    createdAt: new Date().toISOString(),
                  },
                ],
              }
            : c
        )
      );
    }

    await runStream(targetConvId, targetModelId, text, images);
  };

  const executeRecallMessage = async (msgId: string, content: string) => {
    if (!activeConv) return;
    // 若正在思考/生成/等待审批，先中止当前流并关闭审批卡片
    if (streamingMap[activeConv.id]) {
      handleStopStreaming();
    }
    if (pendingApproval) {
      setPendingApproval(null);
    }
    const idx = activeConv.messages.findIndex((m) => m.id === msgId);
    if (idx === -1) return;
    setConversations((prev) =>
      prev.map((c) =>
        c.id === activeConv.id ? { ...c, messages: c.messages.slice(0, idx) } : c
      )
    );
    setRecalledDraft({ id: Date.now(), text: content });
    try {
      await api.truncateMessagesFrom(activeConv.id, msgId);
    } catch {
      // ignore if message was not yet persisted with server id
    }
  };

  const handleRecallRequest = (msgId: string, content: string) => {
    if (!confirmBeforeRecall) {
      void executeRecallMessage(msgId, content);
      return;
    }
    setPendingRecall({ msgId, content });
  };

  const confirmRecallMessage = async (dontAskAgain?: boolean) => {
    if (!pendingRecall) return;
    const { msgId, content } = pendingRecall;
    setPendingRecall(null);
    if (dontAskAgain) {
      setConfirmBeforeRecall(false);
    }
    await executeRecallMessage(msgId, content);
  };

  const handleRegenerate = async () => {
    if (!activeConv) return;
    const lastUser = [...activeConv.messages].reverse().find((m) => m.role === 'user');
    if (!lastUser) return;
    setConversations((prev) =>
      prev.map((c) =>
        c.id === activeConv.id ? { ...c, messages: c.messages.slice(0, -1) } : c
      )
    );
    await runStream(activeConv.id, activeConv.modelId, lastUser.content);
  };

  useEffect(() => {
    localStorage.setItem('desktop-agent-projects', JSON.stringify(projects));
  }, [projects]);

  useEffect(() => {
    localStorage.setItem('desktop-agent-conv-projects', JSON.stringify(convProjects));
  }, [convProjects]);

  const addProjectFolder = (folder: string) => {
    setProjects((prev) => (prev.includes(folder) ? prev : [...prev, folder]));
    setExpandedProjects((prev) => ({ ...prev, [folder]: true }));
  };

  const handleSelectProject = async () => {
    const desktopApi = (
      window as unknown as {
        desktopApi?: { selectProjectFolder?: () => Promise<string | null> };
      }
    ).desktopApi;
    if (desktopApi?.selectProjectFolder) {
      const selected = await desktopApi.selectProjectFolder();
      if (selected) addProjectFolder(selected);
    } else {
      const fallback = window.prompt(
        lang === 'zh' ? '输入项目文件夹路径：' : 'Enter project folder path:'
      );
      if (fallback?.trim()) addProjectFolder(fallback.trim());
    }
  };

  const folderLabel = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() || p;

  const formatRelTime = (iso: string): string => {
    const ts = Date.parse(iso);
    if (!Number.isFinite(ts)) return '';
    const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    if (diffSec < 60) return 'now';
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin}m`;
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return `${diffHr}h`;
    const diffDay = Math.floor(diffHr / 24);
    return `${diffDay}d`;
  };

  const handleLogout = () => {
    setToken(null);
    setCurrentUser(null);
    setConversations([]);
    setGatewayOpen(false);
    setSettingsOpen(false);
  };

  const activeConv = draftConv ?? conversations.find((c) => c.id === activeId) ?? conversations[0];

  return (
    <>
      <AmbientCanvas theme={theme} />

      {!authChecked ? null : !currentUser ? (
        <LoginView
          theme={theme}
          onSuccess={async (user) => {
            setCurrentUser(user);
            await loadWorkspace();
          }}
        />
      ) : (
        <div className="app-shell">
          <aside
            className={`sidebar ${sidebarCollapsed ? 'collapsed' : ''} ${isResizing ? 'resizing' : ''}`}
            style={
              sidebarCollapsed
                ? undefined
                : { width: sidebarWidth, minWidth: sidebarWidth }
            }
          >
            <div className="sidebar-header" style={{ paddingBottom: 8, borderBottom: 'none' }}>
              <div className="brand-row" style={{ justifyContent: 'space-between', marginBottom: 6 }}>
                <span className="brand-title" style={{ letterSpacing: '0.04em', fontWeight: 600 }}>
                  Desktop Agent
                </span>
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
                  <button
                    className="icon-btn"
                    title={lang === 'zh' ? '搜索对话历史' : 'Search conversations'}
                    onClick={() => {
                      setConvSearchOpen((v) => {
                        if (v) setConvSearchQuery('');
                        return !v;
                      });
                    }}
                  >
                    <Search size={15} strokeWidth={1.6} />
                  </button>
                </div>
              </div>

              {convSearchOpen && (
                <div style={{ position: 'relative', display: 'flex', alignItems: 'center', marginBottom: 6 }}>
                  <Search
                    size={13}
                    style={{
                      position: 'absolute',
                      left: 9,
                      color: 'var(--ink-muted)',
                      pointerEvents: 'none',
                    }}
                  />
                  <input
                    className="field-input"
                    autoFocus
                    style={{
                      width: '100%',
                      height: 30,
                      paddingLeft: 28,
                      paddingRight: 26,
                      fontSize: 12,
                    }}
                    placeholder={lang === 'zh' ? '搜索对话标题...' : 'Search history...'}
                    value={convSearchQuery}
                    onChange={(e) => setConvSearchQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        setConvSearchQuery('');
                        setConvSearchOpen(false);
                      }
                    }}
                  />
                  {convSearchQuery && (
                    <button
                      type="button"
                      className="icon-btn"
                      style={{ position: 'absolute', right: 3, width: 22, height: 22 }}
                      onClick={() => setConvSearchQuery('')}
                    >
                      <X size={12} />
                    </button>
                  )}
                </div>
              )}

              <button
                className="sidebar-newchat-pill"
                onClick={() => void handleNewChat()}
              >
                <Plus size={15} strokeWidth={1.7} />
                <span>{lang === 'zh' ? '新建对话' : 'New Conversation'}</span>
              </button>
            </div>

            <div className="conv-list" style={{ paddingTop: 6 }}>
              {/* Projects 项目树（上方，支持整区折叠） */}
              <div
                className="sidebar-section-label"
                style={{
                  padding: '6px 8px 4px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  textTransform: 'none',
                  fontSize: 12,
                  letterSpacing: 0,
                  cursor: 'pointer',
                  userSelect: 'none',
                }}
                onClick={() => setProjectsSectionExpanded((v) => !v)}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  {projectsSectionExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                  <span>{lang === 'zh' ? '项目' : 'Projects'}</span>
                </span>
                <button
                  className="icon-btn"
                  style={{ width: 22, height: 22 }}
                  title={lang === 'zh' ? '添加 / 新建项目文件夹' : 'Add / New Project Folder'}
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleSelectProject();
                  }}
                >
                  <FolderPlus size={13} strokeWidth={1.5} />
                </button>
              </div>

              {projectsSectionExpanded &&
                [...projects]
                  .sort((a, b) => {
                    const pa = pinnedProjects.includes(a) ? 1 : 0;
                    const pb = pinnedProjects.includes(b) ? 1 : 0;
                    return pb - pa;
                  })
                  .map((proj) => {
                  const isOpen = expandedProjects[proj] ?? true;
                  const isPinnedProj = pinnedProjects.includes(proj);
                  const q = convSearchQuery.trim().toLowerCase();
                  const projConvs = conversations
                    .filter(
                      (c) =>
                        convProjects[c.id] === proj &&
                        (!q || (c.title || '').toLowerCase().includes(q))
                    )
                    .sort((a, b) => {
                      const pa = pinnedConvs.includes(a.id) ? 1 : 0;
                      const pb = pinnedConvs.includes(b.id) ? 1 : 0;
                      return pb - pa;
                    });
                  return (
                    <div key={proj} style={{ display: 'flex', flexDirection: 'column', gap: 1, marginBottom: 4 }}>
                      <div
                        className="conv-item"
                        style={{ padding: '6px 8px' }}
                        onClick={() =>
                          setExpandedProjects((prev) => ({ ...prev, [proj]: !isOpen }))
                        }
                        title={proj}
                      >
                        <Folder size={14} strokeWidth={1.5} style={{ flexShrink: 0, opacity: 0.72 }} />
                        <span className="conv-title" style={{ color: 'var(--ink-secondary)' }}>
                          {folderLabel(proj)}
                        </span>
                        {isPinnedProj && (
                          <Pin size={11} style={{ color: 'var(--ink-muted)', flexShrink: 0 }} />
                        )}
                        <div className="conv-actions">
                          <button
                            className="icon-btn"
                            title={lang === 'zh' ? '更多操作' : 'More'}
                            onClick={(e) => {
                              e.stopPropagation();
                              const rect = e.currentTarget.getBoundingClientRect();
                              setCtxMenu({ kind: 'project', proj, x: rect.left, y: rect.bottom + 4 });
                            }}
                          >
                            <MoreVertical size={13} />
                          </button>
                          <button
                            className="icon-btn"
                            title={lang === 'zh' ? '在此项目新建对话' : 'New chat in project'}
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleNewChat(proj);
                            }}
                          >
                            <Plus size={13} />
                          </button>
                        </div>
                      </div>

                      {isOpen &&
                        projConvs.map((conv) => {
                          const isRunning = Boolean(streamingMap[conv.id]);
                          const isUnread = Boolean(unreadMap[conv.id]) && !isRunning;
                          const isPinned = pinnedConvs.includes(conv.id);
                          return (
                            <div
                              key={conv.id}
                              className={`conv-item ${activeConv && conv.id === activeConv.id ? 'active' : ''}`}
                              style={{ paddingLeft: 26 }}
                              onClick={() => void handleSelectConversation(conv.id)}
                            >
                              {editingId === conv.id ? (
                                <input
                                  className="conv-rename-input"
                                  value={editingTitle}
                                  onChange={(e) => setEditingTitle(e.target.value)}
                                  onBlur={() => void handleCommitRename()}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') void handleCommitRename();
                                    if (e.key === 'Escape') setEditingId(null);
                                  }}
                                  autoFocus
                                  onClick={(e) => e.stopPropagation()}
                                />
                              ) : (
                                <span className="conv-title">{conv.title}</span>
                              )}
                              <div className="conv-right-slot">
                                {isPinned && <Pin size={10} style={{ color: 'var(--ink-muted)', flexShrink: 0 }} />}
                                {isRunning ? (
                                  <Loader2 size={13} className="conv-running-spin" />
                                ) : isUnread ? (
                                  <span className="conv-unread-halo" />
                                ) : (
                                  <span className="conv-time">{formatRelTime(conv.updatedAt)}</span>
                                )}
                                <div className="conv-actions">
                                  <button
                                    className="icon-btn"
                                    title={lang === 'zh' ? '更多操作' : 'More'}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      const rect = e.currentTarget.getBoundingClientRect();
                                      setCtxMenu({ kind: 'conv', conv, x: rect.left, y: rect.bottom + 4 });
                                    }}
                                  >
                                    <MoreVertical size={13} />
                                  </button>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                    </div>
                  );
                })}

              {/* Conversations 独立会话区（下方，支持整区折叠 + Show more） */}
              <div
                className="sidebar-section-label"
                style={{
                  padding: '14px 8px 4px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  textTransform: 'none',
                  fontSize: 12,
                  letterSpacing: 0,
                  cursor: 'pointer',
                  userSelect: 'none',
                }}
                onClick={() => setRecentsExpanded((v) => !v)}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  {recentsExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                  <span>{lang === 'zh' ? '对话' : 'Conversations'}</span>
                </span>
                <button
                  className="icon-btn"
                  style={{ width: 22, height: 22 }}
                  title={t.newChat}
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleNewChat('');
                  }}
                >
                  <Plus size={13} strokeWidth={1.5} />
                </button>
              </div>

              {recentsExpanded &&
                (() => {
                  const q = convSearchQuery.trim().toLowerCase();
                  const standalone = conversations
                    .filter((c) => {
                      const isStandalone = !convProjects[c.id] || !projects.includes(convProjects[c.id]);
                      return isStandalone && (!q || (c.title || '').toLowerCase().includes(q));
                    })
                    .sort((a, b) => {
                      const pa = pinnedConvs.includes(a.id) ? 1 : 0;
                      const pb = pinnedConvs.includes(b.id) ? 1 : 0;
                      return pb - pa;
                    });
                  const visibleList = showAllRecents || q ? standalone : standalone.slice(0, 8);
                  return (
                    <>
                      {visibleList.map((conv) => {
                        const isRunning = Boolean(streamingMap[conv.id]);
                        const isUnread = Boolean(unreadMap[conv.id]) && !isRunning;
                        const isPinned = pinnedConvs.includes(conv.id);
                        return (
                          <div
                            key={conv.id}
                            className={`conv-item ${activeConv && conv.id === activeConv.id ? 'active' : ''}`}
                            onClick={() => void handleSelectConversation(conv.id)}
                          >
                            {editingId === conv.id ? (
                              <input
                                className="conv-rename-input"
                                value={editingTitle}
                                onChange={(e) => setEditingTitle(e.target.value)}
                                onBlur={() => void handleCommitRename()}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') void handleCommitRename();
                                  if (e.key === 'Escape') setEditingId(null);
                                }}
                                autoFocus
                                onClick={(e) => e.stopPropagation()}
                              />
                            ) : (
                              <span className="conv-title">{conv.title}</span>
                            )}
                            <div className="conv-right-slot">
                              {isPinned && <Pin size={10} style={{ color: 'var(--ink-muted)', flexShrink: 0 }} />}
                              {isRunning ? (
                                <Loader2 size={13} className="conv-running-spin" />
                              ) : isUnread ? (
                                <span className="conv-unread-halo" />
                              ) : (
                                <span className="conv-time">{formatRelTime(conv.updatedAt)}</span>
                              )}
                              <div className="conv-actions">
                                <button
                                  className="icon-btn"
                                  title={lang === 'zh' ? '更多操作' : 'More'}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    const rect = e.currentTarget.getBoundingClientRect();
                                    setCtxMenu({ kind: 'conv', conv, x: rect.left, y: rect.bottom + 4 });
                                  }}
                                >
                                  <MoreVertical size={13} />
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                      {!q && standalone.length > 8 && (
                        <button
                          type="button"
                          className="sidebar-showmore-btn"
                          onClick={() => setShowAllRecents((v) => !v)}
                        >
                          {showAllRecents
                            ? lang === 'zh' ? '收起' : 'Show less'
                            : lang === 'zh' ? '展开更多' : 'Show more'}
                        </button>
                      )}
                    </>
                  );
                })()}
            </div>

            <div className="sidebar-footer">
              <div className="user-card">
                <div className="user-avatar">
                  {currentUser.username.slice(0, 2).toUpperCase()}
                </div>
                <div className="user-meta">
                  <span className="user-name">{currentUser.username}</span>
                  <span className="user-role">
                    {t.roles[currentUser.role] || currentUser.role}
                  </span>
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <button
                  className="icon-btn"
                  style={{ width: 32, height: 32 }}
                  onClick={handleLogout}
                  title={t.signOut}
                >
                  <LogOut size={15} strokeWidth={1.5} />
                </button>
                <button
                  className="settings-trigger"
                  onClick={() => setSettingsOpen(true)}
                  title={t.settings}
                >
                  <Settings size={14} strokeWidth={1.5} />
                  <span>{t.settings}</span>
                </button>
              </div>
            </div>
          </aside>

          {!sidebarCollapsed && (
            <div
              className={`sidebar-resizer ${isResizing ? 'active' : ''}`}
              onMouseDown={(e) => {
                e.preventDefault();
                setIsResizing(true);
              }}
              title="Drag to resize sidebar"
            />
          )}

          {activeConv && (
            <ChatView
              key={activeConv.id}
              theme={theme}
              lang={lang}
              username={currentUser.username}
              sidebarCollapsed={sidebarCollapsed}
              onToggleSidebar={() => setSidebarCollapsed((c) => !c)}
              conversation={activeConv}
              models={models}
              isStreaming={Boolean(streamingMap[activeConv.id])}
              onChangeModel={(m) => void handleChangeModel(m)}
              onSendMessage={(text, imgs) => void handleSendMessage(text, imgs)}
              onStopStreaming={handleStopStreaming}
              onRegenerate={() => void handleRegenerate()}
              onRecallMessage={handleRecallRequest}
              recalledDraft={recalledDraft}
              projects={projects}
              currentProject={convProjects[activeConv.id] || ''}
              metrics={metricsMap[activeConv.id] ?? null}
              onChangeProject={(folder) =>
                setConvProjects((prev) => ({ ...prev, [activeConv.id]: folder }))
              }
              onRefreshModels={() => void loadModels()}
              canUseImage={
                currentUser.role === 'admin' ||
                (currentUser.allowed_capabilities || []).includes('image')
              }
              isAdmin={currentUser.role === 'admin'}
              onOpenApp={(appId) => {
                if (appId === 'ai-gateway' && currentUser.role === 'admin') {
                  setGatewayOpen(true);
                } else if (appId === 'knowledge-base') {
                  setKbOpen(true);
                }
              }}
              pendingApproval={pendingApproval}
              approvalSubmitting={approvalSubmitting}
              toolStepsAutoCollapse={toolStepsAutoCollapse}
              onApprovalDecision={async (approved, remember, feedback) => {
                if (!pendingApproval) return;
                setApprovalSubmitting(true);
                try {
                  await resolveToolApproval(pendingApproval.approval_id, approved, remember, feedback || '');
                } finally {
                  setApprovalSubmitting(false);
                  setPendingApproval(null);
                }
              }}
            />
          )}

          <SettingsModal
            open={settingsOpen}
            lang={lang}
            onChangeLang={setLang}
            colorMode={colorMode}
            lightTheme={lightTheme}
            darkTheme={darkTheme}
            confirmBeforeDelete={confirmBeforeDelete}
            onToggleConfirmBeforeDelete={setConfirmBeforeDelete}
            confirmBeforeRecall={confirmBeforeRecall}
            onToggleConfirmBeforeRecall={setConfirmBeforeRecall}
            toolStepsAutoCollapse={toolStepsAutoCollapse}
            onToggleToolStepsAutoCollapse={(enabled) => {
              setToolStepsAutoCollapse(enabled);
              localStorage.setItem('desktop-agent-tool-collapse', String(enabled));
            }}
            onChangeColorMode={setColorMode}
            onSelectLightTheme={(t) => {
              setLightTheme(t);
              if (colorMode === 'dark') setColorMode('light');
            }}
            onSelectDarkTheme={(t) => {
              setDarkTheme(t);
              if (colorMode === 'light') setColorMode('dark');
            }}
            onClose={() => setSettingsOpen(false)}
          />

          <KnowledgeBaseApp
            open={kbOpen}
            lang={lang}
            models={models}
            onClose={() => setKbOpen(false)}
          />

          {currentUser.role === 'admin' && (
            <AiGatewayApp
              open={gatewayOpen}
              lang={lang}
              currentUser={currentUser}
              onModelsChanged={() => void loadModels()}
              onClose={() => setGatewayOpen(false)}
            />
          )}

          {ctxMenu && (
            <div
              className="ctx-menu"
              style={{
                left: Math.min(ctxMenu.x, window.innerWidth - 210),
                top: Math.min(ctxMenu.y, window.innerHeight - 230),
              }}
              onClick={(e) => e.stopPropagation()}
            >
              {ctxMenu.kind === 'project' ? (
                <>
                  <button
                    className="ctx-menu-item"
                    onClick={() => {
                      const p = ctxMenu.proj;
                      setPinnedProjects((prev) =>
                        prev.includes(p) ? prev.filter((x) => x !== p) : [p, ...prev]
                      );
                      setCtxMenu(null);
                    }}
                  >
                    <Pin size={14} />
                    <span>
                      {pinnedProjects.includes(ctxMenu.proj)
                        ? lang === 'zh' ? '取消置顶' : 'Unpin Project'
                        : lang === 'zh' ? '置顶项目' : 'Pin Project'}
                    </span>
                  </button>
                  <button
                    className="ctx-menu-item"
                    onClick={() => {
                      void navigator.clipboard.writeText(folderLabel(ctxMenu.proj));
                      setCtxMenu(null);
                    }}
                  >
                    <Copy size={14} />
                    <span>{lang === 'zh' ? '复制项目名' : 'Copy Project Name'}</span>
                  </button>
                  <button
                    className="ctx-menu-item"
                    onClick={() => {
                      const desktopApi = (
                        window as unknown as {
                          desktopApi?: { openLocalFile?: (fp: string) => Promise<{ ok: boolean }> };
                        }
                      ).desktopApi;
                      void desktopApi?.openLocalFile?.(ctxMenu.proj);
                      setCtxMenu(null);
                    }}
                  >
                    <FolderOpen size={14} />
                    <span>{lang === 'zh' ? '在文件管理器中显示' : 'Show in File Explorer'}</span>
                  </button>
                  <div className="ctx-menu-divider" />
                  <button
                    className="ctx-menu-item danger"
                    onClick={() => {
                      const p = ctxMenu.proj;
                      setProjects((prev) => prev.filter((x) => x !== p));
                      setPinnedProjects((prev) => prev.filter((x) => x !== p));
                      setCtxMenu(null);
                    }}
                  >
                    <Trash2 size={14} />
                    <span>{lang === 'zh' ? '移除项目' : 'Delete Project'}</span>
                  </button>
                </>
              ) : (
                <>
                  <button
                    className="ctx-menu-item"
                    onClick={(e) => {
                      handleStartRename(ctxMenu.conv, e);
                      setCtxMenu(null);
                    }}
                  >
                    <Pencil size={14} />
                    <span>{lang === 'zh' ? '重命名' : 'Rename'}</span>
                  </button>
                  <button
                    className="ctx-menu-item"
                    onClick={() => {
                      const cid = ctxMenu.conv.id;
                      setPinnedConvs((prev) =>
                        prev.includes(cid) ? prev.filter((x) => x !== cid) : [cid, ...prev]
                      );
                      setCtxMenu(null);
                    }}
                  >
                    <Pin size={14} />
                    <span>
                      {pinnedConvs.includes(ctxMenu.conv.id)
                        ? lang === 'zh' ? '取消置顶' : 'Unpin'
                        : lang === 'zh' ? '置顶' : 'Pin'}
                    </span>
                  </button>
                  <button
                    className="ctx-menu-item"
                    onClick={() => {
                      const cid = ctxMenu.conv.id;
                      setUnreadMap((prev) => ({ ...prev, [cid]: !prev[cid] }));
                      setCtxMenu(null);
                    }}
                  >
                    <MessageSquareDot size={14} />
                    <span>
                      {unreadMap[ctxMenu.conv.id]
                        ? lang === 'zh' ? '标为已读' : 'Mark Read'
                        : lang === 'zh' ? '标为未读' : 'Mark Unread'}
                    </span>
                  </button>
                  <div className="ctx-menu-divider" />
                  <button
                    className="ctx-menu-item"
                    onClick={() => {
                      void navigator.clipboard.writeText(ctxMenu.conv.title);
                      setCtxMenu(null);
                    }}
                  >
                    <Copy size={14} />
                    <span>{lang === 'zh' ? '复制标题' : 'Copy Title'}</span>
                  </button>
                  <div className="ctx-menu-divider" />
                  <button
                    className="ctx-menu-item danger"
                    onClick={(e) => {
                      handleDeleteConv(ctxMenu.conv.id, e);
                      setCtxMenu(null);
                    }}
                  >
                    <Trash2 size={14} />
                    <span>{lang === 'zh' ? '删除' : 'Delete'}</span>
                  </button>
                </>
              )}
            </div>
          )}

          <ConfirmDialog
            open={pendingDeleteId !== null}
            title={t.deleteConvTitle}
            message={t.deleteConvMsg}
            confirmText={t.confirmDelete}
            cancelText={t.cancel}
            checkboxLabel={t.dontAskAgain}
            danger
            onConfirm={(_val, dontAskAgain) => void confirmDeleteConv(dontAskAgain)}
            onCancel={() => setPendingDeleteId(null)}
          />

          {ctxMenu && (
            <div
              className="ctx-menu"
              style={{
                left: Math.min(ctxMenu.x, window.innerWidth - 210),
                top: Math.min(ctxMenu.y, window.innerHeight - 230),
              }}
              onClick={(e) => e.stopPropagation()}
            >
              {ctxMenu.kind === 'project' ? (
                <>
                  <button
                    className="ctx-menu-item"
                    onClick={() => {
                      const p = ctxMenu.proj;
                      setPinnedProjects((prev) =>
                        prev.includes(p) ? prev.filter((x) => x !== p) : [p, ...prev]
                      );
                      setCtxMenu(null);
                    }}
                  >
                    <Pin size={14} />
                    <span>
                      {pinnedProjects.includes(ctxMenu.proj)
                        ? lang === 'zh' ? '取消置顶' : 'Unpin Project'
                        : lang === 'zh' ? '置顶项目' : 'Pin Project'}
                    </span>
                  </button>
                  <button
                    className="ctx-menu-item"
                    onClick={() => {
                      void navigator.clipboard.writeText(folderLabel(ctxMenu.proj));
                      setCtxMenu(null);
                    }}
                  >
                    <Copy size={14} />
                    <span>{lang === 'zh' ? '复制项目名' : 'Copy Project Name'}</span>
                  </button>
                  <button
                    className="ctx-menu-item"
                    onClick={() => {
                      const desktopApi = (
                        window as unknown as {
                          desktopApi?: { openLocalFile?: (fp: string) => Promise<{ ok: boolean }> };
                        }
                      ).desktopApi;
                      void desktopApi?.openLocalFile?.(ctxMenu.proj);
                      setCtxMenu(null);
                    }}
                  >
                    <FolderOpen size={14} />
                    <span>{lang === 'zh' ? '在文件管理器中显示' : 'Show in File Explorer'}</span>
                  </button>
                  <div className="ctx-menu-divider" />
                  <button
                    className="ctx-menu-item danger"
                    onClick={() => {
                      const p = ctxMenu.proj;
                      setProjects((prev) => prev.filter((x) => x !== p));
                      setPinnedProjects((prev) => prev.filter((x) => x !== p));
                      setCtxMenu(null);
                    }}
                  >
                    <Trash2 size={14} />
                    <span>{lang === 'zh' ? '移除项目' : 'Delete Project'}</span>
                  </button>
                </>
              ) : (
                <>
                  <button
                    className="ctx-menu-item"
                    onClick={(e) => {
                      handleStartRename(ctxMenu.conv, e);
                      setCtxMenu(null);
                    }}
                  >
                    <Pencil size={14} />
                    <span>{lang === 'zh' ? '重命名' : 'Rename'}</span>
                  </button>
                  <button
                    className="ctx-menu-item"
                    onClick={() => {
                      const cid = ctxMenu.conv.id;
                      setPinnedConvs((prev) =>
                        prev.includes(cid) ? prev.filter((x) => x !== cid) : [cid, ...prev]
                      );
                      setCtxMenu(null);
                    }}
                  >
                    <Pin size={14} />
                    <span>
                      {pinnedConvs.includes(ctxMenu.conv.id)
                        ? lang === 'zh' ? '取消置顶' : 'Unpin'
                        : lang === 'zh' ? '置顶' : 'Pin'}
                    </span>
                  </button>
                  <button
                    className="ctx-menu-item"
                    onClick={() => {
                      const cid = ctxMenu.conv.id;
                      setUnreadMap((prev) => ({ ...prev, [cid]: !prev[cid] }));
                      setCtxMenu(null);
                    }}
                  >
                    <MessageSquareDot size={14} />
                    <span>
                      {unreadMap[ctxMenu.conv.id]
                        ? lang === 'zh' ? '标为已读' : 'Mark Read'
                        : lang === 'zh' ? '标为未读' : 'Mark Unread'}
                    </span>
                  </button>
                  <div className="ctx-menu-divider" />
                  <button
                    className="ctx-menu-item"
                    onClick={() => {
                      void navigator.clipboard.writeText(ctxMenu.conv.title);
                      setCtxMenu(null);
                    }}
                  >
                    <Copy size={14} />
                    <span>{lang === 'zh' ? '复制标题' : 'Copy Title'}</span>
                  </button>
                  <div className="ctx-menu-divider" />
                  <button
                    className="ctx-menu-item danger"
                    onClick={(e) => {
                      handleDeleteConv(ctxMenu.conv.id, e);
                      setCtxMenu(null);
                    }}
                  >
                    <Trash2 size={14} />
                    <span>{lang === 'zh' ? '删除' : 'Delete'}</span>
                  </button>
                </>
              )}
            </div>
          )}

          <ConfirmDialog
            open={pendingRecall !== null}
            title={t.recallTitle}
            message={t.recallMsg}
            confirmText={t.confirmRecall}
            cancelText={t.cancel}
            checkboxLabel={t.dontAskAgain}
            onConfirm={(_val, dontAskAgain) => void confirmRecallMessage(dontAskAgain)}
            onCancel={() => setPendingRecall(null)}
          />
        </div>
      )}
    </>
  );
};
