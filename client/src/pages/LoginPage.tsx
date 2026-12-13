import { playerErrorText } from '../lib/player-feedback';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuthStore } from '../stores/authStore';
import { nakama, type TelegramLoginPayload } from '../shared/lib/nakama';
import { AuthFrame } from '../components/auth/AuthFrame';
import { authErrorKey, loadTelegramLoginScript } from '../lib/auth-entry';

type AuthMode = 'login' | 'register';
type FieldName = 'nickname' | 'password' | 'confirmPassword' | 'referralCode';

export function LoginPage() {
  const { t } = useTranslation();
  const [mode, setMode] = useState<AuthMode>('login');
  const [nickname, setNickname] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [referralCode, setReferralCode] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<FieldName, string>>>({});
  const [validatedCode, setValidatedCode] = useState('');
  const [validatingCode, setValidatingCode] = useState(false);
  const [telegramLoading, setTelegramLoading] = useState(false);
  const [telegramError, setTelegramError] = useState('');
  const referralRequest = useRef(0);
  const telegramRequest = useRef(0);
  const submitting = useRef(false);
  const { isLoading, error, clearError, webLogin, webRegister, telegramWebLogin } = useAuthStore();
  const busy = isLoading || telegramLoading;
  const normalizedCode = referralCode.trim().toUpperCase();
  const referralValid = Boolean(normalizedCode && validatedCode === normalizedCode);
  const telegramBotId = Number(import.meta.env.VITE_TELEGRAM_BOT_ID || 0);
  const telegramBotUsername = String(import.meta.env.VITE_TELEGRAM_BOT_USERNAME || '').replace(/^@/, '').trim();
  const hasTelegramLogin = Number.isSafeInteger(telegramBotId) && telegramBotId > 0;
  const telegramBotUrl = /^[a-zA-Z0-9_]+$/.test(telegramBotUsername) ? `https://t.me/${telegramBotUsername}` : '';
  const serverErrorKey = error ? authErrorKey(error, mode === 'register' ? 'auth.errors.registrationFailed' : 'auth.errors.requestFailed') : '';
  const serverField: FieldName | null = serverErrorKey.includes('referral') ? 'referralCode' : serverErrorKey.endsWith('nicknameTaken') ? 'nickname' : null;
  useEffect(() => {
    if (serverField && !busy) document.getElementById('auth-' + serverField)?.focus();
  }, [serverField, busy]);
  const fieldError = (field: FieldName) => fieldErrors[field] || (field === serverField ? serverErrorKey : '');

  useEffect(() => () => { referralRequest.current++; telegramRequest.current++; }, []);

  const clearFieldError = (field: FieldName) => {
    setFieldErrors(previous => ({ ...previous, [field]: '' }));
    clearError();
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting.current || busy) return;
    clearError();
    const errors: Partial<Record<FieldName, string>> = {};
    if (!nickname.trim()) errors.nickname = 'auth.errors.nicknameRequired';
    if (!password) errors.password = 'auth.errors.passwordRequired';
    if (mode === 'register') {
      if (!/^[a-zA-Z0-9_]{3,20}$/.test(nickname.trim())) errors.nickname = 'auth.errors.nicknameFormat';
      if (password.length < 6) errors.password = 'auth.errors.passwordLength';
      if (password !== confirmPassword || !confirmPassword) errors.confirmPassword = 'auth.errors.passwordMismatch';
      if (!referralValid) errors.referralCode = 'auth.errors.checkReferral';
    }
    setFieldErrors(errors);
    const firstError = Object.keys(errors)[0];
    if (firstError) {
      document.getElementById(`auth-${firstError}`)?.focus();
      return;
    }
    submitting.current = true;
    try {
      if (mode === 'register') await webRegister(nickname.trim(), password, normalizedCode);
      else await webLogin(nickname.trim(), password);
    } catch {
      // The store owns the server error, without discarding the form values.
    } finally {
      submitting.current = false;
    }
  };

  const validateReferralCode = async () => {
    if (validatingCode || busy || !normalizedCode) return;
    const request = ++referralRequest.current;
    const code = normalizedCode;
    setValidatingCode(true);
    setValidatedCode('');
    clearFieldError('referralCode');
    try {
      const result = await nakama.validateReferralCode(code);
      if (request !== referralRequest.current) return;
      if (result.valid) setValidatedCode(code);
      else setFieldErrors(previous => ({ ...previous, referralCode: authErrorKey(result.error || '', 'auth.errors.referralInvalid') }));
    } catch (failure) {
      if (request !== referralRequest.current) return;
      setFieldErrors(previous => ({ ...previous, referralCode: authErrorKey(failure instanceof Error ? failure.message : '', 'auth.errors.referralCheck') }));
    } finally {
      if (request === referralRequest.current) setValidatingCode(false);
    }
  };

  const switchMode = (next: AuthMode) => {
    if (busy || next === mode) return;
    referralRequest.current++;
    setValidatingCode(false);
    setValidatedCode('');
    setFieldErrors({});
    setTelegramError('');
    setPassword('');
    setConfirmPassword('');
    clearError();
    setMode(next);
  };

  const handleTelegramLogin = async () => {
    if (submitting.current || busy || !hasTelegramLogin) return;
    submitting.current = true;
    const request = ++telegramRequest.current;
    clearError();
    setTelegramError('');
    setTelegramLoading(true);
    const finish = () => { if (request === telegramRequest.current) { setTelegramLoading(false); submitting.current = false; } };
    try {
      await loadTelegramLoginScript();
      if (request !== telegramRequest.current) return;
      window.Telegram!.Login!.auth({ bot_id: telegramBotId, request_access: true }, async payload => {
        if (request !== telegramRequest.current) return;
        if (!payload) {
          setTelegramError('auth.errors.telegramCancelled');
          finish();
          return;
        }
        try { await telegramWebLogin(payload as TelegramLoginPayload); }
        catch { /* The store owns the server error. */ }
        finally { finish(); }
      });
    } catch {
      if (request === telegramRequest.current) setTelegramError('auth.errors.telegramUnavailable');
      finish();
    }
  };

  const hint = (field: FieldName, defaultKey?: string) => (
    <span id={`auth-${field}-hint`} className={fieldError(field) ? 'auth-field__error' : 'auth-field__hint'} aria-live="polite">
      {fieldError(field) ? t(fieldError(field)) : defaultKey ? t(defaultKey) : ''}
    </span>
  );

  return (
    <AuthFrame>
      <section className="auth-card" aria-labelledby="auth-title">
        <div className="auth-intro"><h1 id="auth-title">{t(mode === 'login' ? 'auth.welcome' : 'auth.join')}</h1><p>{t(mode === 'login' ? 'auth.loginIntro' : 'auth.registerIntro')}</p></div>
        <div className="auth-modes" aria-label={t('auth.method')}>
          <button type="button" aria-pressed={mode === 'login'} disabled={busy} onClick={() => switchMode('login')}>{t('auth.login')}</button>
          <button type="button" aria-pressed={mode === 'register'} disabled={busy} onClick={() => switchMode('register')}>{t('auth.register')}</button>
        </div>
        {((serverErrorKey && !serverField) || telegramError) && <p className="auth-error" data-feedback="notice" role="alert">{serverErrorKey === 'feedback.rateLimited' ? playerErrorText(t, error, 'load') : t(serverErrorKey || telegramError)}</p>}
        <form onSubmit={handleSubmit} noValidate aria-busy={isLoading} className="auth-form">
          <div className="auth-field">
            <label htmlFor="auth-nickname">{t('auth.nickname')}</label>
            <input id="auth-nickname" name="username" value={nickname} onChange={event => { setNickname(event.target.value); clearFieldError('nickname'); }} disabled={busy} required autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={mode === 'register' ? 20 : undefined} aria-invalid={Boolean(fieldError('nickname'))} aria-describedby="auth-nickname-hint" />
            {hint('nickname', mode === 'register' ? 'auth.nicknameHint' : undefined)}
          </div>
          <div className="auth-field">
            <label htmlFor="auth-password">{t('auth.password')}</label>
            <input id="auth-password" name="password" type="password" value={password} onChange={event => { setPassword(event.target.value); clearFieldError('password'); clearFieldError('confirmPassword'); }} disabled={busy} required autoComplete={mode === 'register' ? 'new-password' : 'current-password'} aria-invalid={Boolean(fieldError('password'))} aria-describedby="auth-password-hint" />
            {hint('password', mode === 'register' ? 'auth.passwordHint' : undefined)}
          </div>
          {mode === 'register' && <>
            <div className="auth-field">
              <label htmlFor="auth-confirmPassword">{t('auth.confirmPassword')}</label>
              <input id="auth-confirmPassword" name="confirm-password" type="password" value={confirmPassword} onChange={event => { setConfirmPassword(event.target.value); clearFieldError('confirmPassword'); }} disabled={busy} required autoComplete="new-password" aria-invalid={Boolean(fieldError('confirmPassword'))} aria-describedby="auth-confirmPassword-hint" />
              {hint('confirmPassword')}
            </div>
            <div className="auth-field">
              <label htmlFor="auth-referralCode">{t('auth.referralCode')}</label>
              <div className="auth-referral">
                <input id="auth-referralCode" name="referral-code" value={referralCode} onChange={event => {
                  referralRequest.current++;
                  setReferralCode(event.target.value.toUpperCase());
                  setValidatedCode('');
                  setValidatingCode(false);
                  clearFieldError('referralCode');
                }} disabled={busy} required maxLength={20} autoCapitalize="characters" autoComplete="off" spellCheck={false} aria-invalid={Boolean(fieldError('referralCode'))} aria-describedby="auth-referralCode-hint auth-referral-status" />
                <button type="button" onClick={validateReferralCode} disabled={busy || validatingCode || !normalizedCode}>{t(validatingCode ? 'auth.checking' : 'auth.check')}</button>
              </div>
              {hint('referralCode', 'auth.referralHint')}
              <span id="auth-referral-status" className="auth-field__success" role="status">{referralValid && <><span aria-hidden="true">✓ </span>{t('auth.referralValid')}</>}</span>
            </div>
          </>}
          <button type="submit" className="auth-submit" disabled={busy || (mode === 'register' && !referralValid)}>
            {isLoading && <span className="auth-submit__pulse" aria-hidden="true" />}
            {t(isLoading ? mode === 'login' ? 'auth.loggingIn' : 'auth.creatingAccount' : mode === 'login' ? 'auth.login' : 'auth.createAccount')}
          </button>
          <span className="sr-only" role="status">{isLoading ? t('auth.submitting') : ''}</span>
        </form>
        {(hasTelegramLogin || telegramBotUrl) && <div className="auth-telegram">
          <p className="auth-telegram__divider">{t('auth.or')}</p>
          {hasTelegramLogin && <button type="button" className="auth-telegram__login" onClick={handleTelegramLogin} disabled={busy}>{t(telegramLoading ? 'auth.telegramWaiting' : 'auth.telegramLogin')}</button>}
          {telegramLoading && !isLoading && <button type="button" className="auth-telegram__link" onClick={() => { telegramRequest.current++; submitting.current = false; setTelegramLoading(false); }}>{t('auth.cancel')}</button>}
          {telegramBotUrl && <a className="auth-telegram__link" href={telegramBotUrl} target="_blank" rel="noopener noreferrer">{t('auth.telegramOpen')}</a>}
        </div>}
      </section>
    </AuthFrame>
  );
}

export default LoginPage;
