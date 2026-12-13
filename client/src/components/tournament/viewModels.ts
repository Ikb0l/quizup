import type { Tournament, TournamentStatus } from '../../stores/tournamentStore';

export type TournamentStatusTone =
  | 'live'
  | 'open'
  | 'upcoming'
  | 'paused'
  | 'completed'
  | 'cancelled';

type StatusPresentation = {
  labelKey: string;
  fallbackLabel: string;
  tone: TournamentStatusTone;
  className: string;
};

const STATUS_PRESENTATION: Record<TournamentStatus, StatusPresentation> = {
  registration: {
    labelKey: 'tournaments.status.registration',
    fallbackLabel: 'Open',
    tone: 'open',
    className: 'bg-emerald-500/15 text-emerald-300 border-emerald-300/35',
  },
  upcoming: {
    labelKey: 'tournaments.status.upcoming',
    fallbackLabel: 'Upcoming',
    tone: 'upcoming',
    className: 'bg-sky-500/15 text-sky-300 border-sky-300/35',
  },
  in_progress: {
    labelKey: 'tournaments.status.in_progress',
    fallbackLabel: 'Live',
    tone: 'live',
    className: 'bg-amber-500/20 text-amber-300 border-amber-300/45 shadow-[0_0_16px_rgba(245,158,11,0.25)]',
  },
  paused: {
    labelKey: 'tournaments.status.paused',
    fallbackLabel: 'Paused',
    tone: 'paused',
    className: 'bg-orange-500/20 text-orange-300 border-orange-300/45',
  },
  completed: {
    labelKey: 'tournaments.status.completed',
    fallbackLabel: 'Completed',
    tone: 'completed',
    className: 'bg-slate-500/20 text-slate-300 border-slate-300/30',
  },
  cancelled: {
    labelKey: 'tournaments.status.cancelled',
    fallbackLabel: 'Cancelled',
    tone: 'cancelled',
    className: 'bg-red-500/20 text-red-300 border-red-300/40',
  },
};

export type TournamentPrimaryActionKind = 'enter' | 'register' | 'view_live' | 'view';

export interface TournamentPrimaryAction {
  kind: TournamentPrimaryActionKind;
  labelKey: string;
  fallbackLabel: string;
  variant: 'gaming' | 'secondary';
}

export const getTournamentStatusPresentation = (status: TournamentStatus): StatusPresentation => {
  return STATUS_PRESENTATION[status];
};

export const getTournamentFormatLabel = (format: string): string => {
  if (format === 'single_elimination') return 'Single Elimination';
  if (format === 'double_elimination') return 'Double Elimination';
  return format.replace(/_/g, ' ');
};

export const getTournamentFormatLabelKey = (format: string): string | null => {
  if (format === 'single_elimination') return 'tournaments.formats.single_elimination';
  if (format === 'double_elimination') return 'tournaments.formats.double_elimination';
  return null;
};

export const isTournamentEligibleForMmr = (tournament: Tournament, userMmr: number): boolean => {
  if (typeof tournament.isEligible === 'boolean') return tournament.isEligible;
  if (tournament.eligibilityMode === 'open') return true;
  if (['top_n','selected','mixed'].includes(tournament.eligibilityMode || '') || tournament.ratingSource === 'topic') return false;
  return userMmr >= tournament.minMmr && userMmr <= tournament.maxMmr;
};

export const getTournamentInvitationState = (tournament: Tournament): NonNullable<Tournament['invitation']>['status'] | undefined => {
  const status=tournament.invitation?.status;
  if(!status) return undefined;
  if(tournament.status==='cancelled' && ['invited','accepted','waitlisted','checked_in'].includes(status)) return 'revoked';
  if(!['upcoming','registration'].includes(tournament.status) && ['invited','accepted','waitlisted'].includes(status)) return 'expired';
  return status;
};

export const isTournamentFull = (tournament: Tournament): boolean => {
  if(tournament.entryCapacity) {
    const invited=tournament.eligibilityMode==='selected' || ['invited','accepted','checked_in','waitlisted'].includes(tournament.invitation?.status || '');
    return invited?tournament.entryCapacity.reservedCount>=tournament.entryCapacity.reservedSlots:tournament.entryCapacity.publicCount>=tournament.entryCapacity.publicSlots;
  }
  const registeredCount =
    typeof tournament.registeredCount === 'number' && Number.isFinite(tournament.registeredCount)
      ? tournament.registeredCount
      : tournament.participantCount;
  return registeredCount >= tournament.bracketSize;
};

