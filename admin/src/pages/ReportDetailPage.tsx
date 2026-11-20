import '../domains/operations/operations.css';
import { QuestionImagePreview } from '../domains/questions/QuestionImageEditor';
import { CommunityPhotos } from '../domains/community/Photos';
import { useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useReportQuery, useReviewReportMutation } from '../domains/reports/api';
import { reportKindLabels, outcomeLabels, statusLabels, type ReportDetail, type ReportStatus } from '../domains/reports/contracts';
import { Button, PageHeader, Section, Select, Textarea } from '../components/ui';
import { getErrorMessage } from '../lib/errors';
import { hasCapability } from '../lib/permissions';
import { useAdminAuthStore } from '../stores/authStore';
import { ReportedMessageContent } from '../components/ReportedMessageContent';

export function ReportReviewForm({ report }: { report: ReportDetail }) {
  const mutation = useReviewReportMutation();
  const admin = useAdminAuthStore(state => state.admin);
  const [draft, setDraft] = useState(() => ({ id: report.id, version: report.version, status: report.status, outcome: report.outcome, internalNote: report.internalNote }));
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const saving = useRef(false);
  const closed = draft.status === 'resolved' || draft.status === 'dismissed';
  const outcomeOptions = draft.status === 'resolved' ? ['corrected', 'action_taken'] : ['no_violation', 'insufficient_evidence', 'duplicate'];
  const adopt = (latest: ReportDetail) => setDraft({ id: latest.id, version: latest.version, status: latest.status, outcome: latest.outcome, internalNote: latest.internalNote });
  if (!hasCapability(admin?.capabilities, 'reports.review')) return <p className="whitespace-pre-wrap text-sm">{report.internalNote || 'No internal note.'}</p>;
  return <form className="space-y-5" onSubmit={async event => {
    event.preventDefault();
    if (saving.current || (closed && !draft.outcome)) return;
    saving.current = true; setError(null); setSaved(false);
    try { const updated = await mutation.mutateAsync(draft); adopt(updated); setSaved(true); }
    catch (failure) { setError(getErrorMessage(failure)); }
    finally { saving.current = false; }
  }}>
    {report.version > draft.version && <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
      A newer review is available. Your unsaved draft is still here.
      <Button type="button" variant="ghost" disabled={mutation.isPending} onClick={() => { adopt(report); setError(null); setSaved(false); }}>Load latest review</Button>
    </div>}
    <label className="grid gap-2 text-sm">Review status<Select value={draft.status} disabled={mutation.isPending} onChange={event => { setDraft({ ...draft, status: event.target.value as ReportStatus, outcome: '' }); setSaved(false); }}>
      {(Object.keys(statusLabels) as ReportStatus[]).map(status => <option key={status} value={status}>{statusLabels[status]}</option>)}
    </Select></label>
    {closed && <label className="grid gap-2 text-sm">Outcome visible to the reporter<Select required value={draft.outcome} disabled={mutation.isPending} onChange={event => { setDraft({ ...draft, outcome: event.target.value }); setSaved(false); }}>
      <option value="">Choose outcome</option>{outcomeOptions.map(outcome => <option key={outcome} value={outcome}>{outcomeLabels[outcome]}</option>)}
    </Select></label>}
    <label className="grid gap-2 text-sm">Internal note<Textarea rows={5} maxLength={2000} disabled={mutation.isPending} value={draft.internalNote} onChange={event => { setDraft({ ...draft, internalNote: event.target.value }); setSaved(false); }} /></label>
    <p className="text-xs leading-relaxed text-slate-600">The reporter sees the status and outcome. Use the question, community moderation or account tools to make any correction or sanction before recording it here.</p>
    {error && <p data-feedback="notice" role="alert" className="break-words text-sm text-red-700">{error}</p>}
    {saved && <p role="status" className="text-sm text-emerald-700">Review saved.</p>}
    <Button type="submit" loading={mutation.isPending} disabled={closed && !draft.outcome}>Save review</Button>
  </form>;
}

