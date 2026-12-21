import React, { useEffect, useState } from 'react';
import { Check, X, Pencil } from 'lucide-react';
import type { ToolApprovalEvent } from '../../services/api';

interface ToolApprovalModalProps {
  approval: ToolApprovalEvent | null;
  submitting: boolean;
  onDecision: (approved: boolean, remember: boolean, feedback?: string) => void;
}

function formatCommandPreview(approval: ToolApprovalEvent): string {
  const args = approval.arguments || {};
  if (approval.tool_name === 'shell') {
    return String(args.command ?? '');
  }
  if (approval.tool_name === 'write') {
    return `write ${String(args.path ?? '')}`;
  }
  if (approval.tool_name === 'edit') {
    return `edit ${String(args.path ?? '')}`;
  }
  if (args.path) {
    return `${approval.tool_name} ${String(args.path)}`;
  }
  return `${approval.tool_name} ${JSON.stringify(args)}`;
}

const verticalBtnBase: React.CSSProperties = {
  width: '100%',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 6,
  padding: '6px 12px',
  borderRadius: 0,
  border: 'none',
  fontSize: 12.5,
  lineHeight: 1.35,
  fontWeight: 400,
  textAlign: 'left',
  transition: 'background 0.12s ease, opacity 0.12s ease',
};

