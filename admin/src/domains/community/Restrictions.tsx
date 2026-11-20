import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Button, Input, Section, Select } from '../../components/ui';
import { useRBAC } from '../../hooks/useRBAC';
import { useCommunityRead } from './api';
import { ActionForm } from './ActionForm';
import { communityError } from './errors';
import { restrictionsSchema, type CommunityRestriction } from './contracts';
function localExpiry(value: string | null) {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}
function RestrictionEditor({ record, reload, allowed }: { record: CommunityRestriction; reload: () => Promise<CommunityRestriction[]>; allowed: boolean }) {
  const [expiry, setExpiry] = useState(() => localExpiry(record.expiresAt));
  const [reviewedRevision, setReviewedRevision] = useState(record.revision);
  const [saving, setSaving] = useState(false);
  const changed = reviewedRevision !== record.revision; const [now, setNow] = useState(() => Date.now()); const [trust, setTrust] = useState(record.trustOverride === null ? 'automatic' : record.trustOverride ? 'trusted' : 'untrusted');
  const adoptRecord = (latest: CommunityRestriction) => { setReviewedRevision(latest.revision); setTrust(latest.trustOverride === null ? 'automatic' : latest.trustOverride ? 'trusted' : 'untrusted'); setExpiry(localExpiry(latest.expiresAt)); };
  const adopt = async () => { const records = await reload(); const latest = records.find(value => value.userId === record.userId); if (!latest) throw new Error('Account policy unavailable'); adoptRecord(latest); return records; };
  const expiryDate = expiry ? new Date(expiry) : null; const validExpiry = !expiryDate || (Number.isFinite(expiryDate.getTime()) && expiryDate.getTime() > now);
  return <Section title={record.author?.displayName || record.userId}>
    <Link to={'/users/' + encodeURIComponent(record.userId)} className="break-all text-sm text-primary-700 underline">Open account · {record.userId}</Link>
    <p className="text-sm"><strong>{record.restricted ? 'Posting restricted' : 'No active posting restriction'}</strong>{record.expiresAt && ` · Expires ${new Date(record.expiresAt).toLocaleString()}`}</p>
    {record.reason && <p className="whitespace-pre-wrap break-words text-sm">{record.reason}</p>}
    <p className="text-sm text-slate-600">Trust: {record.trustOverride === null ? 'Automatic age and match thresholds' : record.trustOverride ? 'Explicitly trusted' : 'Explicitly untrusted'} · Revision {record.revision}</p>
    {changed && <p data-feedback="warning" role="alert" className="text-sm text-amber-800">Account policy changed. Review the latest restriction and trust settings before acting. <Button variant="ghost" disabled={saving} onClick={() => adoptRecord(record)}>Load latest account policy</Button></p>}
    {allowed && <fieldset disabled={changed || saving}><div className="grid gap-6 lg:grid-cols-2">
      <div className="space-y-3"><h3 className="font-semibold">Posting restriction</h3>
        <label className="grid gap-2 text-sm">Expiry (local time; leave blank for indefinite)<Input type="datetime-local" value={expiry} onChange={event => { setExpiry(event.target.value); setNow(Date.now()); }} /></label>
        {!validExpiry && <p data-feedback="notice" role="alert" className="text-sm text-red-700">Choose an expiry in the future.</p>}
        {validExpiry && <ActionForm draft={{ operation: 'restriction', userId: record.userId, value: true, expiresAt: expiryDate?.toISOString() || null, expectedRevision: reviewedRevision }} label={record.restricted ? 'Update restriction' : 'Restrict posting'} allowed={allowed} reload={adopt} onPendingChange={setSaving} onDone={result => setReviewedRevision(result.revision)} />}
        {record.restricted && <ActionForm draft={{ operation: 'restriction', userId: record.userId, value: false, expiresAt: null, expectedRevision: reviewedRevision }} label="Lift restriction" allowed={allowed} reload={adopt} onPendingChange={setSaving} onDone={result => setReviewedRevision(result.revision)} />}
      </div>
      <div className="space-y-3"><h3 className="font-semibold">Trust override</h3><label className="grid gap-2 text-sm">Trust policy<Select value={trust} onChange={event => setTrust(event.target.value)}><option value="automatic">Automatic thresholds</option><option value="trusted">Explicitly trusted</option><option value="untrusted">Explicitly untrusted</option></Select></label>
        <p className="text-sm text-slate-600">Trust controls approval and rate limits. It does not lift posting restrictions or bypass topic approval.</p>
        <ActionForm draft={{ operation: 'trust', userId: record.userId, trustOverride: trust === 'automatic' ? null : trust === 'trusted', expectedRevision: reviewedRevision }} label="Save trust override" allowed={allowed} reload={adopt} onPendingChange={setSaving} onDone={result => setReviewedRevision(result.revision)} />
      </div>
    </div></fieldset>}
  </Section>;
}
function RestrictionResults({ userId }: { userId: string }) {
  const [cursors, setCursors] = useState<string[]>([]); const { can } = useRBAC(); const cursor = cursors.at(-1);
  const query = useCommunityRead({ view: 'restrictions', limit: 20, ...(userId ? { userId } : {}), ...(cursor ? { cursor } : {}) }, restrictionsSchema, can('community.restrict'));
  const reload = async () => { const result = await query.refetch(); if (result.error) throw result.error; if (!result.data) throw new Error('Account policies unavailable'); return result.data.items; };
  if (!can('community.restrict')) return <p>Your session does not permit account restriction management.</p>;
  return <div className="space-y-5">
    {query.error && <div data-feedback="warning" role="alert" className="rounded-lg bg-amber-50 p-4">{communityError(query.error)} <Button variant="ghost" onClick={() => void query.refetch()}>Retry accounts</Button></div>}
    {query.isPending && <p role="status">Loading account policies…</p>}
    {!query.error && query.data?.items.length === 0 && <p className="py-8 text-center text-slate-600">No account policies found. Look up an account ID to add one.</p>}
    {query.data?.items.map(record => <RestrictionEditor key={record.userId} record={record} reload={reload} allowed={can('community.restrict')} />)}
    <div className="flex gap-3"><Button variant="secondary" disabled={!cursors.length || query.isFetching} onClick={() => setCursors(previous => previous.slice(0, -1))}>Previous accounts</Button><Button variant="secondary" disabled={!query.data?.nextCursor || query.isFetching} onClick={() => { if (query.data?.nextCursor) setCursors(previous => [...previous, query.data.nextCursor!]); }}>Next accounts</Button></div>
  </div>;
}
export function Restrictions() {
  const [input, setInput] = useState(''); const [userId, setUserId] = useState('');
  return <div className="space-y-5"><form className="flex flex-wrap items-end gap-3" onSubmit={event => { event.preventDefault(); setUserId(input.trim()); }}>
    <label className="grid flex-1 gap-2 text-sm">Account ID<Input placeholder="UUID of the account to manage" pattern="[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}" value={input} onChange={event => setInput(event.target.value)} /></label><Button type="submit">Look up account</Button><Button type="button" variant="secondary" onClick={() => { setInput(''); setUserId(''); }}>All account policies</Button>
  </form><RestrictionResults key={userId} userId={userId} /></div>;
}
