import { useState } from 'react';
import { conductPolicyErrors, readableMinutes, type RankedConductPolicy } from './conductPolicy';
import './ranked-conduct.css';

type ScalarKey = Exclude<keyof RankedConductPolicy, 'version' | 'cooldownMinutes'>;
const units = { minutes: 1, hours: 60, days: 1440 } as const;
type Unit = keyof typeof units;
const initialUnit = (value: number): Unit => value > 0 && value % 1440 === 0 ? 'days' : value > 0 && value % 60 === 0 ? 'hours' : 'minutes';
const incidentNames = ['1st incident', '2nd incident', '3rd incident', '4th incident', '5th incident and later'];

function CooldownField({ value, index, error, onChange }: { value: number; index: number; error?: string; onChange: (value: number) => void }) {
  // Keep the chosen unit during editing, and derive it again after a reset or reload.
  const [choice, setChoice] = useState<{ value: number; unit: Unit } | null>(null);
  const unit = choice && Object.is(choice.value, value) ? choice.unit : initialUnit(value);
  const amount = Number.isFinite(value) ? value / units[unit] : '';
  const id = `conduct-cooldown-${index}`, name = incidentNames[index];
  const update = (number: number, nextUnit = unit) => {
    const minutes = Math.round(number * units[nextUnit] * 1000000) / 1000000;
    setChoice({ value: minutes, unit: nextUnit });
    onChange(minutes);
  };
  return <li className="conduct-penalty-row">
    <div><label htmlFor={id}>{name}</label><p>{readableMinutes(value)}</p></div>
    <div className="min-w-0">
      <div className="conduct-duration">
        <input id={id} type="number" inputMode="decimal" min={1 / units[unit]} max={10080 / units[unit]} step="any"
          value={amount} onChange={event => update(event.target.valueAsNumber)}
          aria-invalid={!!error} aria-describedby={error ? `${id}-error` : undefined} />
        <select aria-label={`${name} unit`} value={unit} onChange={event => update(Number(amount) || Number.NaN, event.target.value as Unit)}>
          <option value="minutes">Minutes</option><option value="hours">Hours</option><option value="days">Days</option>
        </select>
      </div>
      {error && <p className="conduct-field-error" id={`${id}-error`}>{error}</p>}
    </div>
  </li>;
}

export function RankedConductSettings({ value, onChange, saving }: {
  value: RankedConductPolicy; onChange: (policy: RankedConductPolicy) => void; saving: boolean;
}) {
  const errors = conductPolicyErrors(value);
  const field = (key: ScalarKey, label: string, hint: string, min: number, max: number, unit: string) => {
    const id = `conduct-${key}`;
    return <div className="conduct-field" key={key}>
      <label htmlFor={id}>{label}</label>
      <p id={`${id}-hint`}>{hint}</p>
      <div className="conduct-number">
        <input id={id} type="number" inputMode="numeric" min={min} max={max} step="1"
          value={Number.isFinite(value[key]) ? value[key] : ''} onChange={event => onChange({ ...value, [key]: event.target.valueAsNumber })}
          aria-invalid={!!errors[key]} aria-describedby={`${id}-hint${errors[key] ? ` ${id}-error` : ''}`} />
        <span aria-hidden="true">{unit}</span>
      </div>
      {errors[key] && <p className="conduct-field-error" id={`${id}-error`}>{errors[key]}</p>}
    </div>;
  };
  return <section id="settings-conduct" className="conduct-settings" aria-labelledby="conduct-settings-title">
    <div className="mb-5">
      <h2 id="conduct-settings-title" className="text-lg font-semibold text-slate-900">Ranked conduct</h2>
      <p className="mt-1 text-sm text-slate-600">Leaving, reconnecting and inactivity in global and topic ranked matches.</p>
      <p className="mt-2 text-xs text-slate-500">Changes apply to new matches. Practice remains available during a cooldown. Tournament rules are separate.</p>
    </div>
    <fieldset disabled={saving} className="min-w-0 space-y-5">
      <legend className="sr-only">Ranked conduct rules</legend>
      <div className="grid gap-5 lg:grid-cols-2">
        <section className="conduct-settings-group" aria-labelledby="conduct-reconnection">
          <h3 id="conduct-reconnection">Reconnection</h3>
          <p className="conduct-group-intro">Give players time to recover a lost connection.</p>
          {field('reconnectSeconds', 'Reconnect window (seconds)', 'Time to return after a single disconnect.', 15, 120, 'seconds')}
          {field('totalDisconnectSeconds', 'Total disconnect allowance (seconds)', 'Shared across all disconnects in the same match.', 30, 300, 'seconds')}
        </section>
        <section className="conduct-settings-group" aria-labelledby="conduct-inactivity">
          <h3 id="conduct-inactivity">Inactivity</h3>
          <p className="conduct-group-intro">Warn first. Both forfeit thresholds must be reached.</p>
          {field('afkWarningQuestions', 'Warn after unanswered questions', 'Consecutive unanswered questions before the warning.', 1, 5, 'questions')}
          {field('afkForfeitQuestions', 'Forfeit after unanswered questions', 'Minimum consecutive misses before an inactivity forfeit.', 2, 10, 'questions')}
          {field('afkAnswerSeconds', 'Minimum unanswered time (seconds)', 'Counts answer time, excluding reading and animations.', 30, 180, 'seconds')}
        </section>
      </div>
      <section className="conduct-settings-group" aria-labelledby="conduct-penalties">
        <h3 id="conduct-penalties">Penalties</h3>
        <p className="conduct-group-intro">Each new incident uses the next cooldown. Rating losses stay at the normal match amount.</p>
        {field('incidentWindowDays', 'Count incidents within (days)', 'Older incidents no longer increase the next penalty.', 1, 30, 'days')}
        <ol className="conduct-penalties" aria-label="Cooldown escalation">
          {value.cooldownMinutes.map((minutes, index) => <CooldownField key={index} index={index} value={minutes}
            error={errors[`cooldown-${index}`]} onChange={next => onChange({ ...value,
              cooldownMinutes: value.cooldownMinutes.map((current, i) => i === index ? next : current) })} />)}
        </ol>
        <p className="mt-3 text-xs text-slate-500">Each cooldown must be at least as long as the one before it. Maximum: 7 days.</p>
      </section>
    </fieldset>
  </section>;
}
