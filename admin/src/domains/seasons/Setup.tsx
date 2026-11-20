import { frameArtworkSource } from '../../../../client/src/components/progression/frameArtworkAssets';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { createSeasonFinalConfig, createSeasonSetupRules, seasonThemePack, type SeasonRewardMode } from '../../../../server/src/shared/season-automation';
import { SEASON_COSMETIC_THEMES, seasonCosmeticByAsset } from '../../../../server/src/shared/season-cosmetics';
import { createDefaultOnlineChampionshipSettings } from '../../../../server/src/shared/championship';
import { useRBAC } from '../../hooks/useRBAC';
import { useAdminAuthStore } from '../../stores/authStore';
import { getErrorMessage, OperatorFeedback } from '../../lib/errors';
import { seasonRulesSchema, validateDraft, type SeasonAdminDetail, type SeasonRules } from './contracts';
import { championshipConfigSchema, type ChampionshipConfig } from './championshipContracts';
import { Button, Empty, ErrorNotice, Field, Input, Section, Select } from './components';
import { monthlySeasonDates, seasonDateLabel, toZonedDateInput, fromZonedDateInput } from './dates';
import { ChampionshipCapacity, OnlineFinalSettings, OnlineFinalSummary } from './OnlineFinal';
import { eventConfigIssues } from './championshipPresentation';
import { reviewSeasonSetup, scheduleSeasonSetup, useSeasonSetupOptions, useWorkflowMutation, type ReviewSeasonSetup, type SeasonWorkflow } from './workflowApi';
import { SeasonServiceReadiness } from './WorkflowStatus';
import { useSeasonClock } from './useSeasonClock';
import { LocalDateField } from './LocalDateField';
import { setupGuidance } from './setupGuidance';
import { SeasonCosmeticImage } from '../../../../client/src/components/seasons/SeasonCosmeticImage';

type SetupDraft = { rules: SeasonRules; finalConfig: ChampionshipConfig | null; rewardMode: SeasonRewardMode; themeId: string | null; recurring: boolean };
type SetupEditor = { draft: SetupDraft; baseRevision: number | null; baseFinalRevision: number | null };
function readLocalDraft(key: string, fallback: SetupEditor): SetupEditor {
  try {
    const raw = JSON.parse(sessionStorage.getItem(key) || 'null');
    const versioned = raw?.version === 1 || raw?.version === 2;
    const draft = versioned ? raw.draft : raw;
    if (!draft || !['automatic','theme','custom'].includes(draft.rewardMode) || typeof draft.recurring !== 'boolean') return fallback;
    // Older caches have no revision provenance. Preserve their fields, but require
    // loading the saved setup before they can update an existing season.
    const baseRevision = versioned && Number.isSafeInteger(raw.baseRevision) && raw.baseRevision >= 0 ? raw.baseRevision : fallback.baseRevision === 0 ? 0 : null;
    const baseFinalRevision = versioned && Number.isSafeInteger(raw.baseFinalRevision) && raw.baseFinalRevision >= 0 ? raw.baseFinalRevision : fallback.baseRevision === 0 ? 0 : null;
    let finalConfig = draft.finalConfig === null ? null : championshipConfigSchema.parse(draft.finalConfig);
    // Repair the old wizard's hidden four-hour default, retaining user fields,
    // revision provenance, and previously saved or custom final schedules.
    if (raw.version !== 2 && baseFinalRevision === 0 && finalConfig?.delivery === 'online' && finalConfig.online?.operationsPolicy) {
      const policy = finalConfig.online.operationsPolicy;
      if (policy.mode === 'live' && policy.windowMinutes === 120 && finalConfig.eventEndsAtMs === finalConfig.eventStartsAtMs + 4 * 3600000) finalConfig = {...finalConfig,eventEndsAtMs:null};
      finalConfig = {...finalConfig,online:{...finalConfig.online!,operationsPolicy:{...policy,timezone:finalConfig.timezone}}};
    }
    return { baseRevision, baseFinalRevision, draft: { rules: seasonRulesSchema.parse(draft.rules), finalConfig, rewardMode: draft.rewardMode, themeId: typeof draft.themeId === 'string' ? draft.themeId : null, recurring: draft.recurring } };
  } catch { return fallback; }
}
function fields(workflow: SeasonWorkflow): SetupDraft {
  return { rules: workflow.detail.rules, finalConfig: workflow.finalConfig, rewardMode: workflow.rewardMode, themeId: workflow.themeId, recurring: workflow.recurring };
}

