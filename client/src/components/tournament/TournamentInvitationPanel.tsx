import { playerErrorText } from '../../lib/player-feedback';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import nakama from '../../shared/lib/nakama';
import { useTournamentStore, type Tournament } from '../../stores/tournamentStore';
import { useAuthStore } from '../../stores/authStore';
import { reconcileInvitationAction, type InvitationAction } from './invitationAction';
import { getTournamentInvitationState } from './viewModels';
import '../../styles/tournament-invitations.css';

function InvitationIcon({state,invited}:{state?:string;invited:boolean}) {
  return <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{state==='checked_in'?<><circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/></>:invited?<><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 6 9 7 9-7"/></>:<><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/><circle cx="9" cy="7" r="4"/></>}</svg>;
}
export function TournamentInvitationPanel(props:{tournament:Tournament;onChanged:()=>Promise<unknown>}) {
  const owner=useAuthStore(state=>state.user?.userId || null);
  return <InvitationPanelContent key={`${owner || 'guest'}:${props.tournament.id}`} {...props} owner={owner}/>;
}
function InvitationPanelContent({tournament,onChanged,owner}:{tournament:Tournament;onChanged:()=>Promise<unknown>;owner:string|null}) {
  const {t,i18n}=useTranslation();
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const pending=useRef(false),mounted=useRef(true);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
  if(tournament.eligibilityMode!=='selected'&&tournament.eligibilityMode!=='mixed')return null;
  const invitation=tournament.invitation,rules=tournament.qualificationRules;
  const state=getTournamentInvitationState(tournament);
  const entryOpen=tournament.status==='upcoming'||tournament.status==='registration';
  const reserveFull=!!tournament.entryCapacity&&tournament.entryCapacity.reservedCount>=tournament.entryCapacity.reservedSlots;
  const canAccept=entryOpen&&state==='invited'&&invitation?.canAccept===true;
  const canCheckIn=tournament.status==='registration'&&state==='accepted'&&invitation?.canCheckIn===true;
  const canDecline=entryOpen&&invitation?.canDecline===true&&state!=='checked_in';
  const description=!entryOpen?'entryClosed':state==='expired'&&tournament.eligibilityMode==='mixed'&&tournament.registrationAvailable!==false?'expiredPublic':state==='accepted'&&reserveFull?'acceptedFull':state==='invited'?'invitedShort':state==='accepted'?'acceptedShort':state || (tournament.eligibilityMode==='selected'?'required':'publicHint');
  const date=(value:string|undefined)=>value?new Date(value).toLocaleString(i18n.language,{month:i18n.language.startsWith('uz')?'numeric':'short',day:'numeric',hour:'2-digit',minute:'2-digit'}):'—';
  async function respond(action:InvitationAction) {
    if(pending.current||!owner)return;
    const eventId=tournament.id,actor=owner;
    const current=()=>mounted.current&&useTournamentStore.getState().currentTournament?.tournament.id===eventId&&useAuthStore.getState().user?.userId===actor&&nakama.getSession()?.user_id===actor;
    pending.current=true;setBusy(true);setError('');
    const result=await reconcileInvitationAction({action,isCurrent:current,
      request:()=>nakama.rpc('respond_tournament_invitation',{tournamentId:eventId,action}),refresh:onChanged,
      readStatus:()=>{const detail=useTournamentStore.getState().currentTournament;return detail?.tournament.id===eventId?detail.tournament.invitation?.status:undefined;}});
    if(!current())return;
    pending.current=false;setBusy(false);
    if(result?.error)setError(playerErrorText(t, result.error, 'invite'));
  }
  return <section className="tournament-invitation" aria-labelledby="tournament-invitation-title">
    <div className="tournament-invitation-heading"><span className="tournament-invitation-icon" aria-hidden="true"><InvitationIcon state={state} invited={!!invitation}/></span><div><h3 id="tournament-invitation-title">{t(state?'tournamentInvitations.yourInvitation':tournament.eligibilityMode==='selected'?'tournamentInvitations.selected':'tournamentInvitations.mixed')}</h3><p>{t(`tournamentInvitations.${description}`)}</p></div></div>
    {state && ['invited','accepted'].includes(state) && <dl className="tournament-invitation-deadlines"><div data-complete={state==='accepted'||undefined}><dt><span aria-hidden="true">{state==='accepted'?'✓':'1'}</span>{t('tournamentInvitations.acceptBy')}</dt><dd><time dateTime={rules?.acceptBy}>{date(rules?.acceptBy)}</time></dd></div><div><dt><span aria-hidden="true">2</span>{t('tournamentInvitations.checkInBy')}</dt><dd><time dateTime={rules?.checkInDeadline}>{date(rules?.checkInDeadline)}</time></dd></div></dl>}
    {error&&<p data-feedback="notice" role="alert" className="tournament-invitation-error">{error}</p>}
    {(canAccept||canCheckIn||canDecline)&&<div className="tournament-invitation-actions">
      {canAccept&&<button className="tdetail-button" disabled={busy} onClick={()=>void respond('accept')}>{t(busy?'tournamentInvitations.saving':'tournamentInvitations.accept')}</button>}
      {canCheckIn&&<button className="tdetail-button" disabled={busy} onClick={()=>void respond('check_in')}>{t(busy?'tournamentInvitations.saving':reserveFull?'tournamentInvitations.checkInWaitlist':'tournamentInvitations.checkIn')}</button>}
      {canDecline&&<button className="tdetail-text-button" disabled={busy} onClick={()=>void respond('decline')}>{t('tournamentInvitations.declineShort')}</button>}
    </div>}
    <details className="tournament-invitation-rules"><summary>{t('tournamentInvitations.howItWorks')}<span aria-hidden="true">⌄</span></summary><div>
      <p>{t('tournamentInvitations.placeRule')}</p>
      {(!state || !['invited','accepted'].includes(state)) && <dl className="tournament-invitation-deadlines"><div><dt>{t('tournamentInvitations.acceptBy')}</dt><dd><time dateTime={rules?.acceptBy}>{date(rules?.acceptBy)}</time></dd></div><div><dt>{t('tournamentInvitations.checkInBy')}</dt><dd><time dateTime={rules?.checkInDeadline}>{date(rules?.checkInDeadline)}</time></dd></div></dl>}
      {tournament.eligibilityMode==='mixed'&&<p>{t('tournamentInvitations.capacity',{reserved:rules?.reservedSlots || 0,public:tournament.bracketSize-(rules?.reservedSlots || 0)})}</p>}
    </div></details>
  </section>;
}
