import { useState } from 'react';
import Modal from '../../components/Modal';
import { Button, JsonEvidence } from './components';
export function ConflictDialog<T extends object>({ mine, latest, revision, onApply, onClose }: { mine: T; latest: T; revision: number; onApply: (rules: T, revision: number) => void; onClose: () => void }) {
  const fields = (Object.keys(mine) as (keyof T)[]).filter(key => JSON.stringify(mine[key]) !== JSON.stringify(latest[key]));
  const [choices, setChoices] = useState<Record<string, 'mine' | 'latest'>>({});
  return <Modal open onClose={onClose} ariaLabel="Compare season revisions"><div className="season-dialog"><h2>Compare with saved revision {revision}</h2><p className="mb-4 text-sm text-slate-600">Your unsaved input is preserved. Choose which version of each changed section to keep, then save against this revision.</p>
    {fields.map(key => <fieldset className="mb-5 border-b pb-4" key={String(key)}><legend className="font-semibold capitalize">{String(key)}</legend><div className="season-fields">{(['mine', 'latest'] as const).map(choice => <label key={choice} className="text-sm"><span className="flex min-h-11 items-center gap-2"><input type="radio" name={`merge-${String(key)}`} checked={choices[String(key)] === choice} onChange={() => setChoices({ ...choices, [String(key)]: choice })} />{choice === 'mine' ? 'Keep my section' : 'Use saved section'}</span><JsonEvidence value={(choice === 'mine' ? mine : latest)[key]} label="Inspect values" /></label>)}</div></fieldset>)}
    {!fields.length && <p>Your input matches the latest saved draft.</p>}
    <div className="season-toolbar"><Button variant="secondary" onClick={onClose}>Keep editing</Button><Button disabled={fields.some(key => !choices[String(key)])} onClick={() => { const merged = { ...latest }; for (const key of fields) if (choices[String(key)] === 'mine') merged[key] = mine[key]; onApply(merged, revision); }}>Apply reviewed choices</Button></div>
  </div></Modal>;
}
