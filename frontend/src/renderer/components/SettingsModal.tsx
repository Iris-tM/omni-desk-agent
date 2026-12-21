import React, { useState } from 'react';
import { Palette, Sliders, Wrench, X, Check, Sun, Moon, Monitor } from 'lucide-react';
import { HeroEmblem } from './HeroEmblem';
import { ToolsManagerPanel } from '../features/tools/ToolsManagerPanel';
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
  toolStepsAutoCollapse: boolean;
  onToggleToolStepsAutoCollapse: (enabled: boolean) => void;
  onChangeColorMode: (mode: ColorMode) => void;
  onSelectLightTheme: (theme: LightThemeId) => void;
  onSelectDarkTheme: (theme: DarkThemeId) => void;
  onClose: () => void;
}

type SettingsTab = 'appearance' | 'general' | 'tools';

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
  toolStepsAutoCollapse,
  onToggleToolStepsAutoCollapse,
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
          <button
            className={`modal-nav-item ${activeTab === 'tools' ? 'active' : ''}`}
            onClick={() => setActiveTab('tools')}
          >
            <Wrench size={15} strokeWidth={1.5} />
            <span>{lang === 'zh' ? '工具管理' : 'Tools'}</span>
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
              <h2 style={{ fontSize: 15, fontWeight: 500, marginBottom: 4 }}>{t.general.title}</h2>
              <div
                style={{
                  borderRadius: 12,
                  background: 'var(--surface-hover)',
                  padding: '4px 0',
                  display: 'flex',
                  flexDirection: 'column',
                }}
              >
                {/* 界面语言 */}
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 16,
                    padding: '11px 14px',
                  }}
                >
                  <div>
                    <div style={{ fontSize: 13, color: 'var(--ink-primary)' }}>{t.general.language}</div>
                    <div className="theme-card-desc">{t.general.languageDesc}</div>
                  </div>
                  <div
                    style={{
                      display: 'inline-flex',
                      gap: 2,
                      padding: 2,
                      borderRadius: 8,
                      background: 'var(--surface-code)',
                      flexShrink: 0,
                    }}
                    role="group"
                    aria-label="Language"
                  >
                    {(['en', 'zh'] as const).map((code) => (
                      <button
                        key={code}
                        type="button"
                        onClick={() => onChangeLang(code)}
                        style={{
                          padding: '4px 10px',
                          borderRadius: 6,
                          border: 'none',
                          fontSize: 12,
                          cursor: 'pointer',
                          background: lang === code ? 'var(--accent)' : 'transparent',
                          color: lang === code ? 'var(--accent-ink)' : 'var(--ink-secondary)',
                          fontWeight: lang === code ? 500 : 400,
                        }}
                      >
                        {code === 'en' ? 'English' : '中文'}
                      </button>
                    ))}
                  </div>
                </div>

                {/* 删除会话前二次确认 */}
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 16,
                    padding: '11px 14px',
                  }}
                >
                  <div>
                    <div style={{ fontSize: 13, color: 'var(--ink-primary)' }}>{t.general.confirmDeleteTitle}</div>
                    <div className="theme-card-desc">{t.general.confirmDeleteDesc}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onToggleConfirmBeforeDelete(!confirmBeforeDelete)}
                    style={{
                      padding: '5px 12px',
                      borderRadius: 8,
                      border: 'none',
                      fontSize: 12,
                      cursor: 'pointer',
                      flexShrink: 0,
                      background: confirmBeforeDelete ? 'var(--accent)' : 'var(--surface-active)',
                      color: confirmBeforeDelete ? 'var(--accent-ink)' : 'var(--ink-secondary)',
                      fontWeight: confirmBeforeDelete ? 500 : 400,
                    }}
                  >
                    {confirmBeforeDelete ? t.general.on : t.general.off}
                  </button>
                </div>

                {/* 撤回并编辑消息前二次确认 */}
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 16,
                    padding: '11px 14px',
                  }}
                >
                  <div>
                    <div style={{ fontSize: 13, color: 'var(--ink-primary)' }}>{t.general.confirmRecallTitle}</div>
                    <div className="theme-card-desc">{t.general.confirmRecallDesc}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onToggleConfirmBeforeRecall(!confirmBeforeRecall)}
                    style={{
                      padding: '5px 12px',
                      borderRadius: 8,
                      border: 'none',
                      fontSize: 12,
                      cursor: 'pointer',
                      flexShrink: 0,
                      background: confirmBeforeRecall ? 'var(--accent)' : 'var(--surface-active)',
                      color: confirmBeforeRecall ? 'var(--accent-ink)' : 'var(--ink-secondary)',
                      fontWeight: confirmBeforeRecall ? 500 : 400,
                    }}
                  >
                    {confirmBeforeRecall ? t.general.on : t.general.off}
                  </button>
                </div>

                {/* 工具调用步骤默认折叠 */}
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 16,
                    padding: '11px 14px',
                  }}
                >
                  <div>
                    <div style={{ fontSize: 13, color: 'var(--ink-primary)' }}>
                      {lang === 'zh' ? '工具调用步骤默认折叠' : 'Auto-collapse tool steps'}
                    </div>
                    <div className="theme-card-desc">
                      {lang === 'zh'
                        ? '控制对话中的工具执行步骤默认收拢为单行胶囊还是直接展开。'
                        : 'Collapse tool execution steps into a single summary pill by default.'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onToggleToolStepsAutoCollapse(!toolStepsAutoCollapse)}
                    style={{
                      padding: '5px 12px',
                      borderRadius: 8,
                      border: 'none',
                      fontSize: 12,
                      cursor: 'pointer',
                      flexShrink: 0,
                      background: toolStepsAutoCollapse ? 'var(--accent)' : 'var(--surface-active)',
                      color: toolStepsAutoCollapse ? 'var(--accent-ink)' : 'var(--ink-secondary)',
                      fontWeight: toolStepsAutoCollapse ? 500 : 400,
                    }}
                  >
                    {toolStepsAutoCollapse
                      ? lang === 'zh'
                        ? '自动折叠'
                        : 'Collapsed'
                      : lang === 'zh'
                        ? '默认展开'
                        : 'Expanded'}
                  </button>
                </div>

                {/* 系统运行日志 */}
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 16,
                    padding: '11px 14px',
                  }}
                >
                  <div>
                    <div style={{ fontSize: 13, color: 'var(--ink-primary)' }}>
                      {lang === 'zh' ? '系统运行日志' : 'Runtime Logs'}
                    </div>
                    <div className="theme-card-desc">
                      {lang === 'zh'
                        ? '查看后端异常堆栈与桌面端 Sidecar 启动日志（backend.log / electron.log）。'
                        : 'Open local logs folder for backend tracebacks and sidecar output.'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const desktopApi = (
                        window as unknown as {
                          desktopApi?: { openLogsFolder?: () => Promise<string> };
                        }
                      ).desktopApi;
                      void desktopApi?.openLogsFolder?.();
                    }}
                    style={{
                      padding: '5px 12px',
                      borderRadius: 8,
                      border: 'none',
                      fontSize: 12,
                      cursor: 'pointer',
                      flexShrink: 0,
                      background: 'var(--surface-active)',
                      color: 'var(--ink-primary)',
                    }}
                  >
                    {lang === 'zh' ? '打开日志目录' : 'Open Folder'}
                  </button>
                </div>
              </div>
            </div>
          )}
          {activeTab === 'tools' && <ToolsManagerPanel lang={lang} />}
        </section>
      </div>
    </div>
  );
};
