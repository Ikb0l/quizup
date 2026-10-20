import { validateMatchRatingPolicy } from '../rating-policy';

export const FAIR_PLAY_VERSION = 'combined-patterns-v1';
export const FAIR_PLAY_FAMILY = 'ranked_gain_patterns';
export const FAIR_PLAY_THRESHOLDS = { windowDays: 7, forfeitWins: 3, pairWinBps: 8000,
  minimumWins: 6, gainConcentrationBps: 8000, maximumNewOpponents: 3, newAccountDays: 14 };
export const FAIR_PLAY_MAX_FACTS = 400;
const DAY = 86400000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export interface FairPlayFact {
  userId: string; matchId: string; completedAt: string; opponentId: string; opponentUsername: string;
  opponentDisplayName: string; opponentCreatedAt: string; opponentAgeDays: number;
  outcome: 'win'|'loss'|'draw'; reason: string; category: string; ratingScope: 'global'|'topic';
  actualGain: number; globalGain: number; topicGain: number; globalBefore: number; globalAfter: number;
  topicBefore: number; topicAfter: number; receiptAppliedAt: string;
}
export interface FairPlaySignal {
  key: string; label: string; count: number; threshold: number; opponentIds: string[];
  oneSidedWins: number; oneSidedGames: number; gain: number; totalPositiveGain: number; concentrationBps: number;
}
function flagged(value: any): boolean {
  return !!value && ['isBot','is_bot','isTestAccount','is_test_account','isQA'].some(function(key) {
    return value[key] === true || value[key] === 1 || (typeof value[key]==='string' && ['true','1'].indexOf(value[key].trim().toLowerCase())>=0);
  });
}
function finite(value: any): value is number { return typeof value === 'number' && Number.isFinite(value); }
function timestamp(value: any): string {
  var ms = typeof value === 'number' ? value : Date.parse(value);
  if (!Number.isFinite(ms) || ms <= 0) throw new Error('invalid_timestamp');
  return new Date(ms).toISOString();
}
// Actual paired, private storage receipts are the authoritative gain source.
// The completion payload's copied rating and mmrChanges are deliberately unused.
export function buildFairPlayFacts(matchId: string, input: any, result: any, accounts: any[], receipts: {[id:string]:any}, now=Date.now()):
 {state:'done'|'excluded'|'pending_receipts';facts:FairPlayFact[];reason:string|null} {
  if (!input || !input.state || !result) throw new Error('invalid_completion');
  var state=input.state;
  if (state.matchId && state.matchId!==matchId) throw new Error('source_identity_mismatch');
  if (state.isTournament || state.practiceMode || state.isChallenge || state.isRematch || state.botMatch
    || result.mode !== 'ranked' || ['completed','forfeit','surrender','afk','tiebreak_required'].indexOf(result.reason)<0
    || !Number.isSafeInteger(state.questionsAsked) || state.questionsAsked<1 || state.conductSuppressed) {
    return {state:'excluded',facts:[],reason:'nonordinary_or_unplayed'};
  }
  var ids=Object.keys(state.players || {});
  if(ids.length!==2 || ids.some(function(id){return !UUID.test(id) || flagged(state.players[id]);})) return {state:'excluded',facts:[],reason:'nonhuman_pair'};
  var completed=timestamp(state.completedAtMs), completedMs=Date.parse(completed);
  if(completedMs<now-FAIR_PLAY_THRESHOLDS.windowDays*DAY || completedMs>now+60000) return {state:'excluded',facts:[],reason:'outside_window'};
  var policy=validateMatchRatingPolicy(state.ratingPolicy,state.category);
  if(policy && !policy.global && !policy.topic) return {state:'excluded',facts:[],reason:'unrated'};
  if(typeof state.category!=='string' || !state.category || state.category.length>200) throw new Error('invalid_category');
  var participants=ids.map(function(id){ return accounts.find(function(a){return a.id===id;}); });
  if(participants.some(function(a){return !a || flagged(a.metadata);})) return {state:'excluded',facts:[],reason:'missing_or_excluded_account'};
  if(ids.some(function(id){return !receipts[id];})) return {state:'pending_receipts',facts:[],reason:'paired_receipts_unavailable'};
  if(result.winnerId!==null && ids.indexOf(result.winnerId)<0) throw new Error('invalid_winner');
  var facts=ids.map(function(id,index):FairPlayFact {
    var opponent=participants[1-index], r=receipts[id], other=ids[1-index];
    var expected:'win'|'loss'|'draw'=result.winnerId===null?'draw':result.winnerId===id?'win':'loss';
    if(r.updateFailed!==false || r.opponentId!==other || r.category!==state.category || r.result!==expected
      || ![r.oldMmr,r.newMmr,r.change,r.globalOldMmr,r.globalNewMmr,r.globalChange].every(finite)
      || r.change!==r.newMmr-r.oldMmr || r.globalChange!==r.globalNewMmr-r.globalOldMmr) throw new Error('invalid_rating_receipt');
    var receiptPolicy=validateMatchRatingPolicy(r.ratingPolicy,state.category);
    if(!!receiptPolicy!==!!policy || (policy && receiptPolicy && Object.keys(policy).some(function(key){
      return (policy as any)[key] !== (receiptPolicy as any)[key];
    }))) throw new Error('receipt_policy_mismatch');
    var global=!policy || policy.global, topic=!policy || policy.topic;
    if((!global && r.globalChange!==0) || (!topic && r.change!==0)
      || (expected==='win' && (r.change<0 || r.globalChange<0))
      || (expected==='loss' && (r.change>0 || r.globalChange>0))
      || (expected==='draw' && (r.change!==0 || r.globalChange!==0))) throw new Error('receipt_outcome_mismatch');
    var created=timestamp(opponent.create_time || opponent.createdAt);
    return {userId:id,matchId:matchId,completedAt:completed,opponentId:other,
      opponentUsername:opponent.username || '',opponentDisplayName:opponent.display_name || opponent.username || 'Player',
      opponentCreatedAt:created,opponentAgeDays:(completedMs-Date.parse(created))/DAY,
      outcome:expected,reason:result.reason,category:state.category,ratingScope:global?'global':'topic',
      actualGain:global?r.globalChange:r.change,globalGain:r.globalChange,topicGain:r.change,
      globalBefore:r.globalOldMmr,globalAfter:r.globalNewMmr,topicBefore:r.oldMmr,topicAfter:r.newMmr,
      receiptAppliedAt:timestamp(r.appliedAt)};
  });
  if(facts.some(function(f){return f.opponentAgeDays<0;})) throw new Error('account_created_after_match');
  return {state:'done',facts:facts,reason:null};
}
export function detectFairPlay(facts:FairPlayFact[],now=Date.now(),truncated=false,includeCounterevidence=false):any|null {
  if(truncated) return null; // A partial denominator must never create a flag.
  var recent=facts.filter(function(f){return Date.parse(f.completedAt)>=now-7*DAY && Date.parse(f.completedAt)<=now;})
    .sort(function(a,b){return a.completedAt.localeCompare(b.completedAt) || a.matchId.localeCompare(b.matchId);});
  var pairs:{[id:string]:FairPlayFact[]}={};
  recent.forEach(function(f){(pairs[f.opponentId] || (pairs[f.opponentId]=[])).push(f);});
  var signals:FairPlaySignal[]=[],sources:{[id:string]:boolean}={};
  var totalGain=recent.reduce(function(sum,f){return sum+Math.max(0,f.actualGain);},0);
  Object.keys(pairs).sort().forEach(function(id){
    var rows=pairs[id],wins=rows.filter(function(f){return f.outcome==='win';});
    var forfeit=wins.filter(function(f){return ['forfeit','surrender','afk'].indexOf(f.reason)>=0 && f.actualGain>0;});
    if(forfeit.length>=FAIR_PLAY_THRESHOLDS.forfeitWins && wins.length*10000>=rows.length*FAIR_PLAY_THRESHOLDS.pairWinBps){
      forfeit.forEach(function(f){sources[f.matchId]=true;});
      signals.push({key:'repeated_forfeit_gains',label:'Repeated forfeit gains against a one-sided opponent',count:forfeit.length,
        threshold:FAIR_PLAY_THRESHOLDS.forfeitWins,opponentIds:[id],oneSidedWins:wins.length,oneSidedGames:rows.length,
        gain:forfeit.reduce(function(n,f){return n+f.actualGain;},0),totalPositiveGain:totalGain,
        concentrationBps:totalGain?Math.floor(forfeit.reduce(function(n,f){return n+f.actualGain;},0)*10000/totalGain):0});
    }
  });
  // Rank the gain contribution of new opponents. All outcomes in each selected
  // pair count toward the denominator, including draws and clamped zero wins.
  var candidates=Object.keys(pairs).map(function(id){
    var rows=pairs[id],wins=rows.filter(function(f){return f.outcome==='win';});
    var newWins=wins.filter(function(f){return f.actualGain>0 && f.opponentAgeDays<=FAIR_PLAY_THRESHOLDS.newAccountDays;});
    return {id:id,rows:rows,wins:wins,newWins:newWins,gain:newWins.reduce(function(n,f){return n+f.actualGain;},0)};
  }).filter(function(p){return p.gain>0 && p.wins.length*10000>=p.rows.length*FAIR_PLAY_THRESHOLDS.pairWinBps;})
    .sort(function(a,b){return b.gain-a.gain || a.id.localeCompare(b.id);}).slice(0,FAIR_PLAY_THRESHOLDS.maximumNewOpponents);
  var concentrationGain=candidates.reduce(function(n,p){return n+p.gain;},0);
  var concentrationWins=candidates.reduce(function(n,p){return n+p.newWins.length;},0);
  if(concentrationWins>=FAIR_PLAY_THRESHOLDS.minimumWins && totalGain>0
    && concentrationGain*10000>=totalGain*FAIR_PLAY_THRESHOLDS.gainConcentrationBps){
    candidates.forEach(function(p){p.newWins.forEach(function(f){sources[f.matchId]=true;});});
    signals.push({key:'new_opponent_gain_concentration',label:'Positive gains concentrated in new, one-sided opponents',count:concentrationWins,
      threshold:FAIR_PLAY_THRESHOLDS.minimumWins,opponentIds:candidates.map(function(p){return p.id;}),
      oneSidedWins:candidates.reduce(function(n,p){return n+p.wins.length;},0),oneSidedGames:candidates.reduce(function(n,p){return n+p.rows.length;},0),
      gain:concentrationGain,totalPositiveGain:totalGain,concentrationBps:Math.floor(concentrationGain*10000/totalGain)});
  }
  if(!signals.length && !includeCounterevidence) return null;
  return {detectorVersion:FAIR_PLAY_VERSION,windowStart:new Date(now-7*DAY).toISOString(),windowEnd:recent.length?recent[recent.length-1].completedAt:new Date(now).toISOString(),
    generatedAt:new Date(now).toISOString(),thresholds:FAIR_PLAY_THRESHOLDS,signals:signals,matches:recent,
    truncated:false,limitations:['Signals request human review and have no gameplay effect.','Opponent availability is unknown. A small pool or a new account alone does not establish misconduct.',
      'Accuracy, device identity and IP addresses are not detector inputs.'],sourceMatchIds:Object.keys(sources).sort(),
    reasonSummary:signals.length?signals.map(function(s){return s.label;}).join('; '):'Previously flagged pattern; updated evidence no longer meets thresholds'};
}
