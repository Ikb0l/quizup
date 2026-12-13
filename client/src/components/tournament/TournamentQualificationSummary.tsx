import { useTranslation } from 'react-i18next';
import { hasConfirmedTournamentCheckIn } from './viewModels';
import type { Tournament } from '../../stores/tournamentStore';

export function TournamentQualificationSummary({tournament}:{tournament:Tournament}) {
  const {t,i18n}=useTranslation();
  if(!tournament.eligibilityMode) return null;
  const rules=tournament.qualificationRules;
  if (rules?.source === 'season_final') return <div className="tournament-season-qualification">
    <p>{t('championship.online.qualifiedFrom', { season: rules.seasonName?.[i18n.language.startsWith('uz') ? 'uz' : 'en'] || '' })}</p>
    <p>{t('championship.online.fairness')}</p>
    {tournament.qualification && <p>{t('championship.officialOrder', { number: tournament.qualification.rank })}</p>}
    {['registration','upcoming','in_progress'].includes(tournament.status) && <p>{t('championship.online.stayReady')}</p>}
  </div>;
  return <div className="rounded-xl border border-white/10 p-3 text-sm space-y-2">
    <p>{t('tournaments.qualification.ratingSource','Qualification rating')}: {tournament.ratingSource==='topic'?tournament.ratingTopic:t('tournaments.qualification.global','Global')}</p>
    <p>{tournament.matchRatingMode==='unrated'?t('tournaments.qualification.unrated','Event games do not affect rating.'):t('tournaments.qualification.topicPolicy','Game rating follows the gameplay topic policy.')}</p>
    {tournament.eligibilityMode==='top_n' && <>
      <p>{t('tournaments.qualification.rules', {
        count: rules?.topN, games: rules?.minGames, opponents: rules?.minOpponents, days: rules?.activityDays,
        defaultValue: 'Top {{count}} by current ranked records · {{games}} human games · {{opponents}} opponents · active within {{days}} days',
      })}</p>
      <p>{t('tournaments.qualification.checkInBy','Check in by')}: {rules?.checkInDeadline?new Date(rules.checkInDeadline).toLocaleString():'—'}</p>
      <p>{tournament.qualification?t('tournaments.qualification.place',{rank:tournament.qualification.rank,status:t('tournaments.qualification.status.'+tournament.qualification.status,tournament.qualification.status),defaultValue:'Frozen rank {{rank}} · {{status}}'}):t('tournaments.qualification.notSelected','Awaiting the snapshot, or not selected for this event.')}</p>
      {hasConfirmedTournamentCheckIn(tournament) && <p>{t('tournaments.qualification.checkedIn','Check-in confirmed. Reserve players are promoted in frozen ranking order after the deadline.')}</p>}
      <p>{t('tournaments.qualification.minimum',{count:rules?.minParticipants,defaultValue:'At least {{count}} checked-in players are required to start. Empty bracket slots receive byes; no bots are added.'})}</p>
      {tournament.qualificationSnapshot && <p>{t('tournaments.qualification.captured','Actual qualification snapshot')}: {new Date(tournament.qualificationSnapshot.capturedAt).toLocaleString()}</p>}
      <p className="text-xs text-text-secondary">{t('tournaments.qualification.engagedGames','Qualifying games require at least 3 questions and both players answering at least 80% with valid answers.')}</p>
      <p className="text-xs text-text-secondary">{t('tournaments.qualification.snapshotRule','Only results committed at the actual snapshot count. Ties use rating, tracked distinct opponents (up to 64), wins, then stable player ID.')}</p>
    </>}
  </div>;
}
