import React, { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { HeroEmblem } from './HeroEmblem';
import { api, setToken, type ApiUser } from '../services/api';
import type { ThemeId } from '../stores/appStore';

interface LoginViewProps {
  theme: ThemeId;
  onSuccess: (user: ApiUser) => void;
}

export const LoginView: React.FC<LoginViewProps> = ({ theme, onSuccess }) => {
  const [username, setUsername] = useState(
    () => localStorage.getItem('desktop-agent-last-username') || ''
  );
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await api.login(username.trim(), password);
      localStorage.setItem('desktop-agent-last-username', username.trim());
      setToken(res.access_token, rememberMe);
      onSuccess(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign in failed. Please check if backend is running.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="login-stage">
      <div className="login-card">
        <div className="login-emblem">
          <HeroEmblem theme={theme} size={132} />
        </div>
        <h1 className="welcome-heading" style={{ fontSize: 20 }}>
          DESKTOP AGENT
        </h1>
        <p className="welcome-sub" style={{ marginBottom: 8 }}>
          Sign in to Desktop Agent
        </p>

        <form className="login-form" onSubmit={handleSubmit}>
          <input
            className="field-input"
            placeholder="Username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            required
          />
          <div style={{ position: 'relative', width: '100%' }}>
            <input
              className="field-input"
              type={showPassword ? 'text' : 'password'}
              placeholder="Password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              style={{ width: '100%', paddingRight: 38 }}
              required
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              style={{
                position: 'absolute',
                right: 8,
                top: '50%',
                transform: 'translateY(-50%)',
                border: 'none',
                background: 'transparent',
                color: 'var(--ink-muted)',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: 4,
              }}
            >
              {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
          </div>
          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              fontSize: 12,
              color: 'var(--ink-secondary)',
              cursor: 'pointer',
              alignSelf: 'flex-start',
            }}
          >
            <input
              type="checkbox"
              checked={rememberMe}
              onChange={(e) => setRememberMe(e.target.checked)}
            />
            <span>Remember me</span>
          </label>
          {error && <div className="form-error">{error}</div>}
          <button className="primary-cta" type="submit" disabled={loading}>
            <span>{loading ? 'SIGNING IN...' : 'SIGN IN'}</span>
          </button>
        </form>
      </div>
    </div>
  );
};
