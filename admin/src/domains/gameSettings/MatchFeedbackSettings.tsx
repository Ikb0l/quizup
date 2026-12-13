import { forwardRef, useImperativeHandle, useRef, useState } from 'react';
import { feedbackPreset, feedbackPolicyErrors, FEEDBACK_MODES, FEEDBACK_PRESETS, FEEDBACK_NUMBER_BOUNDS,
  normalizeFeedbackSnapshot, presetRevealDelayMs, resolveFeedback, type FeedbackMode, type FeedbackProfile, type FeedbackPreset, type MatchFeedbackPolicy } from './matchFeedback';
import { MatchFeedbackPreview } from './MatchFeedbackPreview';
import './match-feedback-settings.css';

type BooleanKey = { [K in keyof FeedbackProfile]: FeedbackProfile[K] extends boolean ? K : never }[keyof FeedbackProfile];
type NumberKey = keyof typeof FEEDBACK_NUMBER_BOUNDS;
type FeedbackScope = 'global' | FeedbackMode;
const modeLabels: Record<FeedbackMode, string> = { ranked: 'Ranked', practice: 'Practice', tournament: 'Tournament', friend: 'Friend challenges' };
const featureLabels: Record<BooleanKey, string> = {
  answerTime: 'Answer time', speedLabels: 'Speed recognition', scoreBreakdown: 'Point breakdown', streakBadge: 'Persistent streak badge',
  nextMilestone: 'Next milestone (screen reader)', streakCelebrations: 'Streak celebrations', portraitFire: 'Leader and winner fire', leadChanges: 'Lead changes',
  personalBests: 'Match personal bests', closeFinishes: 'Close finishes', bursts: 'Milestone bursts', pointTrails: 'Point trails', embers: 'Fire embers', sound: 'Answer, streak and score sounds',
};

function MilestoneInput({ scope, value, onChange, disabled, invalid }: {
  scope: FeedbackScope; value: number[] | null; onChange: (value: number[] | null) => void; disabled: boolean; invalid: boolean;
}) {
  const [drafts, setDrafts] = useState<Partial<Record<FeedbackScope, { signature: string; text: string }>>>({});
  const draft = drafts[scope];
  const signature = JSON.stringify(value);
  const shown = draft?.signature === signature ? draft.text : value?.map(n => Number.isFinite(n) ? n : '').join(', ') || '';
  return <div className="feedback-admin-field">
    <label htmlFor={value === null ? 'feedback-calculation' : 'feedback-milestones'}>Streak milestones</label>
    <select id="feedback-calculation" aria-label="Milestone calculation" value={value === null ? 'automatic' : 'custom'} disabled={disabled}
      onChange={event => { setDrafts({ ...drafts, [scope]: undefined }); onChange(event.target.value === 'automatic' ? null : [3, 5, 7, 9, 10, 11, 13, 15]); }}>
      <option value="automatic">Automatic · adapts to match length</option><option value="custom">Custom milestones</option>
    </select>
    {value !== null && <input id="feedback-milestones" value={shown} disabled={disabled} placeholder="3, 5, 7, 9, 10, 11, 13, 15" aria-invalid={invalid} aria-describedby={invalid ? 'feedback-milestone-hint feedback-errors' : 'feedback-milestone-hint'}
      onChange={event => { const text = event.target.value; const next = text.split(',').map(part => part.trim() ? Number(part.trim()) : NaN);
        setDrafts({ ...drafts, [scope]: { signature: JSON.stringify(next), text } }); onChange(next); }} />}
    <p id="feedback-milestone-hint" className={invalid ? 'feedback-field-error' : undefined}>Enter up to 20 increasing whole numbers from 1 to 1000. Targets beyond the match length are skipped.</p>
  </div>;
}

type FeedbackSettingsProps = {
  value: MatchFeedbackPolicy; onChange: (policy: MatchFeedbackPolicy) => void; saving: boolean;
  pacing: { rankedPreset: string; practicePreset: string; tournamentPreset: string; revealDelayMs?: number | null };
  answerSeconds: number; questions: number;
};

const errorScope = (message: string) => FEEDBACK_MODES.find(mode => message.startsWith(mode + ': ')) ?? 'global';

