import { getDbConfig } from './config';
import { applyStorageEffects } from './storage-effects';
import { checkRateLimit } from '../rate-limiter';

export interface ConductPolicy {
  version: 2;
  reconnectSeconds: number;
  totalDisconnectSeconds: number;
  incidentWindowDays: number;
  cooldownMinutes: number[];
  afkWarningQuestions: number;
  afkForfeitQuestions: number;
  afkAnswerSeconds: number;
}
export const DEFAULT_CONDUCT_POLICY: ConductPolicy = {
  version: 2, reconnectSeconds: 60, totalDisconnectSeconds: 90, incidentWindowDays: 7,
  cooldownMinutes: [5, 15, 60, 360, 1440], afkWarningQuestions: 2, afkForfeitQuestions: 3, afkAnswerSeconds: 60,
};
export type ConductReason = 'surrender' | 'disconnect' | 'no_show' | 'afk';
export function validateConductPolicy(value: any): ConductPolicy {
  if (!value || value.version !== 2) throw new Error('Invalid ranked conduct policy version');
  var limits: {[key: string]: number[]} = { reconnectSeconds: [15,120], totalDisconnectSeconds: [30,300],
    incidentWindowDays: [1,30], afkWarningQuestions: [1,5], afkForfeitQuestions: [2,10], afkAnswerSeconds: [30,180] };
  Object.keys(limits).forEach(function(key) {
    if (!Number.isSafeInteger(value[key]) || value[key] < limits[key][0] || value[key] > limits[key][1]) throw new Error('Invalid ranked conduct setting: ' + key);
  });
  if (value.totalDisconnectSeconds < value.reconnectSeconds || value.afkForfeitQuestions <= value.afkWarningQuestions) throw new Error('Invalid ranked conduct threshold order');
  if (!Array.isArray(value.cooldownMinutes) || value.cooldownMinutes.length !== 5 || value.cooldownMinutes.some(function(n: any, i: number) {
    return !Number.isSafeInteger(n) || n < 1 || n > 10080 || (i > 0 && n < value.cooldownMinutes[i-1]);
  })) throw new Error('Ranked cooldowns must contain five increasing minute values');
  var result: any = { version: 2, cooldownMinutes: value.cooldownMinutes.slice() };
  Object.keys(limits).forEach(function(key) { result[key] = value[key]; });
  return result;
}
export function getConductPolicy(nk: nkruntime.Nakama, logger: nkruntime.Logger): ConductPolicy {
  return validateConductPolicy(getDbConfig(nk, logger, 'ranked_conduct_policy', DEFAULT_CONDUCT_POLICY));
}
export function isConductMatch(state: any): boolean {
  return !state.isTournament && !state.practiceMode && !state.botMatch && !state.isChallenge && !state.isRematch
    && !!state.ratingPolicy && (state.ratingPolicy.global || state.ratingPolicy.topic)
    && !Object.keys(state.players || {}).some(function(id) { return state.players[id].isBot; });
}
function recentIncidents(value: any, now: number, policy: ConductPolicy): any[] {
  // Old number-only incidents keep their already-issued cooldown, but are not
  // retroactively escalated under the new, stricter policy.
  return (Array.isArray(value?.incidents) ? value.incidents : []).filter(function(event: any) {
    return event && typeof event.matchId === 'string' && Number.isSafeInteger(event.at)
      && event.at >= now - policy.incidentWindowDays * 86400000;
  });
}
export function conductStatus(nk: nkruntime.Nakama, userId: string, policy: ConductPolicy, now = Date.now()): any {
  var value = nk.storageRead([{ collection: 'player_data', key: 'ranked_conduct', userId: userId }])[0]?.value || {};
  return conductStatusFromValue(value, policy, now);
}
export function conductStatusFromValue(value: any, policy: ConductPolicy, now = Date.now()): any {
  var incidents = recentIncidents(value, now, policy);
  return { serverTimeMs: now, cooldownUntil: Number(value.cooldownUntil) || 0,
    reason: value.lastReason || null, incidents: incidents.length, reviewRequired: incidents.length >= 5,
    nextCooldownSeconds: policy.cooldownMinutes[Math.min(incidents.length, 4)] * 60,
    reconnectSeconds: policy.reconnectSeconds, totalDisconnectSeconds: policy.totalDisconnectSeconds };
}
export function assertRankedConduct(nk: nkruntime.Nakama, userId: string, mode: string): void {
  if (mode === 'learning') return;
  var value = nk.storageRead([{ collection: 'player_data', key: 'ranked_conduct', userId: userId }])[0]?.value;
  if (Number(value?.cooldownUntil) > Date.now()) throw new Error('RANKED_COOLDOWN:' + value.cooldownUntil + ':' + (value.lastReason || 'disconnect'));
}
export function applyRankedAbandonment(nk: nkruntime.Nakama, userId: string, matchId: string, completedAt: number,
  policy = DEFAULT_CONDUCT_POLICY, reason: ConductReason = 'disconnect', opponentId?: string): void {
  if (!Number.isSafeInteger(completedAt) || completedAt <= 0 || !userId || !matchId) throw new Error('Invalid abandonment result');
  validateConductPolicy(policy);
  applyStorageEffects(nk, [{ userId: userId, key: 'abandonment:' + matchId, reads: ['ranked_conduct'], apply: function(values) {
    var old = values.ranked_conduct || {}, now = Math.max(Date.now(), completedAt);
    if (completedAt < now - policy.incidentWindowDays * 86400000) return { values: {}, receipt: { completedAt: completedAt, expired: true } };
    var incidents = recentIncidents(old, now, policy);
    if (completedAt >= now - policy.incidentWindowDays * 86400000) incidents.push({ matchId: matchId, at: completedAt, reason: reason, opponentId: opponentId || null });
    incidents.sort(function(a, b) { return a.at - b.at || a.matchId.localeCompare(b.matchId); });
    incidents = incidents.slice(-256);
    var last = incidents[incidents.length-1];
    var cooldownUntil = Math.max(Number(old.cooldownUntil) || 0,
      last && last.at > (old.lifts?.[old.lifts.length-1]?.at || 0) ? last.at + policy.cooldownMinutes[Math.min(incidents.length-1, 4)] * 60000 : 0);
    return { values: { ranked_conduct: { ...old, version: 2, revision: (Number(old.revision) || 0) + 1, incidents: incidents, cooldownUntil: cooldownUntil,
      lastReason: last?.reason || old.lastReason || null, reviewRequired: incidents.length >= 5 } },
      permissions: { ranked_conduct: 0 }, receipt: { completedAt: completedAt, cooldownUntil: cooldownUntil, reason: reason, policy: policy } };
  } }]);
}

