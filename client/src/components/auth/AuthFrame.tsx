import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useSettingsStore } from '../../stores/settingsStore';
import { SUPPORTED_LANGUAGES, type LanguageCode } from '../../lib/i18n';

export function AuthFrame({ children }: { children: ReactNode }) {
  const { t, i18n } = useTranslation();
  const updateSetting = useSettingsStore(state => state.updateSetting);
  return (
    <main className="auth-page">
      <header className="auth-header">
        <div className="auth-brand"><span className="auth-brand__mark" aria-hidden="true">bk<span>.</span></span><span>Beneficial<br />Knowledge</span></div>
        <label className="auth-language">
          <span className="sr-only">{t('auth.language')}</span>
          <select value={i18n.resolvedLanguage} onChange={event => updateSetting('language', event.target.value as LanguageCode)}>
            {SUPPORTED_LANGUAGES.map(language => <option key={language.code} value={language.code}>{language.nativeName}</option>)}
          </select>
        </label>
      </header>
      <div className="auth-content">{children}</div>
    </main>
  );
}
