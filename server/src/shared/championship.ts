/** Season finals use frozen qualification; online matches use the tournament engine. */
import { operationsPreset, type OperationsPolicy } from './tournament-operations';
import type { SeasonLocalized, SeasonScope, SeasonTopic } from './seasons';
export type ChampionshipState = 'draft' | 'published' | 'inviting' | 'check_in' | 'completed' | 'cancelled';
export type ChampionshipReview = 'pending' | 'verified' | 'disqualified';
export type ChampionshipInvitation = 'none' | 'review_pending' | 'waitlisted' | 'invited' | 'accepted' | 'declined' | 'expired' | 'checked_in' | 'disqualified';
export type ChampionshipHonorKind = 'qualifier' | 'finalist' | 'champion';
export interface ChampionshipPrize { id: string; name: SeasonLocalized; description: SeasonLocalized; maximumPlace: number }
export interface ChampionshipConfig {
  /** Missing on existing published in-person events. */
  delivery?: 'online' | 'in_person';
  online?: ChampionshipOnlineSettings;
  schemaVersion: 1; capacity: number; title: SeasonLocalized; description: SeasonLocalized;
  eventStartsAtMs: number; eventEndsAtMs: number | null; timezone: string; venue: SeasonLocalized;
  address: SeasonLocalized; attendanceInstructions: SeasonLocalized; rules: SeasonLocalized;
  rsvpDeadlineMs: number; tiePolicy: 'rating_qualifying_games_opponents_rated_games_user_id';
  prizes: ChampionshipPrize[];
}
export interface ChampionshipOnlineSettings {
  /** Absent on finals published before scheduled operations were introduced. */
  operationsPolicy?: OperationsPolicy;
  format: 'single_elimination' | 'double_elimination';
  qualificationMode: 'automatic' | 'review';
  reserveCount: number; minParticipants: number;
  questionCount: number; timePerQuestionMs: number;
  earlyBestOf: 1 | 3 | 5; semifinalBestOf: 1 | 3 | 5; finalBestOf: 1 | 3 | 5;
  grandFinalReset: boolean; allowSpectators: boolean;
  startMode: 'scheduled' | 'manual'; resultsMode: 'automatic' | 'review';
  startGraceMinutes: number;
  topicKey?: string; questionPoolIds?: string[];
}
export const CHAMPIONSHIP_BRACKET_SIZES = [8, 16, 32, 64, 128] as const;
export function championshipBracketSize(capacity: number): number {
  return CHAMPIONSHIP_BRACKET_SIZES.find(size => size >= capacity) || 128;
}
export function createDefaultOnlineChampionshipSettings(capacity = 100, timezone = 'Asia/Tashkent'): ChampionshipOnlineSettings {
  return { operationsPolicy: { ...operationsPreset('live', timezone), publication: 'automatic' }, format: 'single_elimination', qualificationMode: 'automatic', reserveCount: Math.min(20, capacity), minParticipants: Math.min(16, capacity),
    questionCount: 10, timePerQuestionMs: 15000, earlyBestOf: 1, semifinalBestOf: 3, finalBestOf: 3,
    grandFinalReset: true, allowSpectators: false, startMode: 'scheduled', resultsMode: 'automatic', startGraceMinutes: 15 };
}
/** Shared draft validation; PostgreSQL rechecks the published contract. */
export function onlineChampionshipIssues(config: ChampionshipConfig): string[] {
  if (config.delivery !== 'online') return [];
  const o = config.online;
  if (!o || typeof o !== 'object' || Array.isArray(o)) return ['Complete the online tournament settings.'];
  const issues: string[] = [];
  if (!Number.isInteger(config.capacity) || config.capacity < 2 || config.capacity > 128) issues.push('Online finals support 2–128 invited players.');
  const numeric: [number, number, number, string][] = [
    [o.reserveCount, 0, 1000, 'Reserve places'], [o.minParticipants, 2, config.capacity, 'Minimum confirmed players'],
    [o.questionCount, 3, 50, 'Questions per game'], [o.timePerQuestionMs, 5000, 60000, 'Answer time in milliseconds'],
    [o.startGraceMinutes, 5, 120, 'Scheduled start grace in minutes'],
  ];
  numeric.forEach(([value, min, max, label]) => { if (!Number.isInteger(value) || value < min || value > max) issues.push(label + ' must be a whole number between ' + min + ' and ' + max + '.'); });
  if (!['single_elimination', 'double_elimination'].includes(o.format)) issues.push('Choose single or double elimination.');
  if (!['automatic', 'review'].includes(o.qualificationMode)) issues.push('Choose automatic or reviewed qualification.');
  if (!['scheduled', 'manual'].includes(o.startMode)) issues.push('Choose a scheduled or organizer-controlled start.');
  if (!['automatic', 'review'].includes(o.resultsMode)) issues.push('Choose automatic or reviewed result publication.');
  if (![o.earlyBestOf, o.semifinalBestOf, o.finalBestOf].every(value => [1, 3, 5].includes(value))) issues.push('Series lengths must be best of 1, 3, or 5.');
  if (typeof o.grandFinalReset !== 'boolean' || typeof o.allowSpectators !== 'boolean') issues.push('Choose the spectator and grand-final reset settings.');
  if (o.topicKey !== undefined && (typeof o.topicKey !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(o.topicKey))) issues.push('Choose a tournament-only topic for the final.');
  if (o.questionPoolIds !== undefined && (!Array.isArray(o.questionPoolIds) || new Set(o.questionPoolIds).size !== o.questionPoolIds.length
    || o.questionPoolIds.some(id => typeof id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)))) issues.push('Choose valid, unique question IDs.');
  if (o.operationsPolicy) {
    const p = o.operationsPolicy;
    if (p.timezone !== config.timezone) issues.push('Use the event timezone for the tournament schedule.');
    if (p.publication !== (o.resultsMode === 'review' ? 'manual' : 'automatic')) issues.push('Tournament and championship result publication must agree.');
  }
  return issues;
}
export interface ChampionshipHonor { kind: ChampionshipHonorKind; earnedAtMs: number; seasonId: string; championshipId: string }
export interface ChampionshipOwnHonor extends ChampionshipHonor { seasonNumber: number; seasonName: SeasonLocalized; eventTitle: SeasonLocalized }
export interface ChampionshipHonorsPage { schemaVersion: 1; honors: ChampionshipOwnHonor[]; nextCursor: string | null; serverNowMs: number }
export interface ChampionshipCandidate {
  userId: string; displayName: string; avatarUrl: string; qualificationOrder: number; seasonPlace: number | null;
  rating: number; qualifyingGames: number; distinctOpponents: number; ratedGames: number;
  review: ChampionshipReview; reviewReason: string | null; invitation: ChampionshipInvitation;
  revision: number; invitedAtMs: number | null; respondedAtMs: number | null; checkedInAtMs: number | null;
  waitlistPosition: number | null; honors: ChampionshipHonor[];
}
export interface ChampionshipResult {
  userId: string; displayName: string; avatarUrl: string; place: number; note: string | null;
  honors: ChampionshipHonor[];
}
export interface ChampionshipCutoff {
  capacity: number; candidateCount: number; snapshotId: string | null; outcomeRevision: number | null;
  frozenAtMs: number | null; tiePolicy: ChampionshipConfig['tiePolicy'];
  cutoffRating: number | null; tiedAtCutoff: number; selection: 'provisional' | 'frozen'; sourceChanged: boolean;
}
export interface ChampionshipOverview {
  schemaVersion: 1; seasonId: string; serverNowMs: number; available: boolean;
  championshipId: string | null; state: ChampionshipState | null; revision: number;
  config: ChampionshipConfig | null; scope: SeasonScope; topicId: string | null; topics: SeasonTopic[];
  cutoff: ChampionshipCutoff | null; own: ChampionshipCandidate | null;
  capabilities: { accept: boolean; decline: boolean }; resultsPublishedAtMs: number | null;
  online?: ChampionshipOnline | null;
}
export interface ChampionshipOnline {
  calendarError?: string | null;
  calendar?: { minimumWindowMinutes: number; waves: number; windows: Array<{ bracketType: string; roundNumber: number; finalNumber: number; opensAt: string; closesAt: string }> } | null;
  tournamentId: string | null;
  status: 'waiting_for_season' | 'inviting' | 'scheduled' | 'awaiting_start' | 'playing' | 'paused' | 'results_review' | 'results_pending' | 'completed' | 'cancelled' | 'attention';
  tournamentStatus: string | null;
  entrants: number; minimumEntrants: number;
  reason: 'source_changed' | 'season_unsettled' | 'insufficient_entrants' | 'content_unavailable' | 'admissions_paused' | 'no_winner' | 'start_delayed' | 'entrant_review' | 'service_unavailable' | 'cancelled' | null;
}
export interface ChampionshipResultsPage {
  schemaVersion: 1; championshipId: string | null; seasonId: string; revision: number;
  results: ChampionshipResult[]; nextCursor: string | null; serverNowMs: number;
}
export interface ChampionshipFulfillment {
  id: string; userId: string; prize: ChampionshipPrize; state: 'pending' | 'fulfilled' | 'unclaimed';
  revision: number; reason: string | null; recordedAtMs: number | null;
}
export interface ChampionshipAdminDetail extends ChampionshipOverview {
  sourceReview?: { currentOutcomeRevision: number; canPublishFrozenResults: boolean };
  counts: { pendingReview: number; verified: number; disqualified: number; invited: number; accepted: number; waitlisted: number; checkedIn: number };
}
export interface ChampionshipCandidatesPage { candidates: ChampionshipCandidate[]; nextCursor: string | null }
export interface ChampionshipAuditPage {
  audit: { id: number; operationId: string; actorId: string; action: string; reason: string; createdAtMs: number; before: unknown; after: unknown }[];
  nextCursor: string | null;
}
export interface ChampionshipWrite { seasonId: string; expectedRevision: number; operationId: string }
export type ChampionshipOperation = 'publish' | 'qualify' | 'open_check_in' | 'expire_invitations' | 'publish_results' | 'sync_online_results' | 'publish_frozen_results' | 'cancel';
export interface ChampionshipResultInput { userId: string; place: number; note?: string }
export function createDefaultChampionshipConfig(nowMs: number = Date.now()): ChampionshipConfig {
  return { schemaVersion: 1, capacity: 100, title: { en: 'Monthly championship', uz: 'Oylik chempionat' },
    description: { en: '', uz: '' }, eventStartsAtMs: nowMs + 35 * 86400000, eventEndsAtMs: null,
    timezone: 'Asia/Tashkent', venue: { en: '', uz: '' }, address: { en: '', uz: '' },
    attendanceInstructions: { en: '', uz: '' }, rules: { en: '', uz: '' },
    rsvpDeadlineMs: nowMs + 32 * 86400000, tiePolicy: 'rating_qualifying_games_opponents_rated_games_user_id', prizes: [] };
}
