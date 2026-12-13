import { GAME_NUMBER_RULES, type GameNumberField } from '../../../../server/src/shared/game-setting-rules';

type Props = {
  field: GameNumberField;
  label: string;
  value: number;
  onChange: (next: number) => void;
  error?: string;
};

export function NumberField({ field, label, value, onChange, error }: Props) {
  const id = 'match-' + field;
  const [min, max, step] = GAME_NUMBER_RULES[field];
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium text-slate-700 mb-1">{label}</label>
      <input
        id={id}
        type="number"
        required
        min={min}
        max={max}
        step={step}
        value={Number.isFinite(value) ? value : ''}
        onChange={event => onChange(event.currentTarget.valueAsNumber)}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? id + '-error' : undefined}
        className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-primary-500 focus:border-transparent"
      />
      {error && <p id={id + '-error'} className="col-span-full mt-1 text-xs text-red-700">{error}</p>}
    </div>
  );
}
