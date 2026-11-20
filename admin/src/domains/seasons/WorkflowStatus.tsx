import { getErrorMessage } from '../../lib/errors';
import { Link } from 'react-router-dom';
import { useRBAC } from '../../hooks/useRBAC';
import { updateSeasonControl, useSeasonControl, useSeasonMutation } from './api';
import { useChampionship } from './championshipApi';
import { controlSeasonSeries, useSeasonSetupOptions, useSeasonWorkflow, useWorkflowMutation, type SeasonSeries } from './workflowApi';
import { Button, ErrorNotice, Metric, Section, Status } from './components';
import { seasonDateLabel } from './dates';
import { OnlineFinalStatus } from './OnlineFinal';
import type { SeasonAdminDetail } from './contracts';
import { useSeasonClock } from './useSeasonClock';

export function SeasonServiceReadiness({compact=false,clockOffset=0}:{compact?:boolean;clockOffset?:number}) {
  const {can}=useRBAC();const query=useSeasonControl();const action=useSeasonMutation(updateSeasonControl);
  const now=useSeasonClock(clockOffset);
  const ctl=query.data;
  const enabled=!!ctl && ctl.publicationEnabled && ctl.admissionsEnabled && ctl.applicationEnabled && ctl.grantsEnabled && ctl.deliveryEnabled && ctl.uiEnabled;
  const healthy=(!ctl?.workerStages || (ctl.workerStages.length===5 && ctl.workerStages.every(s => !s.error && s.lastSuccessAtMs && now-s.lastSuccessAtMs<5*60000))) && !!ctl?.workerHeartbeatAtMs && now-ctl.workerHeartbeatAtMs<5*60000;
  if(compact && enabled && healthy && ctl?.schemaReady)return null;
  function enable(){if(!ctl)return;void action.mutateAsync({expectedRevision:ctl.revision,reason:'Enable automatic season scheduling, results, rewards and notices',publicationEnabled:true,admissionsEnabled:true,applicationEnabled:true,grantsEnabled:true,deliveryEnabled:true,uiEnabled:true}).catch(()=>undefined);}
  const paused=ctl ? [[ctl.publicationEnabled,'scheduling'],[ctl.admissionsEnabled,'new season entries'],[ctl.applicationEnabled,'result processing'],[ctl.grantsEnabled,'reward grants'],[ctl.deliveryEnabled,'notifications'],[ctl.uiEnabled,'player season pages']].filter(([on])=>!on).map(([,name])=>name).join(', ') : '';
  return <div tabIndex={-1} className={`season-service-readiness ${enabled && healthy && ctl?.schemaReady ? 'is-ready' : ''}`}><div>
    <strong>{query.isLoading ? 'Checking season service…' : enabled && healthy && ctl?.schemaReady ? 'Season automation is ready' : 'Season service needs attention'}</strong>
    {ctl && <>
      {!ctl.schemaReady && <p>The server is missing a required season update. Ask the server administrator to apply the season database migrations and restart the season worker, then choose Check service again.</p>}
      {!healthy && <p>The season worker has not reported a heartbeat within 5 minutes. Scheduled seasons cannot start automatically. Ask the server administrator to restore the season worker, then choose Check service again.</p>}
      {!enabled && <p>Paused: {paused}. {can('seasons.configure') ? 'Choose Enable season service once the server and worker checks pass.' : 'Ask a super administrator with season configuration permission to enable these services.'}</p>}
      {enabled && healthy && ctl.schemaReady && <p>The worker starts scheduled seasons, checks results and delivers permanent rewards automatically.</p>}
    </>}
    {ctl?.workerStages && <details><summary>Worker stages</summary><ul>{ctl.workerStages.map(stage => <li key={stage.name}>
      {stage.name} · {(stage.error ? getErrorMessage(stage.error, 'Last run failed. Check again after the next run.') : null) || (stage.lastSuccessAtMs ? 'Last success '+new Date(stage.lastSuccessAtMs).toLocaleString() : 'Waiting for first successful run')}
    </li>)}</ul></details>}
    <ErrorNotice error={query.error || action.error}/>{query.error && <p>Service status could not be loaded. Choose Check service again to retry.</p>}
  </div><div className="season-toolbar">{ctl?.schemaReady && healthy && !enabled && can('seasons.configure') && <Button loading={action.isPending} onClick={enable}>Enable season service</Button>}{(!enabled || !healthy || !ctl?.schemaReady || query.error) && <Button variant="secondary" loading={query.isFetching} onClick={()=>void query.refetch()}>Check service again</Button>}</div></div>;

}