export const getTournamentInvitationNotice = (tournament: Tournament): {
  titleKey: string; messageKey: string; badgeKey: string; badgeVariant: 'primary' | 'info' | 'warning';
} | null => {
  const status=getTournamentInvitationState(tournament);
  const invited=status==='invited' || tournament.eligibilityReason==='invitation_pending';
  const selected=tournament.eligibilityMode==='selected' || tournament.eligibilityReason==='invitation_required';
  // A declined mixed invitation can still use public entry. Its public rating
  // rules must retain their own explanation instead of appearing invite-only.
  if(!selected && !invited && !['accepted','checked_in','waitlisted'].includes(status || '')) return null;
  const titleKey=status==='accepted'?'tournamentInvitations.checkInBy'
    :status==='expired'?'tournaments.qualification.status.expired'
    :status==='declined'?'tournaments.qualification.status.declined'
    :status || invited?'tournamentInvitations.yourInvitation':'tournamentInvitations.selected';
  const messageKey=status==='accepted'&&isTournamentFull(tournament)?'tournamentInvitations.acceptedFull'
    :`tournamentInvitations.${status || (invited?'invited':'required')}`;
  return {titleKey,messageKey,badgeKey:titleKey,badgeVariant:invited?'primary':status==='expired'||status==='revoked'?'warning':'info'};
};

const registrationAvailable = (tournament: Tournament): boolean =>
  tournament.status === 'registration' && tournament.registrationAvailable !== false;

const hasActiveQualification = (event: Tournament) =>
  ['qualified', 'reserve', 'promoted'].includes(event.qualification?.status || '');

export const hasConfirmedTournamentCheckIn = (event: Tournament) =>
  hasActiveQualification(event) && Boolean(event.qualification?.checkedInAt);

export function isCurrentTournament(event: Tournament): boolean {
  if (event.status === 'completed' || event.status === 'cancelled') return false;
  if (event.eligibilityMode === 'top_n' && event.qualification && !hasActiveQualification(event)) return false;
  const invitation = getTournamentInvitationState(event);
  if (invitation === 'invited' || invitation === 'accepted' || event.waitlistPosition) return true;
  if (!event.isRegistered) return hasConfirmedTournamentCheckIn(event) && ['upcoming', 'registration'].includes(event.status);
  return !event.participantStatus || ['registered', 'checked_in', 'active'].includes(event.participantStatus);
}

export function getTournamentAdmissionHint(event: Tournament): string | undefined {
  const invitation = getTournamentInvitationNotice(event);
  if (invitation) return invitation.messageKey;
  if (event.eligibilityMode === 'top_n') {
    if (hasConfirmedTournamentCheckIn(event)) return 'tournaments.qualification.checkedIn';
    if (event.qualification) return 'tournaments.qualification.status.' + event.qualification.status;
    return 'tournaments.qualification.notSelected';
  }
  if (event.eligibilityReason === 'rating_unavailable') return 'tournaments.qualification.unavailable';
}

function canEnter(event: Tournament, userMmr: number) {
  if (!registrationAvailable(event) || event.isRegistered || event.waitlistPosition) return false;
  if (event.eligibilityMode === 'top_n' && (!hasActiveQualification(event) || hasConfirmedTournamentCheckIn(event))) return false;
  const status = getTournamentInvitationState(event);
  if (status === 'accepted') {
    if (event.invitation?.canCheckIn === false) return false;
  } else if (event.eligibilityMode === 'selected' || status === 'invited' || status === 'checked_in' || status === 'waitlisted') {
    return false;
  }
  return isTournamentEligibleForMmr(event, userMmr);
}

export const canRegisterForTournament = (tournament: Tournament, userMmr: number): boolean =>
  canEnter(tournament, userMmr) && (tournament.eligibilityMode === 'top_n' || !isTournamentFull(tournament));

export const canJoinTournamentWaitlist = (tournament: Tournament, userMmr: number): boolean =>
  tournament.eligibilityMode !== 'top_n' && canEnter(tournament, userMmr) && isTournamentFull(tournament);

