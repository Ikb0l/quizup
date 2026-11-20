import { useState } from 'react';
import { feedbackPreset, feedbackPolicyErrors, FEEDBACK_MODES, FEEDBACK_PRESETS, FEEDBACK_NUMBER_BOUNDS,
  normalizeFeedbackSnapshot, presetRevealDelayMs, resolveFeedback, type FeedbackMode, type FeedbackProfile, type FeedbackPreset, type MatchFeedbackPolicy } from './matchFeedback';
import { MatchFeedbackPreview } from './MatchFeedbackPreview';
import './match-feedback-settings.css';

type BooleanKey = { [K in keyof FeedbackProfile]: FeedbackProfile[K] extends boolean ? K : never }[keyof FeedbackProfile];
type NumberKey = keyof typeof FEEDBACK_NUMBER_BOUNDS;
const modeLabels: Record<FeedbackMode, string> = { ranked: 'Ranked', practice: 'Practice', tournament: 'Tournament', friend: 'Friend challenges' };
const featureLabels: Record<BooleanKey, string> = {
  answerTime: 'Answer time', speedLabels: 'Speed recognition', scoreBreakdown: 'Point breakdown', streakBadge: 'Persistent streak badge',
  nextMilestone: 'Next milestone (screen reader)', streakCelebrations: 'Streak celebrations', portraitFire: 'Leader and winner fire', leadChanges: 'Lead changes',
  personalBests: 'Match personal bests', closeFinishes: 'Close finishes', bursts: 'Milestone bursts', pointTrails: 'Point trails', embers: 'Fire embers', sound: 'Answer, streak and score sounds',
};

function MilestoneInput({ value, onChange, disabled }: { value: number[] | null; onChange: (value: number[] | null) => void; disabled: boolean }) {
  const [draft, setDraft] = useState<{ signature: string; text: string } | null>(null);
  const signature = JSON.stringify(value);
  const shown = draft?.signature === signature ? draft.text : value?.join(', ') || '';
  return <div className="feedback-admin-field">
    <label htmlFor="feedback-milestones">Streak milestones</label>
    <select aria-label="Milestone calculation" value={value === null ? 'automatic' : 'custom'} disabled={disabled}
      onChange={event => { setDraft(null); onChange(event.target.value === 'automatic' ? null : [3, 5, 7, 9, 10, 11, 13, 15]); }}>
      <option value="automatic">Automatic · adapts to match length</option><option value="custom">Custom milestones</option>
    </select>
    {value !== null && <input id="feedback-milestones" value={shown} disabled={disabled} placeholder="3, 5, 7, 9, 10, 11, 13, 15" aria-describedby="feedback-milestone-hint"
      onChange={event => { const text = event.target.value; const next = text.split(',').map(part => part.trim() ? Number(part.trim()) : NaN);
        setDraft({ signature: JSON.stringify(next), text }); onChange(next); }} />}
    <p id="feedback-milestone-hint">Increasing whole numbers, up to 20 milestones. Targets beyond the match length are skipped. Points keep their existing scoring rules.</p>
  </div>;
}

export function MatchFeedbackSettings({ value, onChange, saving, pacing, answerSeconds, questions }: {
  value: MatchFeedbackPolicy; onChange: (policy: MatchFeedbackPolicy) => void; saving: boolean;
  pacing: { rankedPreset: string; practicePreset: string; tournamentPreset: string; revealDelayMs?: number | null };
  answerSeconds: number; questions: number;
}) {
  const [scope, setScope] = useState<'global' | FeedbackMode>('global');
  const [previewMode, setPreviewMode] = useState<FeedbackMode>('ranked');
  const inherited = scope !== 'global' && value.overrides[scope] === undefined;
  const profile = scope === 'global' ? value.global : resolveFeedback(value, scope);
  const mode = scope === 'global' ? previewMode : scope;
  const flowMode = mode === 'friend' ? 'ranked' : mode;
  const preset = pacing[`${flowMode}Preset`];
  const revealMs = typeof pacing.revealDelayMs === 'number' ? pacing.revealDelayMs : presetRevealDelayMs(flowMode, preset);
  const errors = feedbackPolicyErrors(value);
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
  const number = (key: NumberKey, label: string, unit: string, hint?: string) => <div className="feedback-admin-field" key={key}>
    <div className="feedback-admin-field__label"><label htmlFor={`feedback-${key}`}>{label}</label>{inheritedButton(key)}</div>
    <div className="feedback-admin-number"><input id={`feedback-${key}`} type="number" min={FEEDBACK_NUMBER_BOUNDS[key][0]} max={FEEDBACK_NUMBER_BOUNDS[key][1]} step={1}
      value={Number.isFinite(profile[key]) ? profile[key] : ''} disabled={inherited} aria-invalid={errors.some(error => error.includes(key) || (key.endsWith('Percent') && error.includes('Lightning')))}
      onChange={event => update({ [key]: event.target.valueAsNumber })} /><span>{unit}</span></div>
    {hint && <p>{hint}</p>}
  </div>;
  return <section id="settings-feedback" className="feedback-admin" aria-labelledby="feedback-settings-title">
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
      {errors.length > 0 && <div className="feedback-admin-errors" data-feedback="notice" role="alert"><strong>Check match feedback settings before saving.</strong><ul>{[...new Set(errors)].map(error => <li key={error}>{error}</li>)}</ul></div>}
      <MatchFeedbackPreview profile={normalizeFeedbackSnapshot({ ...profile, version: 1 })} revealMs={Math.max(0, revealMs)} answerMs={answerSeconds * 1000} questions={questions} />
      <details className="feedback-admin-group" open><summary>Answer feedback and streaks</summary>
        <div className="feedback-admin-switches">{(['answerTime', 'speedLabels', 'scoreBreakdown', 'streakBadge', 'nextMilestone', 'streakCelebrations'] as BooleanKey[]).map(toggle)}</div>
        <div className="feedback-admin-grid">
          {number('headlineHoldMs', 'Celebration hold', 'ms', 'An earned streak gets this hold before the next question. Point flights get at least 1.3 seconds; disabled effects keep the base pacing.')}
          <div><MilestoneInput key={scope} value={profile.milestones} disabled={inherited} onChange={milestones => update({ milestones })} />{inheritedButton('milestones')}</div>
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
}