// These clocks measure only time the authoritative loop actually observes.
// A server stall must not be interpreted as player misconduct.
export function observeConductClock(state: any, now = Date.now()): void {
  if (!isConductMatch(state)) return;
  if (state.conductLastLoopAt && now - state.conductLastLoopAt > 10000) state.conductSuppressed = true;
  state.conductLastLoopAt = now;
}
export function disconnectRemainingMs(state: any, player: any, tick: number): number {
  var policy: ConductPolicy = state.conductPolicy || DEFAULT_CONDUCT_POLICY, rate = state.tickRate || 10;
  var current = typeof player.lastDisconnectTick === 'number' ? Math.max(0, tick - player.lastDisconnectTick) * 1000 / rate : 0;
  var total = (Number(player.totalDisconnectedTicks) || 0) * 1000 / rate + current;
  return Math.max(0, Math.min(policy.reconnectSeconds * 1000 - current, policy.totalDisconnectSeconds * 1000 - total));
}
export function addConductIncident(state: any, userId: string, reason: ConductReason): void {
  if (!isConductMatch(state) || state.conductSuppressed || !userId) return;
  state.conductIncidents = state.conductIncidents || {};
  if (!state.conductIncidents[userId]) state.conductIncidents[userId] = reason;
}
export function prepareConductOutcome(state: any, reason: string, winnerId: string | null): void {
  if (!isConductMatch(state)) return;
  var players = Object.keys(state.players || {});
  if (reason === 'surrender' || reason === 'forfeit') {
    if (winnerId) players.filter(function(id) { return id !== winnerId; }).forEach(function(id) {
      addConductIncident(state, id, reason === 'surrender' ? 'surrender' : 'disconnect');
    });
  } else if (reason === 'no_show' && winnerId && !Object.keys(state.conductIncidents || {}).length && !state.conductSuppressed) {
    (state.expectedPlayers || []).forEach(function(id: string) {
      if (id !== winnerId && state.conductAcknowledged?.[id]) addConductIncident(state, id, 'no_show');
    });
  }
  if (state.conductSuppressed || ['surrender','forfeit','no_show','afk','all_disconnected'].indexOf(reason) < 0) state.conductIncidents = {};
}
export function settleConduct(state: any, nk: nkruntime.Nakama): void {
  Object.keys(state.conductIncidents || {}).forEach(function(id) {
    var opponent = (state.expectedPlayers || Object.keys(state.players || {})).find(function(other: string) { return other !== id; });
    applyRankedAbandonment(nk, id, state.matchId, state.completedAtMs, state.conductPolicy || DEFAULT_CONDUCT_POLICY, state.conductIncidents[id], opponent);
  });
  if (!isConductMatch(state) || state.conductSuppressed) return;
  var reason = state.completionRequest?.endReason, winnerId = state.completionRequest?.forcedWinnerId;
  var subjects = reason === 'all_disconnected' ? Object.keys(state.players || {})
    : ['surrender','forfeit','afk'].indexOf(reason) >= 0 && winnerId && state.questionsAsked > 0 ? [winnerId] : [];
  subjects.forEach(function(id: string) {
    applyStorageEffects(nk, [{ userId:id, key:'conduct-review:' + state.matchId, reads:['ranked_conduct_review'], apply:function(values) {
      var events = (values.ranked_conduct_review?.events || []).filter(function(event: any) { return event.at >= Date.now() - 7 * 86400000; });
      events.push({matchId:state.matchId,at:state.completedAtMs,kind:reason === 'all_disconnected' ? 'shared_disconnect' : 'forfeit_win',
        opponentId:Object.keys(state.players || {}).find(function(other) { return other !== id; }) || null});
      return {values:{ranked_conduct_review:{events:events.slice(-256)}},permissions:{ranked_conduct_review:0},receipt:{at:state.completedAtMs}};
    } }]);
  });
}
export function conductSnapshot(state: any, tick: number, userId: string): any {
  var player = state.players?.[userId], policy: ConductPolicy = state.conductPolicy || DEFAULT_CONDUCT_POLICY;
  return { matchId: state.matchId, rated: isConductMatch(state), serverTimeMs: Date.now(),
    connected: player?.connected === true,
    reconnectRemainingMs: player ? disconnectRemainingMs(state, player, tick) : policy.reconnectSeconds * 1000,
    afkWarning: !!player && player.afkMissedQuestions >= policy.afkWarningQuestions && !state.conductSuppressed,
    nextCooldownSeconds: state.conductNextCooldown?.[userId] || policy.cooldownMinutes[0] * 60,
    phase: state.phase };
}
export function publishConduct(state: any, tick: number, dispatcher: nkruntime.MatchDispatcher, presence?: nkruntime.Presence): void {
  if (!isConductMatch(state)) return;
  if (presence) { dispatcher.broadcastMessage(26, JSON.stringify(conductSnapshot(state,tick,presence.userId)),[presence]); return; }
  Object.keys(state.players || {}).forEach(function(id) {
    var recipients = Object.keys(state.conductPresences || {}).map(function(key) { return state.conductPresences[key]; })
      .filter(function(presence: nkruntime.Presence) { return presence.userId === id && state.playerSessions?.[id]?.[presence.sessionId]; });
    if (recipients.length) dispatcher.broadcastMessage(26, JSON.stringify(conductSnapshot(state,tick,id)),recipients);
  });
}
export function beginAnswerOpportunity(state: any): void {
  if (!isConductMatch(state)) return;
  Object.keys(state.players || {}).forEach(function(id) {
    state.players[id].conductOpportunity = state.players[id].connected ? state.currentQuestionIndex : null;
  });
}
export function observeAfkRound(state: any, tick: number, dispatcher: nkruntime.MatchDispatcher): string[] {
  if (!isConductMatch(state) || state.conductSuppressed) return [];
  var policy: ConductPolicy = state.conductPolicy || DEFAULT_CONDUCT_POLICY, absent: string[] = [];
  Object.keys(state.players).forEach(function(id) {
    var player = state.players[id];
    if (player.afkLastQuestion === state.currentQuestionIndex) return;
    player.afkLastQuestion = state.currentQuestionIndex;
    var answer = (player.answers || []).find(function(item: any) { return item.questionIndex === state.currentQuestionIndex; });
    // Missed questions while disconnected are handled by reconnect grace.
    if (!player.connected || !answer?.timeout || player.conductOpportunity !== state.currentQuestionIndex) {
      player.afkMissedQuestions = 0; player.afkAnswerMs = 0;
    } else {
      player.afkMissedQuestions = (player.afkMissedQuestions || 0) + 1;
      player.afkAnswerMs = (player.afkAnswerMs || 0) + (state.timePerQuestionMs || 15000);
    }
    if (player.afkMissedQuestions >= policy.afkForfeitQuestions && player.afkAnswerMs >= policy.afkAnswerSeconds * 1000) absent.push(id);
  });
  publishConduct(state,tick,dispatcher);
  return absent;
}

