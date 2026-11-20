import { useState } from 'react';
import { Button, Input, Section } from '../../components/ui';
import { useRBAC } from '../../hooks/useRBAC';
import { useCommunityRead } from './api';
import { ActionForm } from './ActionForm';
import { communityError } from './errors';
import { policySchema, type CommunityPolicy, type CommunityTopic } from './contracts';
const limitLabels: Record<keyof CommunityPolicy['limits'], string> = {
  postLength: 'Post body character limit', titleLength: 'Post title character limit', commentLength: 'Comment character limit',
  trustAgeHours: 'Account age required for trust (hours)', trustMatches: 'Matches required for trust', postsPerTenMinutes: 'Posts per ten minutes', postsPerDay: 'Posts per day', untrustedPostsPerDay: 'Untrusted account posts per day', commentsPerMinute: 'Comments per minute', commentsPerDay: 'Comments per day', untrustedCommentsPerDay: 'Untrusted account comments per day', reactionsPerMinute: 'Reactions per minute', reportsPerDay: 'Reports per day',
};
const limitMax: Record<keyof CommunityPolicy['limits'], number> = { postLength: 4000, titleLength: 120, commentLength: 1000, trustAgeHours: 8760, trustMatches: 1000, postsPerTenMinutes: 10000, postsPerDay: 10000, untrustedPostsPerDay: 10000, commentsPerMinute: 10000, commentsPerDay: 10000, untrustedCommentsPerDay: 10000, reactionsPerMinute: 10000, reportsPerDay: 10 };
function TopicPolicy({ topic, reload, allowed }: { topic: CommunityTopic; reload: () => Promise<CommunityPolicy>; allowed: boolean }) {
  const [draft, setDraft] = useState(topic); const [saving, setSaving] = useState(false);
  return <details className="rounded-lg border border-slate-200 p-4"><summary className="cursor-pointer font-medium">{topic.name} <span className="text-xs font-normal text-slate-600">· {topic.communityEnabled ? 'Enabled' : 'Disabled'} · {topic.approvalRequired ? 'Approval required' : 'Trusted authors publish directly'}{!topic.active && ' · Inactive topic'}</span></summary>
    <div className="mt-4 space-y-4">
      {draft.revision !== topic.revision && <p className="text-sm text-amber-800">Newer topic settings are available. <Button variant="ghost" disabled={saving} onClick={() => setDraft(topic)}>Load latest topic settings</Button></p>}
      <label className="flex gap-2 text-sm"><input type="checkbox" disabled={!allowed || saving} checked={draft.communityEnabled} onChange={event => setDraft({ ...draft, communityEnabled: event.target.checked })} />Enable this topic’s community</label>
      <label className="flex gap-2 text-sm"><input type="checkbox" disabled={!allowed || saving} checked={draft.approvalRequired} onChange={event => setDraft({ ...draft, approvalRequired: event.target.checked })} />Require approval for all posts and comments</label>
      <ActionForm draft={{ operation: 'topic_policy', topicId: topic.id, enabled: draft.communityEnabled, approvalRequired: draft.approvalRequired, expectedRevision: draft.revision }} label="Save topic policy" allowed={allowed} onPendingChange={setSaving} onDone={result => setDraft(previous => ({ ...previous, revision: result.revision }))} reload={async () => { const result = await reload(); const latest = result.topics.find(value => value.id === topic.id); if (latest) setDraft(latest); return result; }} />
    </div>
  </details>;
}
function GlobalPolicy({ policy, reload, allowed }: { policy: CommunityPolicy; reload: () => Promise<CommunityPolicy>; allowed: boolean }) {
  const [draft, setDraft] = useState(policy); const [saving, setSaving] = useState(false);
  const valid = Object.entries(draft.limits).every(([key, value]) => Number.isSafeInteger(value) && value <= limitMax[key as keyof typeof limitMax] && value >= (key === 'trustAgeHours' || key === 'trustMatches' ? 0 : 1));
  return <Section title="Global community policy" subtitle="Read availability, posting controls, trust requirements and abuse limits are enforced by the server.">
    {draft.revision !== policy.revision && <p className="text-sm text-amber-800">A newer policy is available; your draft is preserved. <Button variant="ghost" disabled={saving} onClick={() => setDraft(policy)}>Load latest policy</Button></p>}
    <label className="flex gap-2 text-sm"><input type="checkbox" disabled={!allowed || saving} checked={draft.enabled} onChange={event => setDraft({ ...draft, enabled: event.target.checked })} />Enable community reading</label>
    <label className="flex gap-2 text-sm"><input type="checkbox" disabled={!allowed || saving} checked={draft.writeEnabled} onChange={event => setDraft({ ...draft, writeEnabled: event.target.checked })} />Enable community writing</label>
    {!draft.enabled && <p className="rounded-lg bg-slate-100 p-3 text-sm">Community is hidden from players when reading is disabled. Moderators retain access.</p>}
    {draft.enabled && !draft.writeEnabled && <p className="rounded-lg bg-amber-50 p-3 text-sm">Players can read published content, but posting and reactions are paused.</p>}
    <div className="grid gap-4 sm:grid-cols-2">{(Object.keys(limitLabels) as (keyof CommunityPolicy['limits'])[]).map(key => <label key={key} className="grid gap-2 text-sm">{limitLabels[key]} (max {limitMax[key].toLocaleString()})<Input type="number" step="1" max={limitMax[key]} min={key === 'trustAgeHours' || key === 'trustMatches' ? 0 : 1} disabled={!allowed || saving} value={Number.isNaN(draft.limits[key]) ? '' : draft.limits[key]} onChange={event => setDraft({ ...draft, limits: { ...draft.limits, [key]: event.target.value === '' ? NaN : Number(event.target.value) } })} /></label>)}</div>
    {!valid && <p data-feedback="notice" role="alert" className="text-sm text-red-700">Enter whole numbers within the supported limits; only trust thresholds may be zero.</p>}
    {valid && <ActionForm draft={{ operation: 'policy', enabled: draft.enabled, writeEnabled: draft.writeEnabled, limits: draft.limits, expectedRevision: draft.revision }} label="Save global policy" allowed={allowed} onPendingChange={setSaving} onDone={result => setDraft(previous => ({ ...previous, revision: result.revision }))} reload={async () => { const latest = await reload(); setDraft(latest); return latest; }} />}
  </Section>;
}
export function Policy() {
  const query = useCommunityRead({ view: 'policy' }, policySchema); const { can } = useRBAC();
  const reload = async () => { const result = await query.refetch(); if (result.error) throw result.error; if (!result.data) throw new Error('Policy unavailable'); return result.data; };
  return <div className="space-y-5">
    {query.error && <div data-feedback="warning" role="alert" className="rounded-lg bg-amber-50 p-4">{communityError(query.error)} <Button variant="ghost" onClick={() => void query.refetch()}>Retry policy</Button></div>}
    {!query.data ? <p role="status">{query.isPending ? 'Loading community policy…' : 'Policy unavailable.'}</p> : <>
      <GlobalPolicy policy={query.data} reload={reload} allowed={can('community.configure')} />
      <Section title="Topic policies" subtitle="Untrusted authors always require approval. These settings can also require review for trusted authors."><div className="space-y-3">{query.data.topics.map(topic => <TopicPolicy key={topic.id} topic={topic} reload={reload} allowed={can('community.configure')} />)}</div>{!query.data.topics.length && <p>No topics are available.</p>}</Section>
    </>}
  </div>;
}
