import { RANKED_QUALIFICATION_SOURCE } from './rating-policy';
import { RuntimeLeaseLock, tryAcquireRuntimeLock, releaseRuntimeLock } from './runtime-locks';
import { canSendPushNotification, getBotToken, getUserLocale, getUserTelegramId, sendPushNotification, TelegramDeliveryResult } from '../telegram-bot';
import { parseJsonb } from '../features/helpers';
import { getCategoriesFromDb, getCompetitionAdmissionsEnabled } from './config';

export function requireTournamentCompetitionAdmissions(nk:nkruntime.Nakama,logger:nkruntime.Logger):void {
  if(!getCompetitionAdmissionsEnabled(nk)) throw new Error('New competition admissions are temporarily paused');
}

export interface TournamentEligibility {
  mmr: number | null;
  basis: 'global' | 'topic';
  eligible: boolean;
  reason: string | null;
  qualification?: any;
  invitation?: any;
}
function validRating(value: any): value is number {
  return typeof value === 'number' && Number.isFinite(value) && Number.isInteger(value) && value >= 0 && value <= 10000;
}
export function tournamentCompetitionFields(event: any): any {
  return {
    bankPolicy: event.bank_policy || 'private',
    ratingSource: event.rating_source || 'global', ratingTopic: event.rating_topic || null,
    eligibilityMode: event.eligibility_mode || 'mmr_range', qualificationRules: parseJsonb<any>(event.qualification_rules,{}),
    qualificationVersion: Number(event.qualification_version || 1), matchRatingMode: event.match_rating_mode || 'topic_policy',
    ...(event.invitation_registered_count===undefined?{}:{entryCapacity:{reservedSlots:Number(parseJsonb<any>(event.qualification_rules,{}).reservedSlots),reservedCount:Number(event.invitation_registered_count),publicSlots:Number(event.bracket_size)-Number(parseJsonb<any>(event.qualification_rules,{}).reservedSlots),publicCount:Math.max(0,Number(event.registered_count || 0)-Number(event.invitation_registered_count))}}),
    placementRewardPolicy: event.placement_reward_policy || 'legacy_mmr', overtimeEnabled: event.overtime_enabled === true,
  };
}
export function loadTournamentRatings(nk: nkruntime.Nakama, userId: string): { global: any; topics: any } {
  var result = { global: null as any, topics: {} as any };
  var rows = nk.storageRead([{collection:'player_data',key:'global_mmr',userId:userId},{collection:'player_data',key:'category_mmr',userId:userId}]);
  for (var i=0; i<rows.length; i++) {
    if (rows[i].key==='global_mmr') result.global=rows[i].value;
    if (rows[i].key==='category_mmr') result.topics=rows[i].value || {};
  }
  return result;
}
// One resolver drives list, details and ordinary registration. Snapshot entry
// eligibility uses only the frozen row; later rating changes cannot revoke it.
export function resolveTournamentEligibility(event: any, ratings: {global:any;topics:any}, qualification?: any, invitation?:any): TournamentEligibility {
  var basis: 'global' | 'topic' = event.rating_source==='topic' ? 'topic' : 'global';
  var mode = event.eligibility_mode || 'mmr_range';
  var record = basis==='topic' ? ratings.topics[event.rating_topic] : ratings.global;
  var mmr = record && validRating(record.mmr) ? record.mmr : null;
  if (mode==='top_n') {
    var q=qualification;
    var admitted=!!q && ['qualified','promoted','reserve'].indexOf(q.status)>=0;
    return {mmr:q && validRating(Number(q.rating)) ? Number(q.rating) : null,basis:basis,eligible:admitted,
      reason:admitted ? null : q ? 'qualification_closed' : 'qualification_pending_or_not_selected',qualification:q || null};
  }
  if (mode==='selected' || mode==='mixed') {
    var state=invitation && invitation.status;
    var admitted=state==='accepted' || state==='checked_in' || state==='waitlisted';
    if(mode==='selected' || state==='invited' || admitted) return {mmr:mmr,basis:basis,eligible:admitted,reason:admitted?null:state==='invited'?'invitation_pending':'invitation_required',invitation:invitation || null};
  }
  if (mode==='open') return {mmr:mmr,basis:basis,eligible:true,reason:null};
  if (mmr===null) return {mmr:null,basis:basis,eligible:false,reason:'rating_unavailable'};
  var eligible=mmr>=Number(event.min_mmr) && mmr<=Number(event.max_mmr);
  return {mmr:mmr,basis:basis,eligible:eligible,reason:eligible?null:'rating_outside_range'};
}
export function getTournamentQualification(nk: nkruntime.Nakama,event:any,userId:string): any {
  if (event.eligibility_mode!=='top_n') return undefined;
  var rows=nk.sqlQuery(`SELECT rank,rating,games,wins,distinct_opponents AS "distinctOpponents",status,checked_in_at AS "checkedInAt"
    FROM tournament_qualifiers WHERE tournament_id=$1 AND version=$2 AND user_id=$3`,[event.id,Number(event.qualification_version || 1),userId]);
  return Array.isArray(rows) && rows.length ? rows[0] : null;
}
export function validateTournamentCompetitionSettings(nk:nkruntime.Nakama,logger:nkruntime.Logger,request:any,existing?:any):any {
  var old=tournamentCompetitionFields(existing || {});
  // The edit RPC cannot resize an existing draw.
  var capacity = Number(existing ? existing.bracket_size : request.bracketSize);
  if (existing && request.bracketSize !== undefined && Number(request.bracketSize) !== capacity) {
    throw new Error('Bracket size cannot change after tournament creation');
  }
  var value:any={
    ratingSource:request.ratingSource === undefined ? (existing?old.ratingSource:'global') : request.ratingSource,
    ratingTopic:request.ratingTopic === undefined ? old.ratingTopic : request.ratingTopic,
    eligibilityMode:request.eligibilityMode === undefined ? (existing?old.eligibilityMode:'open') : request.eligibilityMode,
    qualificationRules:request.qualificationRules === undefined ? old.qualificationRules : request.qualificationRules,
    matchRatingMode:request.matchRatingMode === undefined ? old.matchRatingMode : request.matchRatingMode,
    overtimeEnabled:request.overtimeEnabled === undefined ? (existing?old.overtimeEnabled:true) : request.overtimeEnabled,
  };
  if (['global','topic'].indexOf(value.ratingSource)<0 || ['open','mmr_range','top_n','selected','mixed'].indexOf(value.eligibilityMode)<0
    || ['topic_policy','unrated'].indexOf(value.matchRatingMode)<0 || typeof value.overtimeEnabled!=='boolean') throw new Error('Invalid competition settings');
  if (value.ratingSource==='topic') {
    var categories=getCategoriesFromDb(nk,logger), category=categories[value.ratingTopic];
    if (!category || Object.keys(categories).some(function(key){return categories[key].parentId===category.id;})) throw new Error('Qualification rating must reference an active leaf topic');
  } else value.ratingTopic=null;
  if(value.eligibilityMode==='selected' || value.eligibilityMode==='mixed') {
    var inviteRules=value.qualificationRules || {};
    var bracket=capacity;
    var reserved=value.eligibilityMode==='selected'?bracket:Number(inviteRules.reservedSlots);
    var accept=Date.parse(inviteRules.acceptBy),checkin=Date.parse(inviteRules.checkInDeadline);
    var registrationStart=Date.parse(request.registrationStart || (existing && existing.registration_start));
    var registrationEnd=Date.parse(request.registrationEnd || (existing && existing.registration_end));
    var tournamentStart=Date.parse(request.tournamentStart || (existing && existing.tournament_start));
    if(!Number.isInteger(reserved) || reserved<1 || reserved>bracket || (value.eligibilityMode==='mixed' && reserved>=bracket)) throw new Error('Mixed entry must keep at least one reserved and one public place');
    if(!Number.isFinite(accept)||!Number.isFinite(checkin)||accept>checkin||checkin<=registrationStart||checkin>registrationEnd||checkin>tournamentStart||(!existing&&accept<=Date.now())) throw new Error('Acceptance must close before check-in, and check-in must close during registration and before tournament start');
    value.qualificationRules={reservedSlots:reserved,acceptBy:new Date(accept).toISOString(),checkInDeadline:new Date(checkin).toISOString()};
  }
  if (value.eligibilityMode==='top_n') {
    var r=value.qualificationRules;
    if (!r || typeof r!=='object' || Array.isArray(r)) throw new Error('Qualification rules required');
    var size=capacity;
    [['topN',2,size],['reserveCount',0,1000],['minGames',1,100000],['minOpponents',1,64],['activityDays',1,365],['minParticipants',2,r.topN]].forEach(function(rule:any[]){
      if (!Number.isInteger(r[rule[0]]) || r[rule[0]]<rule[1] || r[rule[0]]>rule[2]) throw new Error('Invalid qualification '+rule[0]);
    });
    if (r.seasonId !== RANKED_QUALIFICATION_SOURCE) {
      throw new Error('Standalone Top-N uses current ranked records. Use a season championship for season standings.');
    }
    var cutoff=Date.parse(r.cutoffAt),deadline=Date.parse(r.checkInDeadline);
    var open=Date.parse(request.registrationStart || (existing && existing.registration_start));
    var end=Date.parse(request.registrationEnd || (existing && existing.registration_end));
    var start=Date.parse(request.tournamentStart || (existing && existing.tournament_start));
    if (!Number.isFinite(open) || !Number.isFinite(end) || !Number.isFinite(start) || !Number.isFinite(cutoff) || !Number.isFinite(deadline) || open>=deadline || cutoff>=deadline || deadline>end || deadline>start) throw new Error('Check-in must close after registration opens and the snapshot, and by registration close and tournament start');
    if (!existing && cutoff<=Date.now()) throw new Error('Publish a future qualification cutoff');
    value.qualificationRules={seasonId:r.seasonId,topN:r.topN,reserveCount:r.reserveCount,minGames:r.minGames,minOpponents:r.minOpponents,
      activityDays:r.activityDays,minParticipants:r.minParticipants,cutoffAt:new Date(cutoff).toISOString(),checkInDeadline:new Date(deadline).toISOString(),
      snapshotSemantics:'committed_database_snapshot',distinctOpponentLimit:64,tieOrder:'rating_desc,tracked_distinct_opponents_desc,wins_desc,user_id_asc'};
  }
  return value;
}
export function runTournamentQualificationJobs(nk:nkruntime.Nakama,logger:nkruntime.Logger,requestedTournamentId?:string):void {
  try {
    var admissionsEnabled=getCompetitionAdmissionsEnabled(nk);
    var due=nk.sqlQuery(`SELECT t.id,EXISTS(SELECT 1 FROM tournament_qualification_snapshots s WHERE s.tournament_id=t.id AND s.version=t.qualification_version) AS captured,
      NOW()>=(t.qualification_rules->>'checkInDeadline')::timestamptz AS finalize
      FROM tournaments t WHERE t.eligibility_mode='top_n' AND t.status IN ('upcoming','registration')
        AND NOW()>=(t.qualification_rules->>'cutoffAt')::timestamptz
        AND NOT EXISTS(SELECT 1 FROM tournament_qualification_snapshots s
          WHERE s.tournament_id=t.id AND s.version=t.qualification_version
            AND (s.finalized_at IS NOT NULL OR NOW()<(t.qualification_rules->>'checkInDeadline')::timestamptz))` +
      (admissionsEnabled ? '' : ` AND EXISTS (SELECT 1 FROM tournament_qualification_snapshots captured
        WHERE captured.tournament_id=t.id AND captured.version=t.qualification_version)`) +
      (requestedTournamentId ? ' AND t.id = $1::uuid' : '') + `
      ORDER BY (t.qualification_rules->>'cutoffAt')::timestamptz,t.id LIMIT 20`,requestedTournamentId?[requestedTournamentId]:[]);
    var rows=Array.isArray(due)?due:[];
    for(var i=0;i<rows.length;i++) {
      try {
        if (!rows[i].captured) {
          if(!admissionsEnabled) continue;
          nk.sqlQuery('SELECT snapshot_tournament_qualification($1)',[rows[i].id]);
        }
        if (rows[i].finalize) nk.sqlQuery('SELECT finalize_tournament_qualification($1)',[rows[i].id]);
      } catch(error) {logger.warn('Tournament qualification job failed '+rows[i].id+': '+error);}
    }
    nk.sqlQuery('SELECT deliver_tournament_qualification_notifications(100)');
  } catch(error) {logger.warn('Tournament qualification maintenance failed: '+error);}
}

