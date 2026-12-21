import React, { useEffect, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type { ToolStepItem } from '../../stores/appStore';

interface ToolStepsListProps {
  steps: ToolStepItem[];
  defaultCollapsed: boolean;
}

function getBaseName(p: string): string {
  const normalized = p.replace(/\\/g, '/').replace(/\/+$/, '');
  const parts = normalized.split('/');
  return parts[parts.length - 1] || p;
}

function formatStepLabel(step: ToolStepItem): string {
  const args = step.arguments || {};
  const pathStr = args.path ? getBaseName(String(args.path)) : '';
  switch (step.toolName) {
    case 'read':
      return pathStr ? `Reading ${pathStr}` : 'Reading file';
    case 'write':
      return pathStr ? `Writing ${pathStr}` : 'Writing file';
    case 'edit':
      return pathStr ? `Editing ${pathStr}` : 'Editing file';
    case 'glob':
      return args.pattern ? `Finding ${String(args.pattern)}` : 'Finding files';
    case 'grep':
      return args.pattern ? `Searching ${String(args.pattern)}` : 'Searching code';
    case 'shell': {
      const cmd = String(args.command ?? '').trim();
      const short = cmd.length > 42 ? `${cmd.slice(0, 42)}…` : cmd;
      return short ? `Running ${short}` : 'Running command';
    }
    case 'web_fetch':
      return args.url ? `Fetching ${String(args.url)}` : 'Fetching webpage';
    case 'todo_write':
      return 'Updating todo list';
    case 'ask_user':
      return 'Asking user';
    default:
      return step.toolName;
  }
}

function formatDuration(ms?: number): string {
  if (ms === undefined) return '';
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function buildGroupSummary(steps: ToolStepItem[]): string {
  const hasRunning = steps.some((s) => s.status === 'running');
  if (hasRunning) {
    const active = [...steps].reverse().find((s) => s.status === 'running');
    return active ? formatStepLabel(active) : 'Working';
  }
  const tags: string[] = [];
  const names = new Set(steps.map((s) => s.toolName));
  if (names.has('read') || names.has('glob') || names.has('grep')) tags.push('Explored files');
  if (names.has('shell') || names.has('job_output') || names.has('job_list') || names.has('job_kill')) {
    tags.push('ran commands');
  }
  if (names.has('write') || names.has('edit')) tags.push('edited files');
  if (names.has('web_fetch')) tags.push('fetched web');
  if (names.has('todo_write')) tags.push('updated plan');
  if (!tags.length) tags.push(`Ran ${steps.length} tool${steps.length > 1 ? 's' : ''}`);
  return tags.join(', ');
}

const SingleToolStep: React.FC<{ step: ToolStepItem }> = ({ step }) => {
  const [open, setOpen] = useState(false);

  const label = formatStepLabel(step);
  const dur = formatDuration(step.durationMs);
  const isError = step.status === 'error' || step.status === 'denied' || step.status === 'loop_blocked';

  return (
    <div style={{ marginBottom: 3 }}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 6,
          padding: '2px 0',
          border: 'none',
          background: 'transparent',
          color: isError ? '#d94848' : 'var(--ink-muted)',
          fontSize: 12.5,
          cursor: 'pointer',
          userSelect: 'none',
        }}
      >
        <span>{label}</span>
        {step.status === 'running' ? (
          <span style={{ opacity: 0.7 }}>...</span>
        ) : (
          dur && <span style={{ opacity: 0.75 }}>{dur}</span>
        )}
        {open ? <ChevronDown size={12} style={{ opacity: 0.75 }} /> : <ChevronRight size={12} style={{ opacity: 0.75 }} />}
      </button>

      {open && (
        <div
          style={{
            marginTop: 4,
            marginBottom: 6,
            padding: '8px 10px',
            borderRadius: 8,
            background: 'var(--surface-code)',
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
            fontSize: 11.5,
            lineHeight: 1.45,
            color: 'var(--ink-secondary)',
            maxHeight: 220,
            overflow: 'auto',
            whiteSpace: 'pre-wrap',
            wordBreak: 'break-all',
          }}
        >
          <div style={{ opacity: 0.78, marginBottom: step.output ? 8 : 0 }}>
            {JSON.stringify(step.arguments, null, 2)}
          </div>
          {step.output && (
            <div style={{ color: 'var(--ink-primary)' }}>
              {step.output}
            </div>
          )}
          {step.spillPath && (
            <div style={{ marginTop: 4, opacity: 0.7 }}>落盘路径：{step.spillPath}</div>
          )}
        </div>
      )}
    </div>
  );
};

export const ToolStepsList: React.FC<ToolStepsListProps> = ({ steps, defaultCollapsed }) => {
  const [groupOpen, setGroupOpen] = useState(!defaultCollapsed);

  useEffect(() => {
    setGroupOpen(!defaultCollapsed);
  }, [defaultCollapsed]);

  if (!steps.length) return null;

  const totalMs = steps.reduce((acc, s) => acc + (s.durationMs ?? 0), 0);
  const hasRunning = steps.some((s) => s.status === 'running');
  const summary = buildGroupSummary(steps);

  return (
    <div style={{ marginBottom: 8 }}>
      <button
        type="button"
        onClick={() => setGroupOpen((v) => !v)}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 6,
          padding: '4px 10px',
          borderRadius: 8,
          border: 'none',
          background: 'var(--surface-hover)',
          color: 'var(--ink-muted)',
          fontSize: 12.5,
          cursor: 'pointer',
          userSelect: 'none',
        }}
      >
        <span>{summary}</span>
        {hasRunning ? (
          <span style={{ opacity: 0.7 }}>...</span>
        ) : (
          <span style={{ opacity: 0.7 }}>
            · {steps.length}步{totalMs > 0 ? ` · ${formatDuration(totalMs)}` : ''}
          </span>
        )}
        {groupOpen ? <ChevronDown size={13} style={{ opacity: 0.75 }} /> : <ChevronRight size={13} style={{ opacity: 0.75 }} />}
      </button>

      {groupOpen && (
        <div style={{ paddingLeft: 10, marginTop: 6 }}>
          {steps.map((s) => (
            <SingleToolStep key={s.id} step={s} />
          ))}
        </div>
      )}
    </div>
  );
};