export function rpcGetRankedConduct(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama): string {
  if (!ctx.userId) throw new Error('Authentication required');
  checkRateLimit(ctx, logger, nk, 'get_ranked_conduct');
  return JSON.stringify(conductStatus(nk,ctx.userId,getConductPolicy(nk,logger)));
}
export function rpcMatchControl(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  if (!ctx.userId) throw new Error('Authentication required');
  var request = JSON.parse(payload || '{}');
  if (typeof request.matchId !== 'string' || !request.matchId || request.matchId.length > 200 || ['ack','status','leave'].indexOf(request.action) < 0) throw new Error('Invalid match control');
  // Status polling must never consume the allowance for a leave or rejoin.
  checkRateLimit(ctx, logger, nk, 'match_control:' + request.action);
  var owner = nk.storageRead([{ collection:'player_state', key:'game_state', userId:ctx.userId }])[0]?.value;
  if (owner?.matchId !== request.matchId || owner.phase === 'idle') {
    var completed = nk.sqlQuery(`SELECT completed FROM accepted_match_results WHERE match_id=$1
      AND (input->'state'->'players' ? $2 OR input->'state'->'expectedPlayers' ? $2)`,[request.matchId,ctx.userId]);
    if (Array.isArray(completed) && completed.length && completed[0].completed) return JSON.stringify({matchId:request.matchId,phase:'ended',rated:false,serverTimeMs:Date.now(),connected:false,reconnectRemainingMs:0,afkWarning:false,nextCooldownSeconds:0});
    throw new Error('This match is not owned by your account');
  }
  if (!nk.matchGet(request.matchId)) return JSON.stringify({matchId:request.matchId,phase:'ended',rated:false,serverTimeMs:Date.now(),connected:false,reconnectRemainingMs:0,afkWarning:false,nextCooldownSeconds:0});
  var result = nk.matchSignal(request.matchId, JSON.stringify({ type:'player_control', action:request.action, userId:ctx.userId }));
  // Keep transient storage failures inside the RPC boundary; throwing from a
  // match callback could destroy the runtime needed for settlement and recovery.
  if (JSON.parse(result).leavePending) throw new Error('Match result is still saving. Retry leaving shortly.');
  return result;
}