const reasons:Record<string,string>={
  predecessor_unsettled:'Waiting for the previous season’s results to finalize.',predecessor_cancelled:'The previous season was cancelled. Pause this series and schedule a new season when ready.',
  successor_cancelled:'The upcoming draft was cancelled. Pause this series or schedule its replacement as a new series.',
  draft_changed:'The upcoming draft was edited. Review and schedule it manually to continue this series.',missed_start:'The planned start was missed. Reschedule the upcoming draft and review it, or pause this series and start a new one.',
  worker_unready:'The season service or background worker is paused. Automation will retry.',topic_unready:'The approved topic has changed or lacks playable content. Review the upcoming draft.',schedule_overlap:'Another competition overlaps this period. Review the schedule.',
};
export function SeasonSeriesControl({series}:{series:SeasonSeries}) {
  const {can}=useRBAC();const action=useWorkflowMutation(controlSeasonSeries);
  return <div className="season-series-row"><div><div className="season-toolbar"><strong>Monthly seasons</strong><Status value={series.paused?'paused':series.status} label={series.paused?'Paused':series.status==='blocked'?'Needs attention':'Automatic'}/></div><p>Next: {seasonDateLabel(series.nextStartsAtMs,series.timezone)} · {series.timezone}</p>{series.reason && <p className={series.status==='blocked'?'season-series-attention':'season-muted'}>{reasons[series.reason] || 'A readiness check needs attention. Open the upcoming draft to review it.'}</p>}<ErrorNotice error={action.error}/></div><div className="season-toolbar">{series.pendingSeasonId && <Link className="season-link" to={`/seasons?season=${series.pendingSeasonId}&tab=setup`}>Upcoming draft →</Link>}{can(series.paused?'seasons.publish':'seasons.operate') && <Button variant="secondary" loading={action.isPending} onClick={()=>void action.mutateAsync({seriesId:series.id,expectedRevision:series.revision,paused:!series.paused}).catch(()=>undefined)}>{series.paused?'Resume monthly seasons':'Pause monthly seasons'}</Button>}</div></div>;
}
export function SeasonSeriesList() {
  const query=useSeasonSetupOptions();
  return <><ErrorNotice error={query.error}/>{!!query.data?.series.length && <Section title="Monthly schedule">{query.data.series.map(series=><SeasonSeriesControl key={series.id} series={series}/>)}</Section>}</>;
}