export function SeasonSetup({ workflow, duplicate, duplicateWorkflow, onSaved, onAdvanced }: { workflow?: SeasonWorkflow; duplicate?: SeasonAdminDetail; duplicateWorkflow?: SeasonWorkflow; onSaved: (detail: SeasonAdminDetail) => void; onAdvanced: () => void }) {
  const { can } = useRBAC();
  const options = useSeasonSetupOptions();
  const clockOffset = options.data && options.dataUpdatedAt ? options.data.serverNowMs - options.dataUpdatedAt : 0;
  const now = useSeasonClock(clockOffset);
  const currentTime = () => Date.now() + clockOffset;
  const actor = useAdminAuthStore(s => s.admin?.userId || 'unauthenticated');
  const storageKey = `season-setup:${actor}:${workflow?.detail.season.id || (duplicate ? 'duplicate-'+duplicate.season.id : 'new')}`;
  const fallback: SetupDraft = workflow ? fields(workflow) : { rules: createSeasonSetupRules(), finalConfig: null, rewardMode: 'automatic', themeId: null, recurring: false };
  if (duplicate) {
    const start = fallback.rules.startsAtMs;
    fallback.rules = { ...duplicate.rules, startsAtMs: start, endsAtMs: start + duplicate.rules.endsAtMs - duplicate.rules.startsAtMs, predecessorId: null,
      name: { en: `${duplicate.rules.name.en} copy`.slice(0,100), uz: `${duplicate.rules.name.uz} nusxasi`.slice(0,100) } };
    fallback.rewardMode = duplicateWorkflow?.rewardMode || 'custom';
    fallback.themeId = fallback.rewardMode === 'theme' ? duplicateWorkflow?.themeId || null : null;
    if (duplicateWorkflow?.finalConfig) {
      const source = duplicateWorkflow.finalConfig, delta = fallback.rules.endsAtMs - duplicate.rules.endsAtMs;
      fallback.finalConfig = {...source,eventStartsAtMs:source.eventStartsAtMs+delta,eventEndsAtMs:source.eventEndsAtMs === null ? null : source.eventEndsAtMs+delta,rsvpDeadlineMs:source.rsvpDeadlineMs+delta};
    }
  }
  const [editor,setEditor] = useState(() => readLocalDraft(storageKey,{draft:fallback,baseRevision:workflow?.detail.season.revision || 0,baseFinalRevision:workflow?.finalRevision || 0}));
  const { draft } = editor;
  const [saved,setSaved] = useState<SeasonWorkflow | undefined>(workflow);
  const [reviewOpen,setReviewOpen] = useState(!!workflow?.review);
  const [error,setError] = useState<unknown>(null);
  const setupRoot = useRef<HTMLDivElement>(null);
  const [repairField,setRepairField] = useState<string | null>(null);
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const actionFeedback = useRef<HTMLDivElement>(null);
  const finalBankField = useRef<HTMLSelectElement>(null);
  const topicField = useRef<HTMLSelectElement>(null);
  const startFields = useRef<HTMLDivElement>(null);
  const focusStartOnEdit = useRef(false);
  const review = useWorkflowMutation(reviewSeasonSetup);
  const schedule = useWorkflowMutation(scheduleSeasonSetup);
  const rules = draft.rules, final = draft.finalConfig;
  const dirty = !saved || JSON.stringify(draft) !== JSON.stringify(fields(saved));
  const revision = editor.baseRevision ?? 0;
  const finalRevision = editor.baseFinalRevision ?? 0;
  const latest = !saved || workflow && (workflow.detail.season.revision > saved.detail.season.revision || workflow.finalRevision > saved.finalRevision) ? workflow : saved;
  const stale = !!latest && editor.baseRevision !== latest.detail.season.revision;
  const finalStale = !!latest && editor.baseFinalRevision !== latest.finalRevision;
  const issues = validateDraft(rules);
  const startPassed = Number.isFinite(rules.startsAtMs) && rules.startsAtMs <= now;
  const unavailableTopics = options.data ? rules.topics.filter(topic => !options.data.topics.some(current => current.id === topic.id && current.revision === topic.revision && current.scope === rules.scope)) : [];
  if (unavailableTopics.length) issues.push({code:'topic_unready',path:'topics',severity:'blocking',message:`${unavailableTopics.map(t => t.label.en).join(', ')} is no longer a ready public ranked topic. Choose a season topic again to use its current settings.`});
  const startIssue = { code:'past_start',path:'startsAtMs',severity:'blocking' as const,message:`The season start (${seasonDateLabel(rules.startsAtMs,rules.timezone)} · ${rules.timezone}) has passed. Choose a future start, then review again.` };
  if (startPassed) issues.push(startIssue);
  if (final) issues.push(...eventConfigIssues(final,{rules},false).map(message => ({path:'final',severity:'blocking' as const,code:'invalid_final',message})));
  if (final?.delivery === 'online' && final.online) {
    const bank = options.data?.banks.find(bank => bank.key === final.online?.topicKey);
    const required = final.online.questionCount + 15;
    const selectedCount = final.online.questionPoolIds?.length;
    const available = bank ? Math.min(bank.questionCount,selectedCount ?? bank.questionCount) : undefined;
    const problem = !final.online.topicKey ? 'Choose a private question bank for the final, or choose No final.'
      : options.data && !bank ? `Final question bank "${final.online.topicKey}" is unavailable. Choose an active private topic with no child topics.`
      : available !== undefined && available < required ? `Final ${selectedCount !== undefined ? 'selection' : 'bank'} has ${available} eligible questions; this final needs at least ${required} (${final.online.questionCount} per game plus 15 for overtime). Add at least ${required-available} eligible questions or choose another bank.` : null;
    if (problem) issues.push({code:'CHAMPIONSHIP_CONTENT_UNAVAILABLE',path:'finalConfig.online.topicKey',severity:'blocking',message:problem});
  }
  if (final && final.delivery !== 'online' && (!final.venue.en.trim() || !final.venue.uz.trim())) issues.push({code:'invalid_final',path:'finalConfig.venue',severity:'blocking',message:'Venue is required for an in-person final. Enter the event location.'});
  if (draft.recurring && final && (final.delivery !== 'online' || final.prizes.length)) issues.push({code:'recurrence_manual_event',path:'recurring',severity:'blocking',message:''});
  const reviewIssues = [...(saved?.review?.validation.issues || []).filter(issue => issue.code !== 'past_start'),...issues].filter((issue,index,all) => {
    const field = setupGuidance(issue).field;
    return all.findIndex(other => ['Topic','Final question bank'].includes(field || '') ? setupGuidance(other).field === field : other.message === issue.message) === index;
  });
  const reviewBlocked = reviewIssues.some(issue => issue.severity === 'blocking');
  const blockingIssues = issues.filter(issue => issue.severity === 'blocking');
  const busy = review.isPending || schedule.isPending;
  const permitted = can('seasons.edit_drafts');
  const validReview = saved?.review && !dirty && !stale && !finalStale && saved.review.revision === revision && saved.review.finalRevision === saved.finalRevision && saved.review.expiresAtMs > now;
  const selectedTheme = SEASON_COSMETIC_THEMES.find(t => t.id === draft.themeId);
  const shownRewards = draft.rewardMode === 'theme' && draft.themeId ? seasonThemePack(rules,draft.themeId) : rules;
  const errorMessage = error ? getErrorMessage(error) : '';
  const errorRepair = /final ends|round window|playing hours|schedule setting/i.test(errorMessage)
    ? setupGuidance({code:'invalid_final',path:'final',severity:'blocking',message:errorMessage}) : null;
  useEffect(() => { if (reviewOpen) reviewHeading.current?.focus(); },[reviewOpen]);
  useEffect(() => { if (error) actionFeedback.current?.focus(); },[error]);
  useEffect(() => {
    if (!reviewOpen && focusStartOnEdit.current) { startFields.current?.querySelector('input')?.focus(); focusStartOnEdit.current = false; }
  },[reviewOpen,rules.startsAtMs]);
  useEffect(() => {
    if (reviewOpen || !repairField || !setupRoot.current) return;
    const root = setupRoot.current;
    const label = Array.from(root.querySelectorAll('label')).find(node => node.textContent?.trim() === repairField || node.querySelector('strong')?.textContent === repairField);
    const summary = Array.from(root.querySelectorAll('summary')).find(node => node.textContent === repairField);
    const target = repairField === 'service' ? root.querySelector<HTMLElement>('.season-service-readiness')
      : label?.control as HTMLElement | null || summary;
    if (target) {
      for (let parent = target.parentElement; parent && parent !== root; parent = parent.parentElement) if (parent instanceof HTMLDetailsElement) parent.open = true;
      if (summary?.parentElement instanceof HTMLDetailsElement) summary.parentElement.open = true;
      target.focus(); target.scrollIntoView?.({block:'center',behavior:'smooth'});
    }
    setRepairField(null);
  },[repairField,reviewOpen]);
  function repair(field: string) { setRepairField(field); setReviewOpen(false); }
  function checks(list: typeof issues, label: string) {
    return <ul className="season-issue-list" aria-label={label}>{list.map((issue,index) => {
      const guidance = setupGuidance(issue);
      return <li key={`${issue.code}-${index}`} className={issue.severity}>{guidance.message}
        {issue.code === 'monthly_dates' ? <Button variant="ghost" disabled={!permitted || busy} onClick={() => changeSchedule({startsAtMs:rules.startsAtMs})}>Apply monthly dates →</Button>
          : issue.code === 'past_start' && reviewOpen ? <Button variant="ghost" disabled={!permitted || busy || stale || finalStale} onClick={moveStartForward}>Set start in 30 minutes →</Button>
          : guidance.field ? <Button variant="ghost" disabled={guidance.field !== 'service' && (!permitted || busy)} onClick={() => repair(guidance.field!)}>{guidance.action || `Edit ${guidance.field}`} →</Button>
          : issue.code === 'invalid_rule' && saved ? <Button variant="ghost" onClick={onAdvanced}>Advanced rules →</Button> : null}
        {guidance.field === 'Final question bank' && final?.online?.topicKey && <Link className="season-link" to={`/questions?category=${encodeURIComponent(final.online.topicKey)}`}>Manage bank questions →</Link>}
      </li>;
    })}</ul>;
  }
  function setDraft(next: SetupDraft) {
    const nextEditor = {...editor,draft:next};
    setEditor(nextEditor); setError(null); setReviewOpen(false);
    try { sessionStorage.setItem(storageKey,JSON.stringify({version:2,...nextEditor})); } catch { /* Server save remains available. */ }
  }
  function patchRules(next: Partial<SeasonRules>) { setDraft({...draft,rules:{...rules,...next}}); }
  function changeSchedule(next: Partial<SeasonRules>) {
    let updated = { ...rules,...next };
    if (draft.recurring) updated = { ...updated,...monthlySeasonDates(updated.startsAtMs,updated.timezone) };
    const delta = updated.endsAtMs - rules.endsAtMs;
    setDraft({ ...draft,rules:updated,finalConfig:final && Number.isFinite(delta) ? { ...final,timezone:updated.timezone,eventStartsAtMs:final.eventStartsAtMs+delta,
      eventEndsAtMs:final.eventEndsAtMs === null ? null : final.eventEndsAtMs+delta,rsvpDeadlineMs:final.rsvpDeadlineMs+delta,
      ...(final.online?.operationsPolicy ? {online:{...final.online,operationsPolicy:{...final.online.operationsPolicy,timezone:updated.timezone}}} : {}) } : final });
  }
  function moveStartForward() {
    focusStartOnEdit.current = true;
    changeSchedule({startsAtMs:Math.ceil((currentTime()+30*60000)/60000)*60000});
  }
  function chooseTopic(id: string) {
    const topic = options.data?.topics.find(t => t.id === id); if (!topic) return;
    const nextRules = { ...rules,scope:topic.scope,topicId:topic.scope === 'topic' ? topic.id : null,topics:[{id:topic.id,key:topic.key,label:topic.label,revision:topic.revision}] };
    if (!saved && !duplicate && !rules.topics.length) nextRules.name = {en:`${topic.label.en} challenge`.slice(0,100),uz:`${topic.label.uz} bellashuvi`.slice(0,100)};
    const remembered = options.data?.bankPreferences.find(p => p.topicId === id)?.bankKey;
    setDraft({ ...draft,rules:nextRules,finalConfig:final?.online && remembered ? { ...final,online:{...final.online,topicKey:remembered,...(remembered !== final.online.topicKey ? {questionPoolIds:undefined} : {})} } : final });
  }
  function chooseFinal(delivery: string) {
    if (delivery === 'none') { setDraft({...draft,finalConfig:null}); return; }
    let next = final || createSeasonFinalConfig(rules);
    if (delivery === 'online') {
      const remembered = options.data?.bankPreferences.find(p => p.topicId === rules.topics[0]?.id)?.bankKey;
      next = { ...next,...(next.delivery === 'in_person' ? {description:createSeasonFinalConfig(rules).description,rules:createSeasonFinalConfig(rules).rules,attendanceInstructions:createSeasonFinalConfig(rules).attendanceInstructions} : {}),delivery:'online',capacity:Math.min(next.capacity,128),online:{ ...(next.online || createDefaultOnlineChampionshipSettings(Math.min(next.capacity,128), rules.timezone)),...(!next.online?.topicKey && remembered ? {topicKey:remembered} : {}) } };
    } else {
      const offline = { ...next }; delete offline.online;
      next = { ...offline,delivery:'in_person',description:{en:'Eligible students qualify for an in-person championship.',uz:'Talablarni bajargan ishtirokchilar jonli chempionatga saralanadi.'},rules:{en:'Qualification uses the finalized season standings. Accept your invitation before the deadline. The organizer checks attendance and publishes verified final results.',uz:'Yo‘llanmalar mavsumning yakuniy reytingi asosida beriladi. Taklifni muddatidan oldin qabul qiling. Tashkilotchi davomatni tekshiradi va tasdiqlangan natijalarni e’lon qiladi.'},attendanceInstructions:{en:'Accept your invitation and arrive at the venue before the final starts.',uz:'Taklifni qabul qiling va final boshlanishidan oldin tadbir joyiga yetib keling.'} };
    }
    setDraft({...draft,finalConfig:next});
  }
  async function saveForReview() {
    if (!permitted || busy || stale || finalStale) return;
    if (rules.startsAtMs <= currentTime()) { setError(new OperatorFeedback('The season start has passed. Choose a future start, then review again.')); return; }
    if (issues.some(issue => issue.severity === 'blocking')) { actionFeedback.current?.focus(); return; }
    setError(null);
    const input: ReviewSeasonSetup = { ...draft,seasonId:saved?.detail.season.id,expectedRevision:revision,expectedFinalRevision:finalRevision };
    try {
      const result = await review.mutateAsync(input);
      setSaved(result); setEditor({draft:fields(result),baseRevision:result.detail.season.revision,baseFinalRevision:result.finalRevision}); setReviewOpen(true);
      try { sessionStorage.removeItem(storageKey); } catch { /* Optional local recovery. */ }
      onSaved(result.detail);
    } catch (e) { setError(e); }
  }
  async function publish() {
    if (!saved?.review || !validReview) return;
    if (rules.startsAtMs <= currentTime()) { setError(new OperatorFeedback('The season start has passed. Choose a future start, then review again.')); return; }
    if (saved.review.expiresAtMs <= currentTime()) { setError(new OperatorFeedback('This review expired. Refresh the review before scheduling.')); return; }
    try { onSaved((await schedule.mutateAsync({seasonId:saved.detail.season.id,expectedRevision:revision,reviewId:saved.review.id})).detail); }
    catch (e) { setError(e); }
  }
  return <div className="season-setup" ref={setupRoot}>
    <SeasonServiceReadiness compact clockOffset={clockOffset}/>
    <ErrorNotice error={options.error}/>
    {options.error && <div className="season-notice">Could not refresh topics and question banks. Retry to check current availability.<Button variant="secondary" loading={options.isFetching} onClick={() => void options.refetch()}>Retry loading options</Button></div>}
    {(stale || finalStale) && <div className="season-notice" data-feedback="notice" role="alert">Your local draft is based on an older or unknown version. Load the latest setup before reviewing; this replaces your unsaved changes.<Button variant="secondary" disabled={busy} onClick={() => { if (latest) { setSaved(latest); setEditor({draft:fields(latest),baseRevision:latest.detail.season.revision,baseFinalRevision:latest.finalRevision}); setReviewOpen(false); setError(null); try {sessionStorage.removeItem(storageKey);} catch { /* Optional cache. */ } } }}>Load latest setup</Button></div>}
    {!permitted && <p className="season-muted">You can inspect this setup. Ask a super administrator to grant season draft editing permission to create or change a draft.</p>}
    {reviewOpen && saved?.review && !dirty ? <section className="season-review">
      <header className="season-review-header">
        <div><span className="season-eyebrow">Draft saved · Step 2 of 2</span><h2 ref={reviewHeading} tabIndex={-1}>Review season</h2></div>
        <div className="season-review-actions">
          <Button variant="secondary" disabled={busy} onClick={() => setReviewOpen(false)}>Edit setup</Button>
          {!startPassed && <Button variant="secondary" loading={review.isPending} disabled={!permitted || busy || stale || finalStale} onClick={() => void saveForReview()}>Refresh review</Button>}
          <Button loading={schedule.isPending} disabled={!can('seasons.publish') || !validReview || (!saved.review.validation.valid || reviewBlocked) || startPassed || busy} onClick={() => void publish()}>{schedule.isPending ? 'Scheduling…' : draft.recurring ? 'Schedule and repeat monthly →' : final ? 'Schedule season and final →' : 'Schedule season →'}</Button>
        </div>
      </header>
      <div ref={actionFeedback} tabIndex={-1} className="season-action-feedback">
        <ErrorNotice error={error}/>
        {errorRepair?.field && <Button variant="ghost" onClick={() => repair(errorRepair.field!)}>Edit {errorRepair.field} →</Button>}
        {!!reviewIssues.length && checks(reviewIssues,'Readiness checks')}
        {(!saved.review.validation.valid || reviewBlocked) && <p className="season-notice">Scheduling is blocked by {reviewIssues.filter(issue => issue.severity === 'blocking').length} checks above. Fix each blocking item, then choose Review season again.</p>}
        {!validReview && !(stale || finalStale) && <p className="season-notice">This review expired or no longer matches the saved setup. Choose Refresh review to run the checks again; reviews last 15 minutes.</p>}
        {!can('seasons.publish') && <p className="season-notice">You do not have permission to schedule seasons. Ask a super administrator to grant season publishing permission or schedule this reviewed draft.</p>}
        {validReview && saved.review.validation.valid && !reviewBlocked && !startPassed && can('seasons.publish') && <p className="season-notice season-notice--success">Ready to schedule. Choose the schedule button above; the season will start automatically at {seasonDateLabel(rules.startsAtMs,rules.timezone)} · {rules.timezone}.</p>}
      </div>
      <div className="season-review-overview">
        <section><h3>Ranked season <span>{rules.timezone}</span></h3><p className="season-review-lead">{rules.topics.map(t => t.label.en).join(', ')}</p>
          <dl className="season-review-dates">
            <div><dt>Starts</dt><dd>{seasonDateLabel(rules.startsAtMs,rules.timezone)}</dd></div>
            <div><dt>Ends</dt><dd>{seasonDateLabel(rules.endsAtMs,rules.timezone)}</dd></div>
            <div><dt>Repeat</dt><dd>{draft.recurring ? 'Every calendar month' : 'This season only'}</dd></div>
          </dl>
          {draft.recurring && <p className="season-muted">Next start: {seasonDateLabel(monthlySeasonDates(rules.startsAtMs,rules.timezone,1).startsAtMs,rules.timezone)}. Pause future seasons at any time.</p>}
        </section>
        <section><h3>{final ? final.delivery === 'online' ? 'Online final' : 'In-person final' : 'Final'}{final && <span>{final.timezone}</span>}</h3>
          <p className="season-review-lead">{final ? `${final.capacity} places${final.delivery === 'in_person' && final.venue.en ? ` · ${final.venue.en}` : ''}` : 'No final scheduled'}</p>
          {final && <dl className="season-review-dates">
            <div><dt>Starts</dt><dd>{seasonDateLabel(final.eventStartsAtMs,final.timezone)}</dd></div>
            <div><dt>Invitations close</dt><dd>{seasonDateLabel(final.rsvpDeadlineMs,final.timezone)}</dd></div>
            <div><dt>Ends</dt><dd>{final.eventEndsAtMs === null ? final.delivery === 'online' ? 'After the tournament finishes' : 'Open end' : seasonDateLabel(final.eventEndsAtMs,final.timezone)}</dd></div>
            {final.delivery === 'online' && <div><dt>Question bank</dt><dd>{options.data?.banks.find(bank => bank.key === final.online?.topicKey)?.name || final.online?.topicKey || 'Choose a question bank'}</dd></div>}
          </dl>}
        </section>
      </div>
      {final?.delivery === 'online' && final.online && <OnlineFinalSummary config={final}/>}
      <details className="season-review-rewards season-setup-details"><summary><span>Rewards<strong>{selectedTheme?.name.en || 'Custom rewards'}</strong></span><span>{rules.rewards.length} permanent items · View rewards</span></summary><RewardStrip rules={rules}/><p className="season-muted">Delivered automatically after results are finalized.{draft.recurring && draft.rewardMode === 'automatic' ? ' A new theme rotates in each month.' : ''}</p></details>
      <SetupRules rules={rules} final={final}/>
    </section> : <>
      <nav className="season-setup-outline" aria-label="Season setup sections"><a href="#season-basics"><span>1</span>Basics</a><a href="#season-rewards"><span>2</span>Rewards</a><a href="#season-final"><span>3</span>Final</a><a href="#season-review-actions"><span>4</span>Review</a></nav>
      <div className="season-setup-layout"><div className="season-setup-main">
      <div id="season-basics"><Section title="Season setup" subtitle="Choose the competition. Rewards and the routine work are handled automatically.">
        <fieldset disabled={!permitted || busy} className="season-setup-fields">
          <div className="season-fields"><Field label="Season name"><Input value={rules.name.en} maxLength={100} onChange={e => patchRules({name:{...rules.name,en:e.target.value}})}/></Field><Field label="Season name (Uzbek)"><Input value={rules.name.uz} maxLength={100} onChange={e => patchRules({name:{...rules.name,uz:e.target.value}})}/></Field></div>
          <Field label="Topic" help="Ranked season games use a public topic. The final uses a separate private question bank."><Select ref={topicField} value={rules.topics.length === 1 ? rules.topics[0].id : ''} onChange={e => chooseTopic(e.target.value)}><option value="">{options.isLoading ? 'Loading topics…' : rules.topics.length > 1 ? 'Multiple topics — keep existing selection' : 'Choose a topic'}</option>{rules.topics.length === 1 && !options.data?.topics.some(t => t.id === rules.topics[0].id) && <option value={rules.topics[0].id}>{rules.topics[0].label.en} — needs review</option>}{options.data?.topics.map(t => <option key={t.id} value={t.id}>{t.label.en}</option>)}</Select></Field>
          {options.data && !options.data.topics.length && <p className="season-notice">No public ranked topics are ready. In Topics, activate a public topic, enable global or topic ranking, and add playable questions to meet its required minimum. <Link className="season-link" to="/categories">Prepare a topic →</Link></p>}
          <div ref={startFields} className="season-fields"><LocalDateField label="Starts" value={rules.startsAtMs} timezone={rules.timezone} onChange={startsAtMs => changeSchedule({startsAtMs})}/><LocalDateField label="Ends" value={rules.endsAtMs} timezone={rules.timezone} disabled={draft.recurring} onChange={endsAtMs => changeSchedule({endsAtMs})}/></div>
          <p className="season-muted">Current server time: {seasonDateLabel(now,rules.timezone)} · {rules.timezone}. Allow time to complete the review before the start.</p>
          {startPassed && <div className="season-notice">The season start has passed.<Button variant="ghost" disabled={stale || finalStale} onClick={moveStartForward}>Set start in 30 minutes →</Button></div>}
          <Field label="Timezone"><Select value={rules.timezone} onChange={e => changeSchedule({timezone:e.target.value})}>{[...new Set(['Asia/Tashkent',Intl.DateTimeFormat().resolvedOptions().timeZone,rules.timezone,'UTC','Europe/London','America/New_York'])].map(zone => <option value={zone} key={zone}>{zone}</option>)}</Select></Field>
          <label className="season-setup-check"><input type="checkbox" checked={draft.recurring} disabled={!!saved?.series} onChange={e => {const recurring=e.target.checked;const next=recurring ? {...rules,...monthlySeasonDates(rules.startsAtMs,rules.timezone)} : rules;const delta=next.endsAtMs-rules.endsAtMs;setDraft({...draft,recurring,rules:next,finalConfig:final ? {...final,eventStartsAtMs:final.eventStartsAtMs+delta,eventEndsAtMs:final.eventEndsAtMs === null ? null : final.eventEndsAtMs+delta,rsvpDeadlineMs:final.rsvpDeadlineMs+delta} : null});}}/><span><strong>Repeat every month</strong><small>Prepare the next season automatically. Leave one day for results and rewards between seasons.</small></span></label>
        </fieldset>
      </Section></div>
      <div id="season-rewards"><Section title="Rewards" subtitle={draft.rewardMode === 'automatic' ? selectedTheme ? `${selectedTheme.name.en} is assigned to this draft.` : 'A matching set is assigned automatically when you review.' : selectedTheme?.name.en || 'Your existing custom rewards are preserved.'}>
        {shownRewards.rewards.length ? <RewardStrip rules={{...rules,rewards:shownRewards.rewards,rewardRules:shownRewards.rewardRules}}/> : <p className="season-muted">Participation titles, frames and covers, plus placement rewards. New themes rotate in catalogue order.</p>}
        <details className="season-setup-details"><summary>Change rewards</summary><Field label="Reward selection"><Select disabled={!permitted || busy} value={draft.rewardMode === 'theme' ? draft.themeId || 'automatic' : draft.rewardMode} onChange={e => {const choice=e.target.value;setDraft({...draft,rewardMode:choice === 'automatic' || choice === 'custom' ? choice : 'theme',themeId:choice === 'automatic' ? saved?.rewardMode === 'automatic' ? saved.themeId : null : choice === 'custom' ? null : choice});}}><option value="automatic">Automatic theme rotation</option>{SEASON_COSMETIC_THEMES.map(t => <option key={t.id} value={t.id}>{t.name.en}</option>)}{(draft.rewardMode === 'custom' || saved?.rewardMode === 'custom' || duplicate) && <option value="custom">Keep custom rewards</option>}</Select></Field></details>
      </Section></div>
      <div id="season-final"><Section title="Final" subtitle="Optional. Choose the format and how much the organizer controls.">
        <fieldset disabled={!permitted || busy} className="season-setup-fields"><Field label="Final format"><Select value={final ? final.delivery || 'in_person' : 'none'} onChange={e => chooseFinal(e.target.value)}><option value="none">No final</option><option value="online">Online tournament</option><option value="in_person">In-person event</option></Select></Field>
          {final && <>
            {final.delivery === 'online' && final.online ? <ChampionshipCapacity config={final} label="Final places" onChange={patch => setDraft({...draft,finalConfig:{...final,...patch}})}/> : <Field label="Final places"><Input type="number" min={1} max={1000} value={final.capacity} onChange={e => setDraft({...draft,finalConfig:{...final,capacity:Number(e.target.value)}})}/></Field>}
            <div className="season-fields"><LocalDateField label="Final starts" value={final.eventStartsAtMs} timezone={rules.timezone} onChange={eventStartsAtMs => {const shift=eventStartsAtMs-final.eventStartsAtMs;setDraft({...draft,finalConfig:{...final,eventStartsAtMs,eventEndsAtMs:final.eventEndsAtMs === null ? null : final.eventEndsAtMs+shift,rsvpDeadlineMs:final.rsvpDeadlineMs+shift}});}}/>
              <Field label="Final ends" help={final.delivery === 'online' ? 'Optional. Leave empty to follow the tournament schedule.' : `Optional · ${rules.timezone}`}><Input type="datetime-local" value={final.eventEndsAtMs === null ? '' : toZonedDateInput(final.eventEndsAtMs,rules.timezone)} onChange={e => setDraft({...draft,finalConfig:{...final,eventEndsAtMs:e.target.value ? fromZonedDateInput(e.target.value,rules.timezone) : null}})}/></Field></div>
            {final.delivery === 'online' && final.online ? <OnlineFinalSettings config={final} embedded onChange={patch => setDraft({...draft,finalConfig:{...final,...patch}})} bankField={<Field label="Final question bank"><Select ref={finalBankField} value={final.online.topicKey || ''} onChange={e => setDraft({...draft,finalConfig:{...final,online:{...final.online!,topicKey:e.target.value || undefined,questionPoolIds:undefined}}})}><option value="">Choose a private question bank</option>{final.online.topicKey && options.data && !options.data.banks.some(b => b.key === final.online?.topicKey) && <option value={final.online.topicKey}>{final.online.topicKey} — unavailable; choose another bank</option>}{options.data?.banks.map(b => <option key={b.key} value={b.key}>{b.name} · {b.questionCount} questions</option>)}</Select></Field>}/> : <Field label="Venue"><Input value={final.venue.en} maxLength={500} onChange={e => setDraft({...draft,finalConfig:{...final,venue:{en:e.target.value,uz:e.target.value}}})}/></Field>}
            {final.delivery === 'online' && options.data && !options.data.banks.length && <p className="season-notice">In Topics, create or activate a tournament-only topic with no child topics. Add fresh playable questions: at least {(final.online?.questionCount || 10) + 15} for this final, including 15 for overtime. <Link className="season-link" to="/categories">Open topics →</Link></p>}
            <LocalDateField label="Invitations close" value={final.rsvpDeadlineMs} timezone={rules.timezone} onChange={rsvpDeadlineMs => setDraft({...draft,finalConfig:{...final,rsvpDeadlineMs}})}/>
          </>}
        </fieldset>
      </Section></div>
      <details className="season-setup-details"><summary>Published rules</summary><SetupRules rules={rules} final={final}/>{saved && <Button variant="secondary" onClick={onAdvanced}>Advanced rules →</Button>}</details>
      </div><aside className="season-draft-preview" aria-label="Season draft summary"><span className="season-eyebrow">Draft summary</span><h3>{rules.name.en || 'Your next season'}</h3><p>{rules.topics.map(topic => topic.label.en).join(', ') || 'Choose a topic to begin'}</p><dl><div><dt>Season starts</dt><dd>{seasonDateLabel(rules.startsAtMs,rules.timezone)}</dd></div><div><dt>Season ends</dt><dd>{seasonDateLabel(rules.endsAtMs,rules.timezone)}</dd></div><div><dt>Timezone</dt><dd>{rules.timezone}</dd></div><div><dt>Qualification</dt><dd>{rules.qualification.games} games · {rules.qualification.opponents} opponents</dd></div><div><dt>Rewards</dt><dd>{selectedTheme?.name.en || (draft.rewardMode === 'automatic' ? 'Automatic theme rotation' : 'Custom rewards')}</dd></div><div><dt>Final</dt><dd>{final ? `${final.delivery === 'online' ? 'Online tournament' : 'In-person event'} · ${final.capacity} places` : 'No final'}</dd></div><div><dt>Repeat</dt><dd>{draft.recurring ? 'Every month' : 'This season only'}</dd></div></dl><p className="season-muted">Review saves the draft and checks readiness before scheduling.</p></aside></div>
      <div id="season-review-actions" className="season-setup-action-area">
        <div ref={actionFeedback} tabIndex={-1} className="season-action-feedback">
          <ErrorNotice error={error}/>
          {errorRepair?.field && <Button variant="ghost" onClick={() => repair(errorRepair.field!)}>Edit {errorRepair.field} →</Button>}
          {issues.length > 0 && checks(issues,'Setup checks')}
          {blockingIssues.length > 0 && <p className="season-notice">{blockingIssues.length} setup {blockingIssues.length === 1 ? 'item needs' : 'items need'} attention before review. Use the repair actions above, then choose Review season.</p>}
          {(stale || finalStale) && <p className="season-notice">Load the latest setup above before reviewing this draft.</p>}
          {!permitted && <p className="season-notice">Ask a super administrator for season draft editing permission before reviewing this season.</p>}
        </div>
        <div className="season-toolbar season-setup-actions"><Button disabled={!permitted || busy || stale || finalStale} loading={review.isPending} onClick={() => void saveForReview()}>{review.isPending ? 'Saving draft…' : 'Review season →'}</Button><span className="season-muted">Step 1 of 2 · Save your draft, then review and schedule.</span></div>
      </div>
    </>}
  </div>;
}