export const MatchFeedbackSettings = forwardRef<{ focusFirstInvalid: () => void }, FeedbackSettingsProps>(
function MatchFeedbackSettings({ value, onChange, saving, pacing, answerSeconds, questions }, ref) {
  const editor = useRef<HTMLElement>(null);
  const [scope, setScope] = useState<FeedbackScope>('global');
  const [previewMode, setPreviewMode] = useState<FeedbackMode>('ranked');
  const inherited = scope !== 'global' && value.overrides[scope] === undefined;
  const profile = scope === 'global' ? value.global : resolveFeedback(value, scope);
  const mode = scope === 'global' ? previewMode : scope;
  const flowMode = mode === 'friend' ? 'ranked' : mode;
  const preset = pacing[`${flowMode}Preset`];
  const revealMs = typeof pacing.revealDelayMs === 'number' ? pacing.revealDelayMs : presetRevealDelayMs(flowMode, preset);
  const errors = feedbackPolicyErrors(value);
  const scopeErrors = errors.filter(error => errorScope(error) === (inherited ? 'global' : scope));
  const firstInvalidScope = errors.length ? errorScope(errors[0]) : null;
  useImperativeHandle(ref, () => ({
    focusFirstInvalid() {
      if (!firstInvalidScope) return;
      setScope(firstInvalidScope);
      requestAnimationFrame(() => {
        const input = editor.current?.querySelector<HTMLInputElement>('input[aria-invalid="true"]:enabled');
        const group = input?.closest('details');
        if (group) group.open = true;
        input?.focus();
      });
    },
  }), [firstInvalidScope]);
  const selectedPreset = FEEDBACK_PRESETS.find(name => {
    const bundle = feedbackPreset(name);
    return (Object.keys(bundle) as (keyof FeedbackProfile)[]).every(key => JSON.stringify(bundle[key]) === JSON.stringify(profile[key]));
  }) || 'custom';
  const update = (patch: Partial<FeedbackProfile>) => onChange(scope === 'global'
    ? { ...value, global: { ...value.global, ...patch } }
    : { ...value, overrides: { ...value.overrides, [scope]: { ...value.overrides[scope], ...patch } } });
  const resetOverride = (key: keyof FeedbackProfile) => {
    if (scope === 'global') return;
    const override = { ...value.overrides[scope] }; delete override[key];
    onChange({ ...value, overrides: { ...value.overrides, [scope]: override } });
  };
  const inheritedButton = (key: keyof FeedbackProfile) => scope !== 'global' && Object.prototype.hasOwnProperty.call(value.overrides[scope] || {}, key)
    ? <button type="button" className="feedback-use-global" onClick={() => resetOverride(key)} disabled={saving}>Use global</button> : null;
  const toggle = (key: BooleanKey) => {
    const dependent = (key === 'nextMilestone' && !profile.streakBadge) || (key === 'embers' && !profile.portraitFire);
    return <div className="feedback-admin-toggle" key={key}>
      <label><input type="checkbox" checked={profile[key]} disabled={inherited || dependent} onChange={event => update({ [key]: event.target.checked })} />{featureLabels[key]}</label>
      {inheritedButton(key)}
    </div>;
  };
  const number = (key: NumberKey, label: string, unit: string, hint?: string) => {
    const [min, max] = FEEDBACK_NUMBER_BOUNDS[key];
    const error = scopeErrors.some(message => message.includes(key)) ? `Enter a whole number from ${min} to ${max}.`
      : key.endsWith('Percent') && scopeErrors.some(message => message.includes('Lightning')) ? 'Lightning must be lower than Fast.' : null;
    return <div className="feedback-admin-field" key={key}>
      <div className="feedback-admin-field__label"><label htmlFor={`feedback-${key}`}>{label}</label>{inheritedButton(key)}</div>
      <div className="feedback-admin-number"><input id={`feedback-${key}`} type="number" min={min} max={max} step={1}
        value={Number.isFinite(profile[key]) ? profile[key] : ''} disabled={inherited} aria-invalid={!!error}
        aria-describedby={error ? `feedback-${key}-error` : undefined}
        onChange={event => update({ [key]: event.target.valueAsNumber })} /><span>{unit}</span></div>
      {error && <p className="feedback-field-error" id={`feedback-${key}-error`}>{error}</p>}
      {hint && <p>{hint}</p>}
    </div>;
  };
  return <section ref={editor} id="settings-feedback" className="feedback-admin" aria-labelledby="feedback-settings-title">
    <h2 id="feedback-settings-title">Match feedback</h2>
    <p>Flying points, streak bursts and animated fire. Changes apply to newly created matches and friend challenges.</p>
    <fieldset disabled={saving}>
      <legend className="sr-only">Match feedback settings</legend>
      <div className="feedback-admin-top">
        <label>Configure<select value={scope} onChange={event => setScope(event.target.value as typeof scope)}>
          <option value="global">Global defaults</option>{FEEDBACK_MODES.map(mode => <option key={mode} value={mode}>{modeLabels[mode]}</option>)}
        </select></label>
        <label>Presentation preset<select value={selectedPreset} disabled={inherited} onChange={event => update(feedbackPreset(event.target.value as FeedbackPreset))}>
          <option value="custom" disabled>Custom</option><option value="subtle">Subtle</option><option value="balanced">Balanced</option><option value="energetic">Energetic</option>
        </select></label>
        {scope === 'global' && <label>Preview pacing<select value={previewMode} onChange={event => setPreviewMode(event.target.value as FeedbackMode)}>{FEEDBACK_MODES.map(mode => <option key={mode} value={mode}>{modeLabels[mode]}</option>)}</select></label>}
      </div>
      {scope !== 'global' && <label className="feedback-inherit"><input type="checkbox" checked={inherited} onChange={event => {
        const overrides = { ...value.overrides };
        if (event.target.checked) delete overrides[scope]; else overrides[scope] = {};
        onChange({ ...value, overrides });
      }} />Use global settings for {modeLabels[scope].toLowerCase()}</label>}
      {scope === 'friend' && <p className="feedback-admin-hint">Used for both live and saved friend challenges.</p>}
      {errors.length > 0 && <div className="feedback-admin-errors" id="feedback-errors" data-feedback="notice" role="alert"><strong>Check match feedback settings before saving.</strong><ul>{[...new Set(errors)].map(error => <li key={error}>{error}</li>)}</ul></div>}
      <MatchFeedbackPreview invalid={scopeErrors.length > 0} profile={normalizeFeedbackSnapshot({ ...profile, version: 1 })}
        revealMs={Math.max(0, revealMs)} answerMs={answerSeconds * 1000} questions={questions} />
      <details className="feedback-admin-group" open><summary>Answer feedback and streaks</summary>
        <div className="feedback-admin-switches">{(['answerTime', 'speedLabels', 'scoreBreakdown', 'streakBadge', 'nextMilestone', 'streakCelebrations'] as BooleanKey[]).map(toggle)}</div>
        <div className="feedback-admin-grid">
          {number('headlineHoldMs', 'Celebration hold', 'ms', 'An earned streak gets this hold before the next question. Point flights get at least 1.3 seconds; disabled effects keep the base pacing.')}
          <div><MilestoneInput scope={scope} value={profile.milestones} disabled={inherited} invalid={scopeErrors.some(error => error.includes('Milestones'))} onChange={milestones => update({ milestones })} />{inheritedButton('milestones')}</div>
          {number('lightningPercent', 'Lightning threshold', '% of answer time')}
          {number('fastPercent', 'Fast threshold', '% of answer time', 'These effects recognize speed. Awarded points keep the existing scoring rules.')}
        </div>
      </details>
      <details className="feedback-admin-group"><summary>Fire, effects and sound</summary>
        <div className="feedback-admin-grid">
          <div className="feedback-admin-field"><div className="feedback-admin-field__label"><label htmlFor="feedback-intensity">Effect intensity</label>{inheritedButton('intensity')}</div>
            <select id="feedback-intensity" value={profile.intensity} disabled={inherited} onChange={event => update({ intensity: event.target.value as FeedbackProfile['intensity'] })}>
              <option value="off">Off · keep scores and streak badge</option><option value="subtle">Subtle</option><option value="standard">Standard</option><option value="strong">Strong</option>
            </select><p>Animated fire surrounds the leader and celebrates the winner. Player reduced-motion preferences always apply.</p></div>
          {number('soundGain', 'Feedback sound volume', '%', '100% preserves the current sound mix. Player mute and volume settings always apply.')}
        </div>
        <div className="feedback-admin-switches">{(['portraitFire', 'embers', 'bursts', 'pointTrails', 'sound'] as BooleanKey[]).map(toggle)}</div>
      </details>
      <details className="feedback-admin-group"><summary>Lead changes and match highlights</summary>
        <div className="feedback-admin-switches">{(['leadChanges', 'personalBests', 'closeFinishes'] as BooleanKey[]).map(toggle)}</div>
        <div className="feedback-admin-grid">
          {number('headlineCooldown', 'Secondary headline cooldown', 'questions', 'Streak milestones can always celebrate. The confirmed streak badge remains between bursts.')}
          {number('personalBestLimit', 'Match-best headline limit', 'per match')}
          {number('closeFinishPoints', 'Close-finish margin', 'points')}
        </div>
      </details>
    </fieldset>
  </section>;
});
