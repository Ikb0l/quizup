import { SeasonDependencyImpact } from '../seasons/DependencyImpact';
import { useRef, useState } from 'react';
import { previewProgression, progressionRequestId, useProgressionMutation } from './api';
import { Card, Details, ErrorBanner, Field, buttonClass, inputClass, secondaryClass } from './components';
import type { Catalogue, Control, Overview, Preview } from './contracts';
import { confirmAction } from '../../lib/confirm';
import { toastSuccess } from '../../lib/toast';

type Rules = Catalogue['rules'];
const labels: Record<keyof Rules, string> = { attemptXp: 'Fresh attempt XP', correctXp: 'Additional correct answer XP', completionPerQuestion: 'Completion XP per engaged question', completionQuestionCap: 'Completion question limit', winXp: 'Eligible competitive win XP', dailyXp: 'First learning day XP', secondaryMultiplier: 'Practice / bot / challenge multiplier', dailyCap: 'Overall daily XP ceiling', secondaryDailyCap: 'Secondary mode daily XP ceiling' };
const clone = (catalogue: Catalogue): Catalogue => JSON.parse(JSON.stringify(catalogue));
export default function ProgressionRules({ data, canConfigure }: { data: Overview; canConfigure: boolean }) {
  const [catalogue, setCatalogue] = useState(() => clone(data.catalogue));
  const [flags, setFlags] = useState(() => ({ captureEnabled: data.control.captureEnabled, applyEnabled: data.control.applyEnabled, uiEnabled: data.control.uiEnabled, notificationsEnabled: data.control.notificationsEnabled, cohortPercent: data.control.cohortPercent }));
  const [baseRevision, setBaseRevision] = useState(data.control.revision);
  const [mode, setMode] = useState<'release' | 'flags'>('release');
  const [draftId, setDraftId] = useState(progressionRequestId);
  const [draftRevision, setDraftRevision] = useState(0);
  const [name, setName] = useState('Progression release');
  const [reason, setReason] = useState('');
  const [activateAt, setActivateAt] = useState('');
  const previewGeneration = useRef(0);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewError, setPreviewError] = useState<unknown>(null);
  const [previewing, setPreviewing] = useState(false);
  const [requestId, setRequestId] = useState(progressionRequestId);
  const save = useProgressionMutation('draft_save');
  const publish = useProgressionMutation('publish');
  const resetPreview = () => { previewGeneration.current += 1; setPreview(null); setPreviewError(null); setRequestId(progressionRequestId()); };
  const edit = (next: Catalogue) => { setCatalogue(next); resetPreview(); };
  const payload = () => ({ kind: 'release', requestId, expectedRevision: baseRevision, ...(mode === 'release' ? { catalogue } : {}), flags, reason, ...(mode === 'release' && activateAt ? { activateAt: new Date(activateAt).toISOString() } : {}) });
  async function runPreview() {
    const generation = ++previewGeneration.current;
    setPreviewing(true); setPreviewError(null); setPreview(null);
    try { const result = await previewProgression(payload()); if (generation === previewGeneration.current) setPreview(result); } catch (error) { if (generation === previewGeneration.current) setPreviewError(error); } finally { setPreviewing(false); }
  }
  async function publishRelease() {
    if (!preview) return;
    if (!await confirmAction({ title: 'Publish this progression change?', message: 'The previewed settings will become an immutable release. New matches use the activated rules; existing awards retain their original versions.', confirmLabel: 'Publish previewed change', tone: 'danger' })) return;
    try {
      const result = await publish.mutateAsync({ ...payload(), previewHash: preview.previewHash });
      if (typeof result.revision === 'number') setBaseRevision(result.revision);
      setPreview(null); setRequestId(progressionRequestId()); toastSuccess('Progression change published.');
    } catch { /* Mutation error remains next to the controls. Keep requestId for safe retry. */ }
  }
  async function saveDraft() {
    try {
      const result = await save.mutateAsync({ id: draftId, name, expectedRevision: draftRevision, catalogue, requestId });
      if (typeof result.revision === 'number') setDraftRevision(result.revision);
      setRequestId(progressionRequestId()); toastSuccess('Draft saved.');
    } catch { /* Render the mutation error below. */ }
  }
  function reloadCurrent() { setCatalogue(clone(data.catalogue)); setFlags({ captureEnabled: data.control.captureEnabled, applyEnabled: data.control.applyEnabled, uiEnabled: data.control.uiEnabled, notificationsEnabled: data.control.notificationsEnabled, cohortPercent: data.control.cohortPercent }); setBaseRevision(data.control.revision); setDraftId(progressionRequestId()); setDraftRevision(0); resetPreview(); }
  return <div className="space-y-6">
    {!canConfigure && <p className="rounded-lg bg-slate-100 p-3 text-sm">You have view access. Publication and recovery controls require the corresponding administrator capability.</p>}
    {baseRevision !== data.control.revision && <p data-feedback="warning" role="alert" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">The active configuration changed. Reload the current release before publishing. Your unsaved draft remains visible.</p>}
    <Card title="Versioned release">
      <div className="flex flex-wrap items-end gap-3"><button className={secondaryClass} onClick={reloadCurrent}>Load current release</button>
        <Field label="Saved draft"><select className={inputClass} value={draftRevision ? draftId : ''} onChange={e => { const draft = data.drafts.find(d => d.id === e.target.value); if (!draft) return; setCatalogue(clone(draft.catalogue)); setName(draft.name); setDraftId(draft.id); setDraftRevision(draft.revision); setBaseRevision(data.control.revision); resetPreview(); }}><option value="">Select a saved draft</option>{data.drafts.map(d => <option key={d.id} value={d.id}>{d.name} · revision {d.revision}</option>)}</select></Field>
        <button className={secondaryClass} disabled={!canConfigure} onClick={() => { setDraftId(progressionRequestId()); setDraftRevision(0); resetPreview(); }}>Copy to new draft</button></div>
      <fieldset disabled={!canConfigure || publish.isPending} className="space-y-4">
        <Field label="Change type"><select className={inputClass} value={mode} onChange={e => { setMode(e.target.value as 'release' | 'flags'); resetPreview(); }}><option value="release">Publish rules and catalogue</option><option value="flags">Change rollout controls only</option></select></Field>
        {mode === 'release' && <><div className="grid gap-4 sm:grid-cols-3"><Field label="Draft name"><input className={inputClass} value={name} onChange={e => { setName(e.target.value); resetPreview(); }} maxLength={100} /></Field>
          <Field label="Rules version"><input className={inputClass} value={catalogue.rulesVersion} onChange={e => edit({ ...catalogue, rulesVersion: e.target.value })} pattern="[a-z0-9][a-z0-9_.-]*" maxLength={64} /></Field>
          <Field label="Catalogue version"><input className={inputClass} value={catalogue.version} onChange={e => edit({ ...catalogue, version: e.target.value })} maxLength={64} /></Field></div>
          <p className="text-sm text-slate-600">Use a new version when changing published rules or copy. Definitions, achievement predicates and level thresholds are fixed by the deployed evaluator.</p>
          <button className={secondaryClass} disabled={save.isPending || !name.trim()} onClick={() => void saveDraft()}>{save.isPending ? 'Saving…' : `Save draft${draftRevision ? ` · revision ${draftRevision}` : ''}`}</button><ErrorBanner error={save.error} /></>}
      </fieldset>
    </Card>
    {mode === 'release' && <>
      <Card title="Earning rules"><fieldset disabled={!canConfigure} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{(Object.keys(labels) as (keyof Rules)[]).map(key => <Field key={key} label={labels[key]}><input type="number" className={inputClass} value={catalogue.rules[key]} min={0} max={key === 'secondaryMultiplier' ? 1 : 100000} step={key === 'secondaryMultiplier' ? 0.25 : 1} onChange={e => edit({ ...catalogue, rules: { ...catalogue.rules, [key]: Number(e.target.value) } })} /></Field>)}</fieldset></Card>
      <Card title="Level pacing and milestones"><div className="grid gap-4 sm:grid-cols-2">{(['overall', 'topic'] as const).map(scope => <div key={scope}><h3 className="mb-2 font-medium capitalize">{scope} levels</h3><div className="max-h-64 overflow-y-auto rounded border border-slate-200"><table className="w-full text-left text-sm"><thead className="sticky top-0 bg-slate-50"><tr><th className="p-2">Level</th><th>Total XP</th><th>Reward</th></tr></thead><tbody>{catalogue[scope === 'overall' ? 'overallThresholds' : 'topicThresholds'].map((xp, i) => <tr key={i} className="border-t border-slate-100"><td className="p-2">{i + 1}</td><td>{xp.toLocaleString()}</td><td>{catalogue.milestones.filter(m => m.scope === scope && m.level === i + 1).flatMap(m => m.rewardIds).join(', ') || '—'}</td></tr>)}</tbody></table></div></div>)}</div></Card>
      <Card title={`Achievement catalogue · ${catalogue.achievements.length} awards`}><div className="space-y-2">{catalogue.achievements.map((item, index) => <details key={item.id} className="rounded-lg border border-slate-200 p-3"><summary className="min-h-11 cursor-pointer text-sm font-medium">{item.name.en} · {item.family} · {item.threshold.toLocaleString()}</summary><fieldset disabled={!canConfigure} className="mt-3 grid gap-3 sm:grid-cols-2">{(['en', 'uz'] as const).map(locale => <div key={locale} className="space-y-3"><Field label={`Name (${locale.toUpperCase()})`}><input className={inputClass} value={item.name[locale]} maxLength={500} onChange={e => edit({ ...catalogue, achievements: catalogue.achievements.map((a, i) => i === index ? { ...a, name: { ...a.name, [locale]: e.target.value } } : a) })} /></Field><Field label={`Requirement (${locale.toUpperCase()})`}><textarea className={inputClass} value={item.description[locale]} maxLength={500} onChange={e => edit({ ...catalogue, achievements: catalogue.achievements.map((a, i) => i === index ? { ...a, description: { ...a.description, [locale]: e.target.value } } : a) })} /></Field></div>)}</fieldset></details>)}</div></Card>
      <Card title="Reward catalogue"><div className="space-y-2">{catalogue.rewards.map((item, index) => <details key={item.id} className="rounded-lg border border-slate-200 p-3"><summary className="min-h-11 cursor-pointer text-sm font-medium">{item.name.en} · {item.kind} · {item.retired ? 'Retired' : 'Active'}</summary><p className="my-2 text-xs text-slate-500">{item.id} · Curated asset: {item.asset || 'Text title'}</p><SeasonDependencyImpact kind="reward" id={item.id} lazy/><fieldset disabled={!canConfigure} className="space-y-3"><div className="grid gap-3 sm:grid-cols-2">{(['en', 'uz'] as const).map(locale => <div key={locale} className="space-y-3">{(['name', 'description', 'requirement'] as const).map(field => <Field key={field} label={`${field} (${locale.toUpperCase()})`}><input className={inputClass} value={item[field][locale]} maxLength={500} onChange={e => edit({ ...catalogue, rewards: catalogue.rewards.map((r, i) => i === index ? { ...r, [field]: { ...r[field], [locale]: e.target.value } } : r) })} /></Field>)}</div>)}</div><label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={!!item.retired} onChange={e => edit({ ...catalogue, rewards: catalogue.rewards.map((r, i) => i === index ? { ...r, retired: e.target.checked } : r) })} />Retire from new grants; preserve existing ownership</label></fieldset></details>)}</div></Card>
    </>}
    <Card title="Rollout and publication"><p className="text-sm text-slate-600">Capture, application, player UI, notification and cohort controls change immediately when published. Only a new catalogue can have a future activation time.</p><fieldset disabled={!canConfigure || publish.isPending} className="space-y-4"><div className="grid gap-3 sm:grid-cols-2">{(['captureEnabled', 'applyEnabled', 'uiEnabled', 'notificationsEnabled'] as const).map(key => <label key={key} className="flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" checked={flags[key]} onChange={e => { setFlags({ ...flags, [key]: e.target.checked }); resetPreview(); }} />{controlLabel(key)}</label>)}</div><div className="grid gap-4 sm:grid-cols-2"><Field label="Cohort percent"><input type="number" min={0} max={100} step={1} className={inputClass} value={flags.cohortPercent} onChange={e => { setFlags({ ...flags, cohortPercent: Number(e.target.value) }); resetPreview(); }} /></Field>{mode === 'release' && <Field label="Catalogue activation time (local)" help="Leave empty for immediate activation. Rollout switches below always apply immediately on publication."><input type="datetime-local" className={inputClass} value={activateAt} onChange={e => { setActivateAt(e.target.value); resetPreview(); }} /></Field>}</div><Field label="Publication reason"><textarea className={inputClass} value={reason} maxLength={1000} onChange={e => { setReason(e.target.value); resetPreview(); }} /></Field>
      <ErrorBanner error={previewError || publish.error} /><div className="flex flex-wrap gap-3"><button className={secondaryClass} disabled={previewing || reason.trim().length < 5 || baseRevision !== data.control.revision} onClick={() => void runPreview()}>{previewing ? 'Validating…' : 'Validate and preview'}</button><button className={buttonClass} disabled={!preview || publish.isPending || baseRevision !== data.control.revision} onClick={() => void publishRelease()}>{publish.isPending ? 'Publishing…' : 'Publish previewed change'}</button></div></fieldset>
      {preview && <div role="status" className="space-y-3 rounded-lg border border-green-200 bg-green-50 p-4"><h3 className="font-semibold text-green-900">Validated at revision {preview.expectedRevision}</h3><p className="text-sm font-medium">Rollout controls to apply immediately</p><Details value={flags} /><p className="text-sm">Examples assume fresh questions and available daily budgets. Daily qualification adds the configured bonus once and remains subject to the overall ceiling.</p>{preview.examples?.map(e => <p key={e.label} className="text-sm">{e.label}: <strong>{e.overallXp} overall XP</strong>, {e.topicXp} topic XP</p>)}{preview.impact && <Details value={preview.impact} />}</div>}
    </Card>
  </div>;
}
function controlLabel(key: keyof Control) { return ({ captureEnabled: 'Capture completed matches', applyEnabled: 'Apply XP and unlocks', uiEnabled: 'Show progression to players', notificationsEnabled: 'Deliver in-app notifications' } as Partial<Record<keyof Control, string>>)[key] || key; }