function RewardStrip({rules}:{rules:SeasonRules}) {
  if (!rules.rewards.length) return <Empty>No cosmetic rewards configured.</Empty>;
  return <div className="season-setup-rewards">{rules.rewards.map(item => {const rule=rules.rewardRules.find(r => r.rewardId === item.id);return <div key={item.id} className={item.kind === 'cover' ? 'is-cover' : undefined}><div className="season-setup-reward-art">{item.asset && (seasonCosmeticByAsset(item.asset) ? <SeasonCosmeticImage id={seasonCosmeticByAsset(item.asset)!.id} size={item.kind === 'cover' ? 112 : 64} motion="off"/> : <img src={frameArtworkSource(item.asset)} alt=""/>)}</div><div><strong>{item.name.en}</strong><small>{rule?.basis === 'placement' ? `Top ${rule.maximumPlace}` : rule?.basis === 'participation' ? `${rule.minimumGames} games · ${rule.minimumOpponents} opponents` : rule?.basis === 'earned_tier' ? `${rule.minimumRating} earned rating` : item.kind}</small></div></div>;})}</div>;
}
function SetupRules({rules,final}:{rules:SeasonRules;final:ChampionshipConfig|null}) {
  return <details className="season-setup-details"><summary>Competition rules</summary><p>{rules.qualification.games} qualifying games and {rules.qualification.opponents} different opponents qualify a player for the leaderboard. A win adds {rules.scoring.magnitude} season rating; a loss removes {rules.scoring.magnitude}. Up to {rules.pairDailyCap} games per opponent per UTC day count.</p><p>Participation rewards use qualifying games. Placement rewards require at least {rules.minimumPlacementField} qualified players. Rewards are delivered after final results and stay in the player’s collection.</p>{final && <p>{final.rules.en}</p>}</details>;
}
