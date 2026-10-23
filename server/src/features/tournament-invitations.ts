import { getAdminInfoForFeatures, parseJsonb, requireAdminForFeatures, requireSuperAdminForFeatures } from './helpers';
import { withAdminMutationAudit } from '../main/admin-mutation-audit';
import { loadTournamentRatings, requireTournamentCompetitionAdmissions, resolveTournamentEligibility } from '../main/tournament-qualification';

function requestBody(payload:string):any {
  var request=JSON.parse(payload || '{}');
  if (!request || typeof request!=='object' || !/^[0-9a-f-]{36}$/i.test(String(request.tournamentId || ''))) throw new Error('A valid tournamentId is required');
  return request;
}
export function isInvitationTournament(event:any):boolean {return event.eligibility_mode==='selected' || event.eligibility_mode==='mixed';}
export function getTournamentInvitations(nk:nkruntime.Nakama,eventIds:string[],userId:string):{[id:string]:any} {
  var result:{[id:string]:any}={};
  if (!eventIds.length || !userId) return result;
  var rows=nk.sqlQuery(`SELECT i.tournament_id,i.status,i.invited_at AS "invitedAt",i.accepted_at AS "acceptedAt",i.checked_in_at AS "checkedInAt",
    (t.status IN('upcoming','registration') AND now()<=(t.qualification_rules->>'acceptBy')::timestamptz AND i.status='invited' AND competition_account_eligible(i.user_id) AND NOT EXISTS(SELECT 1 FROM tournament_matches m WHERE m.tournament_id=t.id)) AS "canAccept",
    (t.status='registration' AND now() BETWEEN t.registration_start AND t.registration_end AND now()<=(t.qualification_rules->>'checkInDeadline')::timestamptz AND i.status='accepted' AND competition_account_eligible(i.user_id) AND NOT EXISTS(SELECT 1 FROM tournament_matches m WHERE m.tournament_id=t.id)) AS "canCheckIn",
    (t.status IN('upcoming','registration') AND now()<=(t.qualification_rules->>'checkInDeadline')::timestamptz AND i.status IN('invited','accepted','waitlisted','checked_in') AND NOT EXISTS(SELECT 1 FROM tournament_matches m WHERE m.tournament_id=t.id)) AS "canDecline",
    CASE WHEN t.status='cancelled' AND i.status IN('invited','accepted','checked_in','waitlisted') THEN 'revoked' WHEN t.status NOT IN('upcoming','registration') AND i.status IN('invited','accepted','waitlisted') THEN 'expired' WHEN i.status='checked_in' AND EXISTS(SELECT 1 FROM tournament_participants p WHERE p.tournament_id=t.id AND p.user_id=i.user_id AND p.status IN('forfeited','disqualified')) THEN 'revoked' WHEN i.status='invited' AND now()>(t.qualification_rules->>'acceptBy')::timestamptz
      OR i.status IN('accepted','waitlisted') AND now()>(t.qualification_rules->>'checkInDeadline')::timestamptz THEN 'expired' ELSE i.status END AS "effectiveStatus"
    FROM tournament_invitations i JOIN tournaments t ON t.id=i.tournament_id WHERE i.user_id=$1 AND i.tournament_id=ANY($2::uuid[])`,[userId,'{'+eventIds.join(',')+'}']);
  if(Array.isArray(rows)) rows.forEach(function(row:any){result[row.tournament_id]={status:row.effectiveStatus,invitedAt:row.invitedAt,acceptedAt:row.acceptedAt,checkedInAt:row.checkedInAt,canAccept:row.canAccept===true,canCheckIn:row.canCheckIn===true,canDecline:row.canDecline===true};});
  return result;
}
export function attachTournamentInvitationCapacity(nk:nkruntime.Nakama,events:any[]):void {
  var ids=events.filter(isInvitationTournament).map(function(event:any){return event.id;});
  if(!ids.length)return;
  var rows=nk.sqlQuery(`SELECT tournament_id,count(*)::integer AS count FROM tournament_participants WHERE tournament_id=ANY($1::uuid[]) AND admission_source='invitation' AND status IN('registered','checked_in','active','eliminated','winner') GROUP BY tournament_id`,['{'+ids.join(',')+'}']);
  var counts:{[id:string]:number}={};if(Array.isArray(rows))rows.forEach(function(row:any){counts[row.tournament_id]=Number(row.count);});
  events.forEach(function(event:any){if(isInvitationTournament(event))event.invitation_registered_count=counts[event.id] || 0;});
}
function resultData(nk:nkruntime.Nakama,sql:string,params:any[]):any {
  var rows=nk.sqlQuery(sql,params);
  if(!Array.isArray(rows) || !rows.length) throw new Error('Tournament request could not be completed');
  return parseJsonb<any>(rows[0].data,{});
}
export function registerInvitationTournament(nk:nkruntime.Nakama,event:any,userId:string):any {
  var rating=resolveTournamentEligibility({...event,eligibility_mode:'open'},loadTournamentRatings(nk,userId)).mmr;
  return resultData(nk,'SELECT tournament_invitation_register($1,$2,$3)::text AS data',[event.id,userId,rating]);
}
export function rpcRespondTournamentInvitation(ctx:nkruntime.Context,logger:nkruntime.Logger,nk:nkruntime.Nakama,payload:string):string {
  if(!ctx.userId) throw new Error('Authentication required');
  var request=requestBody(payload);
  if(['accept','decline','check_in'].indexOf(request.action)<0) throw new Error('Choose accept, decline, or check_in');
  if(request.action!=='decline') requireTournamentCompetitionAdmissions(nk,logger);
  var result;
  if(request.action==='check_in') {
    var events=nk.sqlQuery('SELECT * FROM tournaments WHERE id=$1',[request.tournamentId]);
    if(!Array.isArray(events) || !events.length || !isInvitationTournament(events[0])) throw new Error('Invitation event not found');
    result=registerInvitationTournament(nk,events[0],ctx.userId);
  } else result=resultData(nk,'SELECT tournament_invitation_respond($1,$2,$3)::text AS data',[request.tournamentId,ctx.userId,request.action]);
  return JSON.stringify({...result,tournamentId:request.tournamentId});
}
export function rpcAdminTournamentInvitations(ctx:nkruntime.Context,logger:nkruntime.Logger,nk:nkruntime.Nakama,payload:string):string {
  requireAdminForFeatures(ctx,nk,logger);
  var request=requestBody(payload),action=request.action || 'list';
  if(action==='invite' || action==='revoke') {
    requireSuperAdminForFeatures(ctx,nk,logger);
    if(action==='invite') requireTournamentCompetitionAdmissions(nk,logger);
    if(!Array.isArray(request.userIds) || request.userIds.length<1 || request.userIds.length>200 || request.userIds.some(function(id:any){return typeof id!=='string' || !/^[0-9a-f-]{36}$/i.test(id);})) throw new Error('Select between 1 and 200 valid player accounts');
    if(action==='revoke' && (request.userIds.length!==1 || !Number.isInteger(request.expectedInvitationRevision) || request.expectedInvitationRevision<1)) throw new Error('Refresh the invitation before withdrawing it');
    nk=withAdminMutationAudit(nk,ctx.userId || '',getAdminInfoForFeatures(ctx,nk,logger).telegramId,'tournament_invitations',request);
    if(action==='revoke') return JSON.stringify(resultData(nk,'SELECT admin_tournament_revoke($1,$2,$3,$4,$5)::text AS data',[request.tournamentId,ctx.userId,request.userIds[0],request.expectedInvitationRevision,String(request.reason || '').slice(0,500)]));
    return JSON.stringify(resultData(nk,'SELECT admin_tournament_invite($1,$2,$3::uuid[],$4,$5)::text AS data',[request.tournamentId,ctx.userId,'{'+request.userIds.join(',')+'}',action,String(request.reason || '').slice(0,500)]));
  }
  if(action!=='list' && action!=='candidates') throw new Error('Invalid invitation action');
  var events=nk.sqlQuery(`SELECT t.*,EXISTS(SELECT 1 FROM tournament_matches WHERE tournament_id=t.id) AS bracket_frozen FROM tournaments t WHERE id=$1`,[request.tournamentId]);
  if(!Array.isArray(events) || !events.length) throw new Error('Tournament not found');
  var event=events[0],rules=parseJsonb<any>(event.qualification_rules,{});
  if(!isInvitationTournament(event)) throw new Error('Choose selected or mixed entry to manage invitations');
  if(action==='list') {
    var rosterOffset=Math.max(0,Math.min(100000,Math.floor(Number(request.offset)||0)));
    var rows=nk.sqlQuery(`SELECT i.user_id AS "userId",i.revision,coalesce(nullif(u.display_name,''),u.username) AS "displayName",u.username,u.avatar_url AS "avatarUrl",
      CASE WHEN t.status='cancelled' AND i.status IN('invited','accepted','checked_in','waitlisted') THEN 'revoked' WHEN t.status NOT IN('upcoming','registration') AND i.status IN('invited','accepted','waitlisted') THEN 'expired' WHEN i.status='checked_in' AND EXISTS(SELECT 1 FROM tournament_participants p WHERE p.tournament_id=t.id AND p.user_id=i.user_id AND p.status IN('forfeited','disqualified')) THEN 'revoked' WHEN i.status='invited' AND now()>(t.qualification_rules->>'acceptBy')::timestamptz OR i.status IN('accepted','waitlisted') AND now()>(t.qualification_rules->>'checkInDeadline')::timestamptz THEN 'expired' ELSE i.status END AS status,
      i.invited_at AS "invitedAt",i.accepted_at AS "acceptedAt",i.checked_in_at AS "checkedInAt",competition_account_eligible(i.user_id) AS eligible
      FROM tournament_invitations i JOIN tournaments t ON t.id=i.tournament_id JOIN users u ON u.id=i.user_id WHERE i.tournament_id=$1 ORDER BY i.invited_at,i.user_id LIMIT 101 OFFSET $2`,[request.tournamentId,rosterOffset]);
    var counts=nk.sqlQuery(`SELECT count(*) FILTER(WHERE admission_source='invitation')::integer AS invited,count(*) FILTER(WHERE admission_source='public')::integer AS public FROM tournament_participants WHERE tournament_id=$1 AND status IN('registered','checked_in','active','eliminated','winner')`,[request.tournamentId]);
    var rosterRows=Array.isArray(rows)?rows:[];
    var totals=nk.sqlQuery('SELECT count(*)::integer AS count FROM tournament_invitations WHERE tournament_id=$1',[request.tournamentId]);
    return JSON.stringify({invitations:rosterRows.slice(0,100),hasMore:rosterRows.length>100&&rosterOffset<100000,total:Array.isArray(totals)&&totals.length?Number(totals[0].count):0,reservedSlots:Number(rules.reservedSlots),publicSlots:Number(event.bracket_size)-Number(rules.reservedSlots),registered:Array.isArray(counts)&&counts.length?counts[0]:{invited:0,public:0},acceptBy:rules.acceptBy,checkInDeadline:rules.checkInDeadline,
      editable:rules.source!=='season_final'&&['upcoming','registration'].indexOf(event.status)>=0&&!event.bracket_frozen&&Date.now()<=Date.parse(rules.acceptBy)});
  }
  var min=request.minMmr===undefined || request.minMmr===''?null:Number(request.minMmr),max=request.maxMmr===undefined || request.maxMmr===''?null:Number(request.maxMmr);
  var days=request.activityDays===undefined || request.activityDays===''?null:Number(request.activityDays);
  if((min!==null&&(!Number.isInteger(min)||min<0||min>10000)) || (max!==null&&(!Number.isInteger(max)||max<0||max>10000)) || (min!==null&&max!==null&&min>max) || (days!==null&&(!Number.isInteger(days)||days<1||days>365))) throw new Error('Invalid rating or activity filter');
  var offset=Math.max(0,Math.min(100000,Math.floor(Number(request.offset)||0))),limit=100;
  var search=String(request.search || '').trim().replace(/^@/,'').slice(0,100).replace(/[\\%_]/g,'\\$&');
  if(/^[0-9a-f-]{36}$/i.test(search))search=search.toLowerCase();
  var candidates=nk.sqlQuery(`WITH candidates AS (
    SELECT u.id AS "userId",coalesce(nullif(u.display_name,''),u.username) AS "displayName",u.username,u.avatar_url AS "avatarUrl",
      CASE WHEN competition_number(r.value->'mmr') BETWEEN 0 AND 10000 AND competition_number(r.value->'mmr')=trunc(competition_number(r.value->'mmr')) THEN competition_number(r.value->'mmr')::integer END AS mmr,
      CASE WHEN competition_number(r.value#>'{qualification,lastPlayedAt}') BETWEEN 1 AND 32503680000000 THEN to_timestamp(competition_number(r.value#>'{qualification,lastPlayedAt}')::double precision/1000) END AS "lastPlayedAt",
      competition_account_eligible(u.id) AS eligible,
      CASE WHEN u.disable_time IS DISTINCT FROM to_timestamp(0) THEN 'disabled'
        WHEN coalesce(u.metadata->>'isBot','false')='true' OR coalesce(u.metadata->>'is_bot','false')='true' THEN 'bot'
        WHEN EXISTS(SELECT 1 FROM user_bans b WHERE b.user_id=u.id AND b.is_active AND (b.is_permanent OR b.expires_at IS NULL OR b.expires_at>now())) THEN 'banned' END AS "eligibilityReason",i.status AS "invitationStatus",p.id IS NOT NULL AS registered
    FROM users u LEFT JOIN storage s ON s.user_id=u.id AND s.collection='player_data' AND s.key=CASE WHEN $2='topic' THEN 'category_mmr' ELSE 'global_mmr' END
    CROSS JOIN LATERAL (SELECT CASE WHEN $2='topic' THEN s.value->$3 ELSE s.value END AS value) r
    LEFT JOIN tournament_invitations i ON i.tournament_id=$1 AND i.user_id=u.id
    LEFT JOIN tournament_participants p ON p.tournament_id=$1 AND p.user_id=u.id AND p.status IN('registered','checked_in','active')
    WHERE u.id<>'00000000-0000-0000-0000-000000000000' AND ($4='' OR u.username ILIKE '%'||$4||'%' OR u.display_name ILIKE '%'||$4||'%' OR u.id::text=$4)
  ) SELECT * FROM candidates WHERE ($5::integer IS NULL OR mmr>=$5) AND ($6::integer IS NULL OR mmr<=$6) AND ($7::integer IS NULL OR "lastPlayedAt">=now()-($7::text||' days')::interval)
    ORDER BY mmr DESC NULLS LAST,"userId" LIMIT $8 OFFSET $9`,[request.tournamentId,event.rating_source,event.rating_topic,search,min,max,days,limit+1,offset]);
  var values=Array.isArray(candidates)?candidates:[];
  return JSON.stringify({candidates:values.slice(0,limit),hasMore:values.length>limit&&offset<100000,offset,ratingSource:event.rating_source,ratingTopic:event.rating_topic || null});
}