export const canWithdrawFromTournament = (tournament: Tournament): boolean => {
  if (tournament.eligibilityMode === 'top_n' && tournament.qualification && !hasActiveQualification(tournament)) return false;
  if(tournament.eligibilityMode==='selected'||tournament.eligibilityMode==='mixed') {
    if(tournament.registrationAvailable===false) return false;
    // Historical declined/revoked/expired invitations do not control a later
    // public entry. Only an active reserved-lane entry uses canDecline.
    const reservedEntry=tournament.eligibilityMode==='selected' || ['invited','accepted','checked_in','waitlisted'].includes(tournament.invitation?.status || '');
    if(reservedEntry && tournament.invitation?.canDecline===false) return false;
  }
  return (tournament.eligibilityMode!=='top_n' || registrationAvailable(tournament)) && Boolean(tournament.isRegistered || tournament.waitlistPosition || hasConfirmedTournamentCheckIn(tournament)) &&
    (tournament.status === 'registration' || tournament.status === 'upcoming');
};

export const getTournamentCapacityPercent = (participantCount: number, bracketSize: number): number => {
  if (bracketSize <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((participantCount / bracketSize) * 100)));
};

export const getTournamentPrimaryAction = (tournament: Tournament, userMmr: number): TournamentPrimaryAction => {
  if (tournament.status === 'in_progress' && tournament.isRegistered) {
    return { kind: 'enter', labelKey: 'tournaments.actions.enterTournament', fallbackLabel: 'Enter Tournament', variant: 'gaming' };
  }

  if (getTournamentInvitationState(tournament)==='invited') return {kind:'view',labelKey:'tournamentInvitations.viewInvitation',fallbackLabel:'View invitation',variant:'gaming'};
  if (canRegisterForTournament(tournament, userMmr)) {
    if(tournament.invitation?.status==='accepted') return {kind:'register',labelKey:'tournamentInvitations.checkIn',fallbackLabel:'Check in',variant:'gaming'};
    if(tournament.eligibilityMode==='top_n') return {kind:'register',labelKey:'tournaments.qualification.checkIn',fallbackLabel:'Confirm check-in',variant:'gaming'};
    return { kind: 'register', labelKey: 'tournaments.actions.register', fallbackLabel: 'Register', variant: 'gaming' };
  }

  if (canJoinTournamentWaitlist(tournament, userMmr)) {
    if(tournament.invitation?.status==='accepted') return {kind:'register',labelKey:'tournamentInvitations.checkInWaitlist',fallbackLabel:'Check in to waitlist',variant:'gaming'};
    return { kind: 'register', labelKey: 'tournaments.actions.joinWaitlist', fallbackLabel: 'Join waitlist', variant: 'gaming' };
  }

  if (tournament.status === 'in_progress') {
    return { kind: 'view_live', labelKey: 'tournaments.actions.viewLive', fallbackLabel: 'View Live', variant: 'secondary' };
  }

  return { kind: 'view', labelKey: 'tournaments.actions.viewDetails', fallbackLabel: 'View Details', variant: 'secondary' };
};

export const formatTournamentDateTime = (isoDate: string): string => {
  const date = new Date(isoDate);
  if (!Number.isFinite(date.getTime())) return '—';
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
};

type RelativeTimeTranslator = (key: string, options?: Record<string, string | number>) => string;

export const formatTournamentRelativeTime = (
  isoDate: string,
  nowMsOrTranslator?: number | RelativeTimeTranslator,
  maybeTranslator?: RelativeTimeTranslator
): string => {
  let nowMs = Date.now();
  let t: RelativeTimeTranslator | undefined;

  if (typeof nowMsOrTranslator === 'number') {
    nowMs = nowMsOrTranslator;
    t = maybeTranslator;
  } else {
    t = nowMsOrTranslator;
  }

  const target = new Date(isoDate).getTime();
  const deltaMs = target - nowMs;
  const absMinutes = Math.round(Math.abs(deltaMs) / 60000);

  if (absMinutes < 1) {
    return t ? t('tournaments.time.now') : 'now';
  }

  if (absMinutes < 60) {
    if (deltaMs >= 0) {
      return t ? t('tournaments.time.inMinutes', { count: absMinutes }) : `in ${absMinutes}m`;
    }
    return t ? t('tournaments.time.minutesAgo', { count: absMinutes }) : `${absMinutes}m ago`;
  }

  const absHours = Math.round(absMinutes / 60);
  if (absHours < 24) {
    if (deltaMs >= 0) {
      return t ? t('tournaments.time.inHours', { count: absHours }) : `in ${absHours}h`;
    }
    return t ? t('tournaments.time.hoursAgo', { count: absHours }) : `${absHours}h ago`;
  }

  const absDays = Math.round(absHours / 24);
  if (deltaMs >= 0) {
    return t ? t('tournaments.time.inDays', { count: absDays }) : `in ${absDays}d`;
  }
  return t ? t('tournaments.time.daysAgo', { count: absDays }) : `${absDays}d ago`;
};