export function SeasonProgress({detail,onSection}:{detail:SeasonAdminDetail;onSection:(section:string)=>void}) {
  const s=detail.season,m=detail.metrics;
  const workflow=useSeasonWorkflow(s.id);
  const championship=useChampionship(s.id);
  const event=championship.data;
  const final=!!event?.available;
  const attention=workflow.data?.attention;
  const settled=['finalized','archived'].includes(s.state);
  const rewarded=settled && s.delivery==='complete';
  const steps=[
    {name:'Scheduled',done:s.state!=='draft',active:s.state==='scheduled',copy:seasonDateLabel(s.scheduledStartsAtMs,s.timezone)},
    {name:'Season in play',done:['settling','finalized','archived'].includes(s.state),active:s.state==='active',copy:`Until ${seasonDateLabel(s.endsAtMs,s.timezone)}`},
    {name:'Results checked',done:settled,active:s.state==='settling',copy:s.state==='settling'?'Finishing matches and checking results':'Automatic after the closing time'},
    {name:'Rewards delivered',done:rewarded,active:settled&&!rewarded,copy:settled?`${m.granted} of ${m.entitlements} earned rewards delivered`:'Permanent items for eligible players'},
    ...(final?[{name:'Final',done:event?.state==='completed',active:['inviting','check_in'].includes(event?.state||''),copy:event?.state==='completed'?'Results published':event?.state==='cancelled'?'Cancelled':event?.config?seasonDateLabel(event.config.eventStartsAtMs,event.config.timezone):'Waiting for season results'}]:[]),
  ];
  return <div className="season-progress"><SeasonServiceReadiness compact/>
    <Section title={s.state==='cancelled'?'Season cancelled':'Competition progress'} subtitle={s.state==='cancelled'?s.cancellationReason||undefined:'Routine work continues even when this page is closed.'}>
      {s.state!=='cancelled' && <ol className="season-progress-steps">{steps.map((step,index)=><li className={step.active?'is-current':step.done?'is-done':''} key={step.name}><span aria-hidden="true">{step.done?'✓':index+1}</span><div><strong>{step.name}</strong><small>{step.copy}</small></div>{step.active && <Status value={s.state} label="Now"/>}</li>)}</ol>}
      <dl className="season-metrics"><Metric label="Participants" value={s.participants}/><Metric label="Qualified players" value={s.qualifiedPlayers}/><Metric label="Rewards delivered" value={m.granted}/></dl>
      <div className="season-toolbar"><Button variant="secondary" onClick={()=>onSection('participants')}>View participants →</Button><Button variant="ghost" onClick={()=>onSection('rules')}>Published rules →</Button></div>
    </Section>
    {(!!attention?.jobs || !!attention?.notices || !!attention?.prizes || m.openCases>0 || m.reviewResults>0 || m.ledgerMismatches>0 || s.admissionsPaused || s.delivery==='review' || s.state==='scheduled' && detail.serverNowMs>s.scheduledStartsAtMs) && <Section title="Needs attention">
      {!!attention?.jobs && <div className="season-attention-row"><p>{attention.jobs} background tasks need review after repeated attempts.</p><Button variant="secondary" onClick={()=>onSection('jobs')}>Review tasks →</Button></div>}
      {!!attention?.notices && <div className="season-attention-row"><p>{attention.notices} notices could not be delivered. Reward ownership is preserved.</p><Button variant="secondary" onClick={()=>onSection('jobs')}>Inspect delivery →</Button></div>}
      {!!attention?.prizes && <div className="season-attention-row"><p>{attention.prizes} physical prizes are waiting for handover.</p><Button variant="secondary" onClick={()=>onSection('championship')}>Record handover →</Button></div>}
      {(m.openCases>0 || m.reviewResults>0) && <div className="season-attention-row"><p>{m.openCases} integrity cases · {m.reviewResults} results held for review.</p><Button variant="secondary" onClick={()=>onSection('cases')}>Review cases →</Button></div>}
      {s.admissionsPaused && <div className="season-attention-row"><p>New season entries are paused.</p><Button variant="secondary" onClick={()=>onSection('operations')}>Manage pause →</Button></div>}
      {(m.ledgerMismatches>0 || s.delivery==='review') && <div className="season-attention-row"><p>Result or reward processing needs an operator review.</p><Button variant="secondary" onClick={()=>onSection('jobs')}>Inspect pending work →</Button></div>}
      {s.state==='scheduled' && detail.serverNowMs>s.scheduledStartsAtMs && <div className="season-attention-row"><p>The scheduled start passed before activation.</p><Button variant="secondary" onClick={()=>onSection('operations')}>Review schedule →</Button></div>}
    </Section>}
    <ErrorNotice error={championship.error || workflow.error}/>
    {event?.available && <Section title="Final" actions={<Button variant="secondary" onClick={()=>onSection('championship')}>Open final →</Button>}>{event.online?<OnlineFinalStatus detail={event}/>:<p>{event.state==='completed'?'Results published.':'In-person attendance, results and prize handover are managed by the organizer.'}</p>}</Section>}
    {workflow.data?.series && <Section title="Next season"><SeasonSeriesControl series={workflow.data.series}/></Section>}
  </div>;
}
