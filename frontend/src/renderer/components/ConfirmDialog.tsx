import React, { useEffect, useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  danger?: boolean;
  inputPlaceholder?: string;
  checkboxLabel?: string;
  onConfirm: (inputValue?: string, checkboxChecked?: boolean) => void;
  onCancel: () => void;
}

export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  open,
  title,
  message,
  confirmText = 'Confirm',
  cancelText = 'Cancel',
  danger = false,
  inputPlaceholder,
  checkboxLabel,
  onConfirm,
  onCancel,
}) => {
  const [value, setValue] = useState('');
  const [showSecret, setShowSecret] = useState(false);
  const [checked, setChecked] = useState(false);

  useEffect(() => {
    if (open) {
      setValue('');
      setShowSecret(false);
      setChecked(false);
    }
  }, [open]);

  if (!open) return null;

  const handleConfirm = () => {
    if (inputPlaceholder !== undefined) {
      if (!value.trim()) return;
      onConfirm(value.trim(), checked);
    } else {
      onConfirm(undefined, checked);
    }
  };

  return (
    <div className="modal-backdrop" style={{ zIndex: 60 }} onClick={onCancel}>
      <div className="dialog-card" onClick={(e) => e.stopPropagation()}>
        <div className="dialog-title">{title}</div>
        <p className="dialog-message">{message}</p>

        {inputPlaceholder !== undefined && (
          <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
            <input
              className="field-input"
              style={{ width: '100%', paddingRight: 36 }}
              type={showSecret ? 'text' : 'password'}
              placeholder={inputPlaceholder}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleConfirm();
                if (e.key === 'Escape') onCancel();
              }}
              autoFocus
            />
            <button
              type="button"
              className="icon-btn"
              style={{ position: 'absolute', right: 5 }}
              onClick={() => setShowSecret((v) => !v)}
              title={showSecret ? 'Hide' : 'Show'}
            >
              {showSecret ? <EyeOff size={14} /> : <Eye size={14} />}
            </button>
          </div>
        )}

        {checkboxLabel && (
          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              fontSize: 12.5,
              color: 'var(--ink-secondary)',
              cursor: 'pointer',
            }}
          >
            <input
              type="checkbox"
              checked={checked}
              onChange={(e) => setChecked(e.target.checked)}
            />
            <span>{checkboxLabel}</span>
          </label>
        )}

        <div className="dialog-actions">
          <button className="settings-trigger" onClick={onCancel}>
            {cancelText}
          </button>
          <button
            className={`send-btn ${danger ? 'danger' : ''}`}
            onClick={handleConfirm}
            disabled={inputPlaceholder !== undefined && !value.trim()}
          >
            {confirmText}
          </button>
        </div>
      </div>
    </div>
  );
};