// Provider delivery follows the committed inbox/outbox. An ambiguous Telegram
// outcome stays uncertain, because Telegram provides no idempotency key.
export function dispatchTournamentQualificationPush(nk:nkruntime.Nakama,logger:nkruntime.Logger):void {
  var lease:RuntimeLeaseLock|null=null;
  var retainBackoff=false;
  try {
    if(!getBotToken(nk,logger)) return;
    // Serial across workers; the lease exceeds the 4s batch budget plus one
    // provider request's 10s timeout. A timed-out scheduler cannot overlap sends.
    lease=tryAcquireRuntimeLock(nk,logger,'tournament_qualification_push',30000);
    if(!lease) return;
    var started=Date.now();
    var pending=nk.sqlQuery(`SELECT o.id,o.user_id,o.tournament_id,coalesce(n.data->>'qualificationEvent',o.event) AS event,n.title,n.body,t.name
      FROM tournament_qualification_outbox o JOIN notifications n ON n.id=o.notification_id JOIN tournaments t ON t.id=o.tournament_id
      WHERE o.delivered_at IS NOT NULL AND o.telegram_status='pending' AND o.telegram_attempts<5 AND o.telegram_next_attempt_at<=NOW()
      ORDER BY o.created_at,o.id LIMIT 10`);
    var rows=Array.isArray(pending)?pending:[];
    for(var i=0;i<rows.length;i++) {
      if(Date.now()-started>=4000) break;
      var row=rows[i];
      if(!getUserTelegramId(nk,row.user_id) || !canSendPushNotification(nk,row.user_id,'tournamentNotification')) {
        nk.sqlExec("UPDATE tournament_qualification_outbox SET telegram_status='skipped' WHERE id=$1 AND telegram_status='pending'",[row.id]);
        continue;
      }
      var claim=nk.uuidv4();
      var claimed=nk.sqlQuery(`UPDATE tournament_qualification_outbox SET telegram_status='uncertain',telegram_claim=$2,
        telegram_attempts=telegram_attempts+1,telegram_error='Delivery outcome not yet confirmed'
        WHERE id=$1 AND telegram_status='pending' AND telegram_next_attempt_at<=NOW() RETURNING id`,[row.id,claim]);
      if(!Array.isArray(claimed) || !claimed.length) continue;
      var locale=getUserLocale(nk,row.user_id);
      var title=row.title,body=row.body;
      if(locale==='uz') {
        title=row.event==='qualified'?'Turnirga saralandingiz':row.event==='reserve'?'Turnir zaxira ro‘yxati':row.event==='promoted'?'Turnirda o‘rin berildi':'Turnir ishtiroki tasdiqlandi';
        body=String(row.name)+(row.event==='qualified'||row.event==='reserve'?': belgilangan muddatgacha ishtirokni tasdiqlang.':': ishtirokingiz tasdiqlandi.');
      }
      if (locale==='uz' && row.event==='reserve_checked_in') {
        title='Zaxira ro‘yxatida tasdiqlandi';
        body=String(row.name)+' — Siz zaxira ro‘yxatidasiz. Joy bo‘shasa, xabar beramiz.';
      }
      var outcome:TelegramDeliveryResult={status:'uncertain'};
      try {sendPushNotification(nk,logger,row.user_id,title,body,false,'tournamentNotification','t_'+row.tournament_id,locale,function(result){outcome=result;});}
      catch(_){logger.warn('Qualification notice provider outcome uncertain');}
      if(outcome.status==='retry') {
        var retrySeconds=Math.max(1,Math.min(3600,Number(outcome.retryAfterSeconds)||1));
        // Provider backoff applies to this entire queue, not just one recipient.
        nk.sqlExec("UPDATE runtime_locks SET expires_at=NOW()+$3::integer*interval '1 second' WHERE lock_key=$1 AND owner=$2",
          [lease.key,lease.owner,retrySeconds]);
        retainBackoff=true;
        nk.sqlExec(`UPDATE tournament_qualification_outbox SET telegram_status='pending',telegram_error='telegram_rate_limited',
          telegram_next_attempt_at=NOW()+$3::integer*interval '1 second' WHERE id=$1 AND telegram_claim=$2 AND telegram_status='uncertain'`,
          [row.id,claim,retrySeconds]);
        break;
      }
      if(outcome.status==='sent' || outcome.status==='rejected') nk.sqlExec(`UPDATE tournament_qualification_outbox
        SET telegram_status=$3,telegram_error=$4 WHERE id=$1 AND telegram_claim=$2 AND telegram_status='uncertain'`,
        [row.id,claim,outcome.status==='sent'?'sent':'skipped',outcome.status==='sent'?null:'telegram_rejected']);
    }
  } catch(_){logger.warn('Qualification push delivery pending retry');}
  finally {if(!retainBackoff) releaseRuntimeLock(nk,logger,lease);}
}
