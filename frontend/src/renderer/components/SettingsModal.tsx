import React, { useState } from 'react';
import { Palette, Sliders, X, Check, Sun, Moon, Monitor } from 'lucide-react';
import { HeroEmblem } from './HeroEmblem';
import {
  PRISM_THEMES,
  type ColorMode,
  type DarkThemeId,
  type LightThemeId,
} from '../stores/appStore';
import { I18N, type Lang } from '../stores/i18n';

interface SettingsModalProps {
  open: boolean;
  lang: Lang;
  onChangeLang: (lang: Lang) => void;
  colorMode: ColorMode;
  lightTheme: LightThemeId;
  darkTheme: DarkThemeId;
  confirmBeforeDelete: boolean;
  onToggleConfirmBeforeDelete: (enabled: boolean) => void;
  confirmBeforeRecall: boolean;
  onToggleConfirmBeforeRecall: (enabled: boolean) => void;
  onChangeColorMode: (mode: ColorMode) => void;
  onSelectLightTheme: (theme: LightThemeId) => void;
  onSelectDarkTheme: (theme: DarkThemeId) => void;
  onClose: () => void;
}

type SettingsTab = 'appearance' | 'general';

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  lang,
  onChangeLang,
  colorMode,
  lightTheme,
  darkTheme,
  confirmBeforeDelete,
  onToggleConfirmBeforeDelete,
  confirmBeforeRecall,
  onToggleConfirmBeforeRecall,
  onChangeColorMode,
  onSelectLightTheme,
  onSelectDarkTheme,
  onClose,
}) => {
  const t = I18N[lang];
  const [activeTab, setActiveTab] = useState<SettingsTab>('appearance');

  if (!open) return null;

  const lightThemes = PRISM_THEMES.filter((item) => item.category === 'light');
  const darkThemes = PRISM_THEMES.filter((item) => item.category === 'dark');

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <aside className="modal-nav">
          <div className="modal-nav-title">{t.settingsNav.title}</div>
          <button
            className={`modal-nav-item ${activeTab === 'appearance' ? 'active' : ''}`}
            onClick={() => setActiveTab('appearance')}
          >
            <Palette size={15} strokeWidth={1.5} />
            <span>{t.settingsNav.appearance}</span>
          </button>
          <button
            className={`modal-nav-item ${activeTab === 'general' ? 'active' : ''}`}
            onClick={() => setActiveTab('general')}
          >
            <Sliders size={15} strokeWidth={1.5} />
            <span>{t.settingsNav.general}</span>
          </button>
        </aside>

        <section className="modal-body">
          <div
            className="modal-header"
            style={{ justifyContent: 'flex-end', borderBottom: 'none', paddingBottom: 0 }}
          >
            <button className="icon-btn" onClick={onClose} title="Close">
              <X size={16} />
            </button>
          </div>

          {activeTab === 'appearance' && (
            <>
              <div className="theme-mode-header">
                <div>
                  <h2 style={{ fontSize: 15, fontWeight: 500, marginBottom: 4 }}>
                    {t.appearance.theme}
                  </h2>
                  <p style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>
                    {t.appearance.desc}
                  </p>
                </div>

                <div className="mode-segmented" role="group" aria-label="Color Mode">
                  <button
                    className={`mode-seg-btn ${colorMode === 'light' ? 'active' : ''}`}
                    onClick={() => onChangeColorMode('light')}
                  >
                    <Sun size={13} />
                    <span>{t.appearance.day}</span>
                  </button>
                  <button
                    className={`mode-seg-btn ${colorMode === 'dark' ? 'active' : ''}`}
                    onClick={() => onChangeColorMode('dark')}
                  >
                    <Moon size={13} />
                    <span>{t.appearance.night}</span>
                  </button>
                  <button
                    className={`mode-seg-btn ${colorMode === 'system' ? 'active' : ''}`}
                    onClick={() => onChangeColorMode('system')}
                  >
                    <Monitor size={13} />
                    <span>{t.appearance.system}</span>
                  </button>
                </div>
              </div>

              <div className="theme-group">
                <div className="theme-group-title">
                  <Sun size={13} />
                  <span>{t.appearance.dayThemes}</span>
                </div>
                <div className="theme-grid">
                  {lightThemes.map((item) => {
                    const isSelected = lightTheme === item.id;
                    return (
                      <button
                        key={item.id}
                        className={`theme-card ${isSelected ? 'active' : ''}`}
                        onClick={() => onSelectLightTheme(item.id as LightThemeId)}
                      >
                        <div className="theme-preview" style={{ background: item.previewBg }}>
                          <HeroEmblem theme={item.id} size={74} />
                        </div>
                        <div className="theme-card-footer">
                          <div>
                            <div className="theme-card-name">
                              {item.code} {item.name}
                            </div>
                            <div className="theme-card-desc">{item.subtitle}</div>
                          </div>
                          {isSelected && <Check size={15} color="var(--accent)" />}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="theme-group">
                <div className="theme-group-title">
                  <Moon size={13} />
                  <span>{t.appearance.nightThemes}</span>
                </div>
                <div className="theme-grid">
                  {darkThemes.map((item) => {
                    const isSelected = darkTheme === item.id;
                    return (
                      <button
                        key={item.id}
                        className={`theme-card ${isSelected ? 'active' : ''}`}
                        onClick={() => onSelectDarkTheme(item.id as DarkThemeId)}
                      >
                        <div className="theme-preview" style={{ background: item.previewBg }}>
                          <HeroEmblem theme={item.id} size={74} />
                        </div>
                        <div className="theme-card-footer">
                          <div>
                            <div className="theme-card-name">
                              {item.code} {item.name}
                            </div>
                            <div className="theme-card-desc">{item.subtitle}</div>
                          </div>
                          {isSelected && <Check size={15} color="var(--accent)" />}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </>
          )}

          {activeTab === 'general' && (
            <div className="settings-stack">
              <h2 style={{ fontSize: 15, fontWeight: 500 }}>{t.general.title}</h2>
              <div className="settings-row-card">
                <div className="settings-row-top">
                  <div>
                    <div style={{ fontSize: 13 }}>{t.general.language}</div>
                    <div className="theme-card-desc">{t.general.languageDesc}</div>
                  </div>
                  <div className="mode-segmented" role="group" aria-label="Language">
                    <button
                      className={`mode-seg-btn ${lang === 'en' ? 'active' : ''}`}
                      onClick={() => onChangeLang('en')}
                    >
                      English
                    </button>
                    <button
                      className={`mode-seg-btn ${lang === 'zh' ? 'active' : ''}`}
                      onClick={() => onChangeLang('zh')}
                    >
                      中文
                    </button>
                  </div>
                </div>
              </div>
              <div className="settings-row-card">
                <div className="settings-row-top">
                  <div>
                    <div style={{ fontSize: 13 }}>{t.general.confirmDeleteTitle}</div>
                    <div className="theme-card-desc">{t.general.confirmDeleteDesc}</div>
                  </div>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={confirmBeforeDelete}
                      onChange={(e) => onToggleConfirmBeforeDelete(e.target.checked)}
                    />
                    <span className="theme-card-desc">
                      {confirmBeforeDelete ? t.general.on : t.general.off}
                    </span>
                  </label>
                </div>
              </div>
              <div className="settings-row-card">
                <div className="settings-row-top">
                  <div>
                    <div style={{ fontSize: 13 }}>{t.general.confirmRecallTitle}</div>
                    <div className="theme-card-desc">{t.general.confirmRecallDesc}</div>
                  </div>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={confirmBeforeRecall}
                      onChange={(e) => onToggleConfirmBeforeRecall(e.target.checked)}
                    />
                    <span className="theme-card-desc">
                      {confirmBeforeRecall ? t.general.on : t.general.off}
                    </span>
                  </label>
                </div>
              </div>
              <div className="settings-row-card">
                <div className="settings-row-top">
                  <div>
                    <div style={{ fontSize: 13 }}>
                      {lang === 'zh' ? '系统运行日志' : 'Runtime Logs'}
                    </div>
                    <div className="theme-card-desc">
                      {lang === 'zh'
                        ? '查看后端异常堆栈与桌面端 Sidecar 启动日志（backend.log / electron.log）。'
                        : 'Open local logs folder for backend tracebacks and sidecar output.'}
                    </div>
                  </div>
                  <button
                    className="settings-trigger"
                    onClick={() => {
                      const desktopApi = (
                        window as unknown as {
                          desktopApi?: { openLogsFolder?: () => Promise<string> };
                        }
                      ).desktopApi;
                      void desktopApi?.openLogsFolder?.();
                    }}
                  >
                    {lang === 'zh' ? '打开日志目录' : 'Open Folder'}
                  </button>
                </div>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
