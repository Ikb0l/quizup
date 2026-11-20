import { getErrorMessage } from '../../lib/errors';
import type { ReactNode } from 'react';
import type { Receipt } from './contracts';

export const inputClass = 'min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500/30 disabled:bg-slate-100';
export const buttonClass = 'min-h-11 rounded-lg bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50 disabled:cursor-not-allowed';
export const secondaryClass = 'min-h-11 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium hover:bg-slate-50 disabled:opacity-50';
export function Card({ title, children }: { title: string; children: ReactNode }) {
  return <section className="operations-section space-y-4"><h2 className="text-lg font-semibold text-slate-900">{title}</h2>{children}</section>;
}
export function ErrorBanner({ error }: { error: unknown }) {
  return error ? <p data-feedback="notice" role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{getErrorMessage(error, 'Couldn’t confirm progression data. Refresh the record.')}</p> : null;
}
export function Field({ label, children, help }: { label: string; children: ReactNode; help?: string }) {
  return <label className="block space-y-1 text-sm font-medium text-slate-700"><span>{label}</span>{children}{help && <span className="block text-xs font-normal text-slate-500">{help}</span>}</label>;
}
export function Stat({ label, value }: { label: string; value: string | number }) {
  return <div className="operations-metric"><p className="text-sm text-slate-600">{label}</p><p className="mt-1 break-words text-xl font-semibold text-slate-900">{typeof value === 'number' ? value.toLocaleString() : value}</p></div>;
}
export function Time({ value }: { value?: string | number | null }) {
  return <>{value === null || value === undefined ? '—' : new Date(value).toLocaleString()}</>;
}
export function Details({ value }: { value: unknown }) {
  if (Array.isArray(value)) return value.length ? <ul className="space-y-1">{value.map((v, i) => <li key={i} className="border-b border-slate-100 py-2"><Details value={v} /></li>)}</ul> : <span>None</span>;
  if (value && typeof value === 'object') return <dl className="space-y-2 text-sm">{Object.entries(value).map(([k, v]) => <div key={k} className="grid gap-1 sm:grid-cols-[12rem_1fr]"><dt className="font-medium text-slate-600">{k.replace(/([A-Z])/g, ' $1').replaceAll('_', ' ')}</dt><dd className="min-w-0 break-words"><Details value={v} /></dd></div>)}</dl>;
  return <span>{value === null || value === undefined ? '—' : typeof value === 'boolean' ? value ? 'Yes' : 'No' : String(value)}</span>;
}
export function ReceiptView({ receipt, onCorrect }: { receipt: Receipt; onCorrect?: () => void }) {
  return <details className="rounded-lg border border-slate-200 p-3">
    <summary className="flex min-h-11 cursor-pointer flex-wrap items-center justify-between gap-2 text-sm">
      <span><Time value={receipt.completedAt} /> · {receipt.status.replaceAll('_', ' ')}</span>
      <strong>{receipt.overall ? `${receipt.overall.delta >= 0 ? '+' : ''}${receipt.overall.delta.toLocaleString()} XP` : 'Awaiting a confirmed award'}</strong>
    </summary>
    <div className="space-y-3 border-t border-slate-100 pt-3 text-sm">
      <p className="break-all text-xs text-slate-500">Source: {receipt.sourceId || 'Not captured'} · Match: {receipt.matchId || '—'}</p>
      <p>Rules: {receipt.rulesVersion || '—'} · Catalogue: {receipt.catalogueVersion || '—'}</p>
      {receipt.reason && <p>{receipt.reason.replaceAll('_', ' ')}</p>}
      {receipt.overall && <p>{receipt.overall.xpBefore.toLocaleString()} → {receipt.overall.xpAfter.toLocaleString()} XP · Level {receipt.overall.levelBefore} → {receipt.overall.levelAfter}</p>}
      {!!receipt.components?.length && <div className="overflow-x-auto"><table className="w-full text-left"><thead><tr><th>Component</th><th>Requested</th><th>Granted</th></tr></thead><tbody>{receipt.components.map((c, i) => <tr key={`${c.key}-${i}`}><td className="py-1">{c.key.replaceAll('_', ' ')}</td><td>{c.requested}</td><td>{c.granted}</td></tr>)}</tbody></table></div>}
      {receipt.topics?.map(t => <p key={t.topicId}>{t.name}: {t.delta >= 0 ? '+' : ''}{t.delta} topic XP</p>)}
      {!!receipt.unlocks?.length && <p>Unlocked: {receipt.unlocks.map(u => `${u.kind}: ${u.id}`).join(', ')}</p>}
      {receipt.limitations?.map(l => <p key={l} className="text-amber-800">{l.replaceAll('_', ' ')}</p>)}
      {receipt.correctionSourceId && <p className="break-all">Corrected by source {receipt.correctionSourceId}</p>}
      {onCorrect && !receipt.correctionSourceId && <button className={secondaryClass} onClick={onCorrect}>Preview invalidation</button>}
    </div>
  </details>;
}
