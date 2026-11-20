import { SeasonContext } from '../../shared/seasons';
import { seasonRows, seasonSql } from './db';
export interface SeasonAdmissionInput {
  matchId: string; userIds: [string,string]; topicId: string; mode: string; timing: {
    questions:number; overtime:boolean; countdown:number; intro:number; read:number; answer:number; reveal:number; headline:number;
  };
  categoryKey?: string; ratingPolicy?: { global?: boolean; topic?: boolean; categoryPolicyVersion?: string; category?: string; [key: string]: any };
}
export function admitSeasonMatch(nk: nkruntime.Nakama,input: SeasonAdmissionInput): {context:SeasonContext|null;exclusionReason:string|null} {
  if(input.ratingPolicy && !input.ratingPolicy.global && !input.ratingPolicy.topic)return {context:null,exclusionReason:'unrated_topic'};
  var t=input.timing;
  return seasonSql(nk,`SELECT season_admit($1,$2::uuid[],$3::uuid,$4,
    season_game_duration_ms($5,$6,$7,$8,$9,$10,$11,$12),$13,$14::jsonb)::text AS result`,
    [input.matchId,input.userIds,input.topicId,input.mode,t.questions,t.overtime,t.countdown,t.intro,t.read,t.answer,t.reveal,t.headline,
     input.categoryKey||null,input.ratingPolicy?JSON.stringify(input.ratingPolicy):null]);
}
export function markSeasonMatchStarted(nk: nkruntime.Nakama,context: SeasonContext|null|undefined): void {
  if(context)nk.sqlExec('SELECT season_start_admission($1::uuid)',[context.admissionId]);
}
export function cancelSeasonMatchAdmission(nk: nkruntime.Nakama,context: SeasonContext|null|undefined,reason: string): void {
  if(context)nk.sqlExec('SELECT season_cancel_admission($1::uuid,$2)',[context.admissionId,reason]);
}
/** Uses trusted admitted stages and validated answer facts, never unused reserve questions. */
export function buildSeasonResultFacts(state:any,forcedWinnerId?:string|null,endReason?:string): any|null {
  var context:SeasonContext|null=state.seasonContext||null;if(!context)return null;
  var userIds=Object.keys(state.players||{}).filter(function(id){return !state.players[id].isBot;}).sort();
  if(userIds.length!==2)throw new Error('Season completion requires the admitted human pair');
  var played=Number.isInteger(state.questionsAsked)?state.questionsAsked:0;
  var naturalCompletion=played>0&&Number(state.revealedQuestionCount)>=(state.questions||[]).length;
  var outcome=state.lastMatchEnd||{};
  var winner=forcedWinnerId!==undefined?forcedWinnerId:outcome.winnerId;
  if(winner===undefined){var a=state.players[userIds[0]],b=state.players[userIds[1]];winner=a.score===b.score?null:a.score>b.score?userIds[0]:userIds[1];}
  var reason=endReason||outcome.reason||'completed';
  return {schemaVersion:1,seasonId:context.seasonId,admissionId:context.admissionId,rulesHash:context.rulesHash,
    matchId:state.matchId,category:state.category,winnerId:winner||null,reason:reason,
    completedAtMs:state.completedAtMs,playedQuestions:played,naturalCompletion:naturalCompletion,
    ordinaryReceiptRequired:!state.suppressMmr && !state.ratingSuppressed && ['completed','tiebreak_required','forfeit','surrender','afk'].indexOf(reason)>=0,
    ratingSuppressed:!!(state.suppressMmr||state.ratingSuppressed||outcome.ratingSuppressed),
    players:userIds.map(function(id){var seen:{[index:string]:boolean}={};var accepted=0;(state.players[id].answers||[]).forEach(function(a:any){
      var i=Number(a.questionIndex);if(!Number.isInteger(i)||i<0||i>=played||seen[i])return;
      var question=(state.questions||[])[i];
      if(question&&!a.flagged&&a.timeout!==true&&Number.isInteger(a.answerIndex)&&a.answerIndex>=0&&a.answerIndex<(question.options||[]).length){seen[i]=true;accepted++;}
    });return {userId:id,validAnswers:accepted};})};
}
export function acceptSeasonMatchCompletion(nk:nkruntime.Nakama,matchId:string,input:any,facts:any|null):void {
  nk.sqlExec('SELECT accept_season_match_completion($1,$2::jsonb,$3::jsonb)',[matchId,JSON.stringify(input),facts?JSON.stringify(facts):null]);
}
export function confirmSeasonOrdinaryReceipt(nk:nkruntime.Nakama,context:SeasonContext|null|undefined):boolean {
  if(!context)return false;
  var rows=seasonRows(nk.sqlQuery(`SELECT season_verify_ordinary_receipts(id) AS verified FROM season_result_sources WHERE admission_id=$1::uuid`,[context.admissionId]));
  return rows.length===1&&rows[0].verified===true;
}
export function processSeasonMatchResult(nk:nkruntime.Nakama,context:SeasonContext|null|undefined):boolean {
  if(!context)return false;
  var rows=seasonRows(nk.sqlQuery('SELECT season_apply_source(id) AS applied FROM season_result_sources WHERE admission_id=$1::uuid',[context.admissionId]));
  return rows.length===1&&rows[0].applied===true;
}