export default function ReportDetailPage() {
  const { id = '' } = useParams();
  const query = useReportQuery(id);
  const report = query.data;
  const question = report?.context.question;
  const match = report?.context.match;
  return <div className="page-shell operations-page">
    <PageHeader title={'Report #' + id.slice(0, 8)} actions={<Link className="btn btn-secondary" to="/reports">Back to reports</Link>} />
    {query.error && <div data-feedback="warning" role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">{getErrorMessage(query.error)}</div>}
    <div><Button variant="secondary" disabled={query.isFetching} onClick={() => void query.refetch()}>Refresh report</Button></div>
    {!report ? <p role="status">{query.isPending ? 'Loading report…' : 'Report unavailable.'}</p> : <div className="grid min-w-0 gap-6 xl:grid-cols-[minmax(0,1.4fr)_minmax(320px,1fr)]">
      <div className="min-w-0 space-y-6">
        <Section title={reportKindLabels[report.kind] + ' report'}>
          <div className="flex flex-wrap justify-between gap-2 text-sm text-slate-600"><strong>{statusLabels[report.status]}</strong><span>{new Date(report.createdAt).toLocaleString()}</span></div>
          {report.kind === 'player' && <h2 className="break-words text-lg font-semibold">{report.subject}</h2>}
          <p className="text-sm">{report.reasonLabels.en} / {report.reasonLabels.uz}</p>
          {report.note ? <blockquote className="whitespace-pre-wrap break-words border-l-2 border-slate-300 pl-4 text-sm leading-relaxed">{report.note}</blockquote> : <p className="text-sm text-slate-600">No note provided.</p>}
          <p className="break-words text-sm">Reported by {report.reporterId ? <Link className="text-primary-700 underline" to={'/users/' + report.reporterId}>{report.context.reporter.displayName}</Link> : report.context.reporter.displayName}</p>
          {report.context.target && <p className="break-words text-sm">Player: {report.targetUserId ? <Link className="text-primary-700 underline" to={'/users/' + report.targetUserId}>{report.context.target.displayName} — open account</Link> : <span>{report.context.target.displayName} · Account removed</span>}</p>}
        </Section>
        {report.context.community && <Section title="Original community evidence" subtitle="Immutable content captured when this report was submitted. Later edits do not change this evidence.">
          <p className="text-sm text-slate-600">{report.context.community.topicName} · Revision {report.context.community.revision}</p>
          <p className="text-sm">Author: {report.context.community.authorId ? <Link className="text-primary-700 underline" to={'/users/' + encodeURIComponent(report.context.community.authorId)}>{report.context.community.authorName}</Link> : report.context.community.authorName || 'Deleted account'}</p>
          <h3 className="whitespace-pre-wrap break-words font-semibold">{report.context.community.title}</h3>
          <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{report.context.community.body}</p><CommunityPhotos images={report.context.community.images || []} />
          <Link className="btn btn-secondary" to={'/community/' + (report.context.community.commentId ? 'comment/' + encodeURIComponent(report.context.community.commentId) : 'post/' + encodeURIComponent(report.context.community.postId))}>Open community moderation</Link>
          {report.context.community.commentId && <Link className="text-sm text-primary-700 underline" to={'/community/post/' + encodeURIComponent(report.context.community.postId)}>Open parent post</Link>}
        </Section>}
        {report.context.message && <Section title="Reported message" subtitle="Original messages saved when this report was submitted. Access to this context is audited.">
          <ol className="space-y-4">{(report.context.messages || [report.context.message]).map(message => <li key={message.id}
            className={'min-w-0 rounded-lg border p-4 ' + (message.id === report.context.message?.id ? 'border-rose-300 bg-rose-50' : 'border-slate-200')}>
            <div className="flex flex-wrap justify-between gap-2 text-xs text-slate-600"><strong>{message.sender.displayName}</strong><time>{new Date(message.createdAt).toLocaleString()}</time></div>
            {message.id === report.context.message?.id && <p className="mt-2 text-xs font-semibold text-rose-700">Reported message</p>}
            <ReportedMessageContent message={message} />
          </li>)}</ol>
        </Section>}
        {question && <Section title={'Original question ' + question.questionNumber} subtitle="Saved from this match. The current question may have changed or been removed.">
          {question.passage && <details className="rounded-lg bg-slate-50 p-4 text-sm"><summary className="cursor-pointer">Reading passage</summary><p className="mt-4 whitespace-pre-wrap break-words leading-relaxed">{question.passage}</p></details>}
          <h3 className="whitespace-pre-wrap break-words font-semibold leading-relaxed">{question.questionText}</h3>
          {question.image && <QuestionImagePreview image={question.image} />}
          <ol className="space-y-3">{question.options.map((option, index) => <li key={index} className={'break-words rounded-lg border p-3 text-sm ' + (index === question.correctIndex ? 'border-emerald-400 bg-emerald-50 text-emerald-900' : 'border-slate-200')}>
            <span>{index + 1}. {option}</span>
            {(index === question.correctIndex || index === question.myAnswerIndex) && <strong className="mt-2 block text-xs">{[index === question.correctIndex && 'Correct answer', index === question.myAnswerIndex && 'Reporter’s answer'].filter(Boolean).join(' · ')}</strong>}
          </li>)}</ol>
          {(question.myAnswerIndex == null || question.myAnswerIndex < 0) && <p className="text-sm text-slate-600">The reporter did not answer.</p>}
          {question.explanation ? <div className="space-y-2 text-sm"><h4 className="font-semibold">Original explanation</h4><p className="whitespace-pre-wrap break-words leading-relaxed">{question.explanation}</p></div> : <p className="text-sm text-slate-600">No explanation was provided.</p>}
          {/^[0-9a-f-]{36}$/i.test(question.questionId) && <Link className="btn btn-secondary" to={'/questions/' + question.questionId} target="_blank" rel="noreferrer">Open current question ↗</Link>}
        </Section>}
        {match && <Section title="Match context">
          <p className="break-words text-sm">{match.category} · {new Date(match.timestamp).toLocaleString()}</p>
          <p className="break-words text-sm">Opponent: {match.opponentName || 'Solo practice'}{match.playerScore != null && ` · ${match.playerScore} : ${match.opponentScore || 0}`}</p>
          <p className="break-all text-xs text-slate-600">{match.matchId}</p>
          {match.mode !== 'practice' && <Link className="text-sm text-primary-700 underline" to={'/matches/' + encodeURIComponent(match.matchId)} target="_blank" rel="noreferrer">Open match record ↗</Link>}
        </Section>}
      </div>
      <aside className="operations-review-panel"><Section className="h-fit min-w-0" title="Review"><ReportReviewForm key={report.id} report={report} /></Section></aside>
    </div>}
  </div>;
}