export const ToolApprovalModal: React.FC<ToolApprovalModalProps> = ({
  approval,
  submitting,
  onDecision,
}) => {
  const [remember, setRemember] = useState(false);
  const [editing, setEditing] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  const isQuestion = approval?.kind === 'question';
  const customOptions = isQuestion ? (approval?.options ?? []) : [];
  const totalOptions = isQuestion ? customOptions.length + 2 : 3;

  const reset = () => {
    setRemember(false);
    setEditing(false);
    setFeedback('');
    setActiveIndex(0);
  };

  useEffect(() => {
    setActiveIndex(0);
    setEditing(false);
    setFeedback('');
  }, [approval?.approval_id]);

  useEffect(() => {
    if (!approval || submitting || editing) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((prev) => (prev + 1) % totalOptions);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((prev) => (prev - 1 + totalOptions) % totalOptions);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        reset();
        onDecision(false, false);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (isQuestion) {
          if (activeIndex < customOptions.length) {
            const chosen = customOptions[activeIndex];
            reset();
            onDecision(true, false, chosen);
          } else if (activeIndex === customOptions.length) {
            setEditing(true);
          } else {
            reset();
            onDecision(false, false);
          }
        } else {
          if (activeIndex === 0) {
            const keep = remember;
            reset();
            onDecision(true, keep);
          } else if (activeIndex === 1) {
            setEditing(true);
          } else {
            reset();
            onDecision(false, false);
          }
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [approval, submitting, editing, activeIndex, totalOptions, isQuestion, customOptions, remember, onDecision]);

  if (!approval) return null;

  const isDangerous = approval.risk_level === 'dangerous';
  const preview = isQuestion ? (approval.question || approval.reason) : formatCommandPreview(approval);

  return (
    <div
      style={{
        width: '100%',
        maxWidth: 420,
        margin: '0 auto 8px',
        borderRadius: 10,
        background: 'var(--surface-modal)',
        color: 'var(--ink-primary)',
        boxShadow: '0 8px 28px rgba(0, 0, 0, 0.18)',
        padding: '9px 10px',
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
        overflow: 'hidden',
      }}
    >
      {/* 上方：要执行的命令或问题 */}
      <div
        style={{
          borderRadius: 6,
          background: 'var(--surface-code)',
          padding: '6px 9px',
          maxHeight: 96,
          overflow: 'auto',
          fontFamily: isQuestion
            ? 'inherit'
            : 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
          fontSize: 12.5,
          lineHeight: 1.5,
          whiteSpace: 'pre-wrap',
          wordBreak: 'break-all',
          color: 'var(--ink-primary)',
        }}
      >
        {preview}
      </div>

      {/* 点击「要修改 / 自定义回复」后展开的单行输入框 */}
      {editing && (
        <div style={{ display: 'flex', gap: 6 }}>
          <input
            type="text"
            autoFocus
            value={feedback}
            onChange={(e) => setFeedback(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                setEditing(false);
              } else if (e.key === 'Enter' && feedback.trim() && !submitting) {
                const msg = feedback.trim();
                reset();
                onDecision(isQuestion, false, msg);
              }
            }}
            placeholder={isQuestion ? '输入自定义回复，回车发送...' : '输入修改要求，回车发送...'}
            style={{
              flex: 1,
              height: 30,
              borderRadius: 6,
              border: 'none',
              padding: '0 9px',
              background: 'var(--surface-code)',
              color: 'var(--ink-primary)',
              fontSize: 12.5,
              outline: 'none',
            }}
          />
          <button
            type="button"
            disabled={submitting || !feedback.trim()}
            onClick={() => {
              const msg = feedback.trim();
              reset();
              onDecision(isQuestion, false, msg);
            }}
            style={{
              padding: '0 11px',
              height: 30,
              borderRadius: 6,
              border: 'none',
              background: 'var(--accent)',
              color: 'var(--accent-ink)',
              fontSize: 12,
              fontWeight: 500,
              cursor: submitting || !feedback.trim() ? 'not-allowed' : 'pointer',
              opacity: submitting || !feedback.trim() ? 0.5 : 1,
            }}
          >
            发送
          </button>
        </div>
      )}

      {/* 下方：无圆角竖列选项（支持 ↑/↓ 切换、Enter 确认、Esc 取消） */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
        {isQuestion ? (
          <>
            {customOptions.map((opt, idx) => {
              const isActive = activeIndex === idx;
              return (
                <button
                  key={opt}
                  type="button"
                  disabled={submitting}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => {
                    reset();
                    onDecision(true, false, opt);
                  }}
                  style={{
                    ...verticalBtnBase,
                    background: isActive ? 'var(--surface-active)' : 'transparent',
                    color: 'var(--ink-primary)',
                    cursor: submitting ? 'not-allowed' : 'pointer',
                  }}
                >
                  <span>{opt}</span>
                  {isActive && <span style={{ fontSize: 11, color: 'var(--ink-muted)' }}>↵</span>}
                </button>
              );
            })}
            <button
              type="button"
              disabled={submitting}
              onMouseEnter={() => setActiveIndex(customOptions.length)}
              onClick={() => setEditing((v) => !v)}
              style={{
                ...verticalBtnBase,
                background: editing
                  ? 'var(--accent-soft)'
                  : activeIndex === customOptions.length
                    ? 'var(--surface-active)'
                    : 'transparent',
                color: editing ? 'var(--accent)' : 'var(--ink-secondary)',
                cursor: submitting ? 'not-allowed' : 'pointer',
              }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Pencil size={13} />
                自定义回复
              </span>
              {activeIndex === customOptions.length && !editing && (
                <span style={{ fontSize: 11, color: 'var(--ink-muted)' }}>↵</span>
              )}
            </button>
            <button
              type="button"
              disabled={submitting}
              onMouseEnter={() => setActiveIndex(customOptions.length + 1)}
              onClick={() => {
                reset();
                onDecision(false, false);
              }}
              style={{
                ...verticalBtnBase,
                background: activeIndex === customOptions.length + 1 ? 'var(--surface-active)' : 'transparent',
                color: 'var(--ink-muted)',
                cursor: submitting ? 'not-allowed' : 'pointer',
              }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <X size={13} />
                取消
              </span>
              {activeIndex === customOptions.length + 1 && (
                <span style={{ fontSize: 11, color: 'var(--ink-muted)' }}>Esc</span>
              )}
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              disabled={submitting}
              onMouseEnter={() => setActiveIndex(0)}
              onClick={() => {
                const keep = remember;
                reset();
                onDecision(true, keep);
              }}
              style={{
                ...verticalBtnBase,
                fontWeight: 500,
                background:
                  activeIndex === 0
                    ? isDangerous
                      ? '#d94848'
                      : 'var(--accent)'
                    : 'var(--surface-hover)',
                color:
                  activeIndex === 0
                    ? isDangerous
                      ? '#ffffff'
                      : 'var(--accent-ink)'
                    : 'var(--ink-primary)',
                cursor: submitting ? 'not-allowed' : 'pointer',
              }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Check size={13} />
                同意
              </span>
              {activeIndex === 0 && <span style={{ fontSize: 11, opacity: 0.85 }}>↵</span>}
            </button>
            <button
              type="button"
              disabled={submitting}
              onMouseEnter={() => setActiveIndex(1)}
              onClick={() => setEditing((v) => !v)}
              style={{
                ...verticalBtnBase,
                background: editing
                  ? 'var(--accent-soft)'
                  : activeIndex === 1
                    ? 'var(--surface-active)'
                    : 'transparent',
                color: editing ? 'var(--accent)' : 'var(--ink-primary)',
                cursor: submitting ? 'not-allowed' : 'pointer',
              }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Pencil size={13} />
                要修改
              </span>
              {activeIndex === 1 && !editing && (
                <span style={{ fontSize: 11, color: 'var(--ink-muted)' }}>↵</span>
              )}
            </button>
            <button
              type="button"
              disabled={submitting}
              onMouseEnter={() => setActiveIndex(2)}
              onClick={() => {
                reset();
                onDecision(false, false);
              }}
              style={{
                ...verticalBtnBase,
                background: activeIndex === 2 ? 'var(--surface-active)' : 'transparent',
                color: 'var(--ink-secondary)',
                cursor: submitting ? 'not-allowed' : 'pointer',
              }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <X size={13} />
                拒绝
              </span>
              {activeIndex === 2 && <span style={{ fontSize: 11, color: 'var(--ink-muted)' }}>Esc</span>}
            </button>
          </>
        )}
      </div>

      {!isQuestion && approval.suggested_pattern && (
        <button
          type="button"
          disabled={submitting}
          onClick={() => setRemember((v) => !v)}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            fontSize: 11.5,
            color: 'var(--ink-muted)',
            background: 'transparent',
            border: 'none',
            cursor: submitting ? 'not-allowed' : 'pointer',
            userSelect: 'none',
            padding: '2px 0 0',
            textAlign: 'left',
          }}
        >
          <span
            style={{
              width: 14,
              height: 14,
              borderRadius: 4,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
              background: remember ? 'var(--accent)' : 'var(--surface-active)',
              color: 'var(--accent-ink)',
            }}
          >
            {remember && <Check size={10} strokeWidth={2.5} />}
          </span>
          <span>本次会话不再询问 ({approval.suggested_pattern})</span>
        </button>
      )}
    </div>
  );
};
