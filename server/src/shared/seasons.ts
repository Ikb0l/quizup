import { seasonCosmeticByAsset } from './season-cosmetics';
/** The versioned public season contract. Pure data and validation only. */
export type SeasonState = 'draft' | 'scheduled' | 'active' | 'settling' | 'finalized' | 'archived' | 'cancelled';
export type SeasonLocalized = { en: string; uz: string };
export type SeasonScope = 'global' | 'topic';
export type SeasonEligibility = 'eligible' | 'review' | 'disqualified' | 'excluded';
export type SeasonDeliveryState = 'pending' | 'running' | 'complete' | 'review';
export interface SeasonTopic { id: string; key: string; label: SeasonLocalized; revision: number }
export interface SeasonRank { id: string; minimumRating: number; label: SeasonLocalized; asset: string }
export interface SeasonRewardDefinition {
  id: string; version: number; kind: 'title' | 'frame' | 'cover'; name: SeasonLocalized;
  description: SeasonLocalized; asset: string | null;
}
export interface SeasonRewardRule {
  id: string; family: string; basis: 'participation' | 'earned_tier' | 'placement';
  rewardId: string; minimumGames?: number; minimumOpponents?: number;
  minimumRating?: number; maximumPlace?: number;
}
export interface SeasonRules {
  schemaVersion: 1; name: SeasonLocalized; description: SeasonLocalized;
  startsAtMs: number; endsAtMs: number; timezone: string; predecessorId: string | null;
  activationToleranceMs: number; maxMatchDurationMs: number;
  scope: SeasonScope; topicId: string | null; topics: SeasonTopic[]; mode: 'human_ranked';
  seed: { mode: 'carry' | 'soft'; base: number; floor: number; ceiling: number; carryBps: number };
  scoring: { version: 'season_fixed_delta_v1'; magnitude: number };
  qualification: { games: number; opponents: number; minimumQuestions: number; answerCompletionBps: number };
  pairDailyCap: number; ranks: SeasonRank[]; minimumPlacementField: number;
  tiePolicy: 'shared_rank_expand'; cancellationPolicy: 'no_competitive_rewards';
  reviewPolicy: 'hold_until_resolved'; rewards: SeasonRewardDefinition[]; rewardRules: SeasonRewardRule[];
  notifications: { start: boolean; results: boolean; rewards: boolean };
}
export interface SeasonContext {
  schemaVersion: 1; seasonId: string; admissionId: string; rulesRevision: number; rulesHash: string;
  scope: SeasonScope; topicId: string; admittedAtMs: number; completionDeadlineMs: number;
  rated: boolean; exclusionReason: string | null;
}
export interface SeasonNotice { code: string; message: SeasonLocalized; createdAtMs: number }
export interface SeasonStanding {
  championshipOrder?: number | null; championshipSelection?: 'provisional' | 'frozen' | null; championshipTier?: 'top8' | 'top32' | 'selected' | null;
  userId: string; displayName: string; avatarUrl: string; place: number | null;
  rating: number; earnedPeakRating: number | null; gamesPlayed: number; ratedGames: number;
  qualifyingGames: number; distinctOpponents: number; eligibility: SeasonEligibility;
  qualified: boolean; revision: number;
}
export interface SeasonQualification {
  games: number; requiredGames: number; opponents: number; requiredOpponents: number;
  qualified: boolean; eligibility: SeasonEligibility; qualifiedAtMs: number | null;
}
export interface SeasonSummary {
  id: string; seasonId: string; seasonNumber: number; schemaVersion: 1; name: SeasonLocalized;
  state: SeasonState; revision: number; rulesRevision: number; presentationRevision: number;
  rulesHash: string | null; admissionsPaused: boolean; scheduledStartsAtMs: number;
  actualStartsAtMs: number | null; endsAtMs: number; settlesByMs: number; timezone: string;
  scope: SeasonScope; topicId: string | null; participants: number; qualifiedPlayers: number;
  pendingResults: number; openCases: number; delivery: SeasonDeliveryState;
  outcomeRevision: number; cancellationReason: string | null;
}
export interface SeasonOverview {
  schemaVersion: 1; available: boolean; serverNowMs: number; seasonId: string | null;
  season: SeasonSummary | null; rules: SeasonRules | null; rulesRevision: number;
  presentationRevision: number; state: SeasonState | 'unavailable'; admissionsPaused: boolean;
  scheduledStartsAtMs: number | null; actualStartsAtMs: number | null; endsAtMs: number | null;
  settlesByMs: number | null; qualification: SeasonQualification | null; ownStanding: SeasonStanding | null;
  boardSnapshotId: string | null; boardExpiresAtMs: number | null; placePending: boolean;
  nextGoal: { kind: 'games' | 'opponents' | 'qualified' | 'review'; current: number; target: number } | null;
  delivery: SeasonDeliveryState | null; notices: SeasonNotice[];
  capabilities: { standings: boolean; history: boolean; rewards: boolean; play: boolean };
}
export interface SeasonStandingsPage {
  schemaVersion: 1; seasonId: string; snapshotId: string; evidenceRevision: number;
  createdAtMs: number; expiresAtMs: number | null; serverNowMs: number; total: number;
  rows: SeasonStanding[]; ownStanding: SeasonStanding | null; nextCursor: string | null;
  refreshRequired: boolean; final: boolean;
}
export interface SeasonReward {
  instanceId: string; entitlementId: string | null; seasonId: string; definition: SeasonRewardDefinition; rule: SeasonRewardRule;
  state: 'locked' | 'pending' | 'granted' | 'revoked' | 'review'; receiptId: string | null;
  grantedAtMs: number | null; acknowledgedAtMs: number | null; equipped: boolean;
}
export interface SeasonRewardsResponse { schemaVersion: 1; seasonId: string; serverNowMs: number; rewards: SeasonReward[] }
export interface SeasonRewardReveal {
  receiptId: string; instanceId: string; seasonId: string; seasonNumber: number;
  definition: SeasonRewardDefinition; state: 'granted'; grantedAtMs: number;
}
export interface SeasonRewardRevealsResponse { schemaVersion: 1; serverNowMs: number; items: SeasonRewardReveal[]; hasMore: boolean }
export interface SeasonOutcome {
  seasonId: string; seasonNumber: number; name: SeasonLocalized; revision: number; rulesHash: string;
  publishedAtMs: number; qualifiedField: number; correctionNotice: string | null;
  ownStanding: SeasonStanding | null; delivery: SeasonDeliveryState;
}
export interface SeasonHistoryPage { schemaVersion: 1; results: SeasonOutcome[]; nextCursor: string | null; serverNowMs: number }
export interface SeasonValidationIssue { code: string; path: string; message: string; severity: 'blocking' | 'warning' }
export interface SeasonValidation {
  valid: boolean; issues: SeasonValidationIssue[]; checkedAtMs: number; rulesHash: string;
  dependencyHash: string; ready: boolean;
}
export interface SeasonPreview {
  seasonId: string; revision: number; rules: SeasonRules; validation: SeasonValidation;
  previewId: string; generatedAtMs: number; expiresAtMs: number;
  sample: { accounts: number; activeAccounts: number; windowDays: number; estimate: true };
  seeds: { source: number; seed: number }[];
  scenarios: { id: string; label: string; rating: number; qualified: boolean; place: number | null; rewardIds: string[] }[];
}
export interface SeasonAdminDetail {
  schemaVersion: 1; season: SeasonSummary; rules: SeasonRules; validation: SeasonValidation | null;
  latestPreview: SeasonPreview | null; serverNowMs: number; metrics: SeasonMetrics;
}
export interface SeasonMetrics {
  admissions: number; unresolvedAdmissions: number; capturedResults: number; appliedResults: number;
  pendingResults: number; reviewResults: number; oldestPendingAtMs: number | null;
  entitlements: number; granted: number; revoked: number; pendingDelivery: number;
  openCases: number; ledgerMismatches: number; workerHeartbeatAtMs: number | null;
  blockers: string[];
}
export type SeasonOperation = 'pause' | 'resume' | 'cancel' | 'reschedule' | 'presentation' | 'finalize' | 'archive' | 'reconcile' | 'retry_awards' | 'correct_outcome';
export interface SeasonMutationRequest { operationId: string; seasonId: string; expectedRevision: number; reason?: string }
export interface SeasonOperationRequest extends SeasonMutationRequest {
  operation: SeasonOperation; startsAtMs?: number; endsAtMs?: number;
  name?: SeasonLocalized; description?: SeasonLocalized; entitlementId?: string; correctionPreviewId?: string;
}
export interface SeasonCase {
  id: string; seasonId: string; userId: string | null; matchId: string | null;
  state: 'open' | 'released' | 'disqualified' | 'excluded'; reason: string;
  evidence: string[]; createdAtMs: number; resolvedAtMs: number | null; decisionReason: string | null;
}
export interface SeasonJob {
  id: string; seasonId: string | null; kind: string; state: string; generation: number;
  attempts: number; leaseOwner: string | null; leaseExpiresAtMs: number | null;
  nextAttemptAtMs: number; checkpoint: number; error: string | null; updatedAtMs: number;
}
export interface SeasonAudit { id: number; seasonId: string; operationId: string; actorId: string | null; action: string; reason: string | null; createdAtMs: number; before: unknown; after: unknown }
export interface SeasonParticipantDetail {
  seasonId: string; userId: string; entry: SeasonStanding | null;
  seed: { sourceRating: number; seedRating: number; capturedAtMs: number } | null;
  results: SeasonParticipantResult[]; nextResultsCursor: string | null; rewards: SeasonReward[]; cases: SeasonCase[];
}
export const SEASON_KNOWN_ASSETS = [
  '/assets/progression/coral_outline.svg','/assets/progression/laurel.svg',
  '/assets/progression/scholar.svg','/assets/progression/centennial.svg',
  '/assets/progression/constellation.svg','/assets/progression/open_library.svg','/assets/progression/night_library.svg',
] as const;
export function isSeasonCosmeticAsset(kind: SeasonRewardDefinition['kind'], asset: string | null): boolean {
  const installed = seasonCosmeticByAsset(asset);
  if (installed) return installed.kind === kind;
  if (kind === 'title') return asset === null;
  if (!asset || !(SEASON_KNOWN_ASSETS as readonly string[]).includes(asset)) return false;
  const cover = /library|constellation/.test(asset);
  return kind === 'cover' ? cover : !cover;
}
/** Rank emblems are presentation assets, separate from equipable cosmetics. */
export const SEASON_RANK_ASSETS = [
  '/assets/ranks/bronze.webp', '/assets/ranks/silver.webp', '/assets/ranks/gold.webp',
  '/assets/ranks/platinum.webp', '/assets/ranks/diamond.webp', '/assets/ranks/master.webp', '/assets/ranks/grandmaster.webp',
] as const;
export function seasonSeedRating(rating: number, seed: SeasonRules['seed']): number {
  var raw = seed.mode === 'carry' ? rating : seed.base + Math.trunc((rating-seed.base)*seed.carryBps/10000);
  return Math.max(seed.floor,Math.min(seed.ceiling,raw));
}
export function seasonRatingAfter(rating: number, outcome: 'win'|'loss'|'draw', rules: SeasonRules): number {
  return Math.max(rules.seed.floor,Math.min(rules.seed.ceiling,rating+(outcome==='win'?rules.scoring.magnitude:outcome==='loss'?-rules.scoring.magnitude:0)));
}
function plain(value: unknown, max: number): boolean { return typeof value==='string' && value.trim().length>0 && value.length<=max && !/[<>\u0000-\u001f]/.test(value); }
export function validateSeasonRules(value: unknown): SeasonValidationIssue[] {
  var issues: SeasonValidationIssue[]=[];
  function fail(path:string,message:string):void { issues.push({code:'invalid_rule',path: path,message:message,severity:'blocking'}); }
  function object(v:any,path:string,keys:string[]):boolean {
    if(!v || typeof v!=='object' || Array.isArray(v)){fail(path,'Expected an object');return false;}
    Object.keys(v).forEach(function(k){if(keys.indexOf(k)<0)fail(path+'.'+k,'Unsupported field');});return true;
  }
  function integer(v:any,path:string,min:number,max:number):void {if(!Number.isSafeInteger(v)||v<min||v>max)fail(path,'Expected integer '+min+'–'+max);}
  function localized(v:any,path:string,max:number):void {if(object(v,path,['en','uz']))['en','uz'].forEach(function(k){if(!plain(v[k],max))fail(path+'.'+k,'Required plain text, at most '+max+' characters');});}
  var r=value as SeasonRules;
  if(!object(r,'rules',['schemaVersion','name','description','startsAtMs','endsAtMs','timezone','predecessorId','activationToleranceMs','maxMatchDurationMs','scope','topicId','topics','mode','seed','scoring','qualification','pairDailyCap','ranks','minimumPlacementField','tiePolicy','cancellationPolicy','reviewPolicy','rewards','rewardRules','notifications']))return issues;
  if(r.schemaVersion!==1)fail('schemaVersion','Unsupported schema');
  localized(r.name,'name',100);localized(r.description,'description',2000);
  integer(r.startsAtMs,'startsAtMs',1,8640000000000000);integer(r.endsAtMs,'endsAtMs',1,8640000000000000);
  if(r.endsAtMs-r.startsAtMs<7*86400000||r.endsAtMs-r.startsAtMs>90*86400000)fail('endsAtMs','Duration must be 7–90 days');
  if(typeof r.timezone!=='string'||r.timezone.length>100||!/^([A-Za-z_]+\/)*[A-Za-z_+\-0-9]+$/.test(r.timezone))fail('timezone','Invalid IANA timezone');
  if(r.predecessorId!==null&&(typeof r.predecessorId!=='string'||!/^[0-9a-f-]{36}$/i.test(r.predecessorId)))fail('predecessorId','Invalid season ID');
  integer(r.activationToleranceMs,'activationToleranceMs',0,900000);integer(r.maxMatchDurationMs,'maxMatchDurationMs',60000,7200000);
  if(r.scope!=='global'&&r.scope!=='topic')fail('scope','Unsupported scope');
  if(r.mode!=='human_ranked')fail('mode','Only automatic two-human ranked matches are supported');
  if(r.scope==='global'&&r.topicId!==null||r.scope==='topic'&&(!r.topicId||!Array.isArray(r.topics)||r.topics.length!==1||r.topics[0].id!==r.topicId))fail('topicId','Scope and selected topics must agree');
  if(!Array.isArray(r.topics)||r.topics.length<1||r.topics.length>100)fail('topics','Select 1–100 eligible topics');
  else {var topicIds:string[]=[];r.topics.forEach(function(t,i){if(!object(t,'topics.'+i,['id','key','label','revision']))return;if(!/^[0-9a-f-]{36}$/i.test(t.id)||topicIds.indexOf(t.id)>=0)fail('topics.'+i+'.id','Invalid or duplicate topic');topicIds.push(t.id);if(!plain(t.key,100))fail('topics.'+i+'.key','Invalid topic key');localized(t.label,'topics.'+i+'.label',150);integer(t.revision,'topics.'+i+'.revision',0,Number.MAX_SAFE_INTEGER);});}
  if(object(r.seed,'seed',['mode','base','floor','ceiling','carryBps'])){if(r.seed.mode!=='carry'&&r.seed.mode!=='soft')fail('seed.mode','Unsupported seed');['base','floor','ceiling'].forEach(function(k){integer((r.seed as any)[k],'seed.'+k,0,10000);});integer(r.seed.carryBps,'seed.carryBps',0,10000);if(r.seed.floor>r.seed.base||r.seed.base>r.seed.ceiling)fail('seed','floor ≤ base ≤ ceiling required');}
  if(object(r.scoring,'scoring',['version','magnitude'])){if(r.scoring.version!=='season_fixed_delta_v1')fail('scoring.version','Unsupported formula');integer(r.scoring.magnitude,'scoring.magnitude',1,100);}
  if(object(r.qualification,'qualification',['games','opponents','minimumQuestions','answerCompletionBps'])){integer(r.qualification.games,'qualification.games',1,200);integer(r.qualification.opponents,'qualification.opponents',1,20);integer(r.qualification.minimumQuestions,'qualification.minimumQuestions',1,100);integer(r.qualification.answerCompletionBps,'qualification.answerCompletionBps',1,10000);if(r.qualification.opponents>r.qualification.games)fail('qualification.opponents','Cannot exceed games');}
  integer(r.pairDailyCap,'pairDailyCap',1,10);integer(r.minimumPlacementField,'minimumPlacementField',2,1000);
  if(r.tiePolicy!=='shared_rank_expand')fail('tiePolicy','Only shared places with expanded ties are supported');
  if(r.cancellationPolicy!=='no_competitive_rewards')fail('cancellationPolicy','Unsupported cancellation policy');
  if(r.reviewPolicy!=='hold_until_resolved')fail('reviewPolicy','Unsupported review policy');
  if(!Array.isArray(r.ranks)||r.ranks.length<1||r.ranks.length>20)fail('ranks','Select 1–20 ranks');
  else{var previous=-1,rankIds:string[]=[];r.ranks.forEach(function(t,i){if(!object(t,'ranks.'+i,['id','minimumRating','label','asset']))return;if(!plain(t.id,64)||rankIds.indexOf(t.id)>=0)fail('ranks.'+i+'.id','Invalid or duplicate rank');rankIds.push(t.id);integer(t.minimumRating,'ranks.'+i+'.minimumRating',r.seed?.floor??0,r.seed?.ceiling??10000);if(t.minimumRating<=previous)fail('ranks.'+i,'Ranks must strictly increase');previous=t.minimumRating;localized(t.label,'ranks.'+i+'.label',100);if(SEASON_KNOWN_ASSETS.indexOf(t.asset as any)<0&&SEASON_RANK_ASSETS.indexOf(t.asset as any)<0)fail('ranks.'+i+'.asset','Select installed rank artwork');});if(r.ranks[0]?.minimumRating!==r.seed?.floor)fail('ranks.0.minimumRating','Lowest rank must cover floor');}
  var rewardIds:string[]=[];
  if(!Array.isArray(r.rewards)||r.rewards.length>100)fail('rewards','At most 100 cosmetics');
  else r.rewards.forEach(function(t,i){if(!object(t,'rewards.'+i,['id','version','kind','name','description','asset']))return;if(!/^[a-z0-9_\-]{1,64}$/.test(t.id)||rewardIds.indexOf(t.id)>=0)fail('rewards.'+i+'.id','Invalid or duplicate reward');rewardIds.push(t.id);integer(t.version,'rewards.'+i+'.version',1,100000);if(['title','frame','cover'].indexOf(t.kind)<0)fail('rewards.'+i+'.kind','Unsupported cosmetic kind');localized(t.name,'rewards.'+i+'.name',100);localized(t.description,'rewards.'+i+'.description',500);if(!isSeasonCosmeticAsset(t.kind,t.asset))fail('rewards.'+i+'.asset','Select installed artwork matching the cosmetic type');});
  if(!Array.isArray(r.rewardRules)||r.rewardRules.length>100)fail('rewardRules','At most 100 reward rules');
  else{var ruleIds:string[]=[];r.rewardRules.forEach(function(t,i){var p='rewardRules.'+i;if(!object(t,p,['id','family','basis','rewardId','minimumGames','minimumOpponents','minimumRating','maximumPlace']))return;if(!/^[a-z0-9_\-]{1,64}$/.test(t.id)||ruleIds.indexOf(t.id)>=0)fail(p+'.id','Invalid or duplicate rule');ruleIds.push(t.id);if(!plain(t.family,64))fail(p+'.family','Required exclusive reward family');if(rewardIds.indexOf(t.rewardId)<0)fail(p+'.rewardId','Unknown cosmetic');if(t.basis==='participation'){integer(t.minimumGames,p+'.minimumGames',1,r.qualification?.games||200);integer(t.minimumOpponents,p+'.minimumOpponents',1,Math.min(t.minimumGames||200,r.qualification?.opponents||20));if(t.minimumRating!==undefined||t.maximumPlace!==undefined)fail(p,'Unsupported participation fields');}else if(t.basis==='earned_tier'){integer(t.minimumRating,p+'.minimumRating',r.seed?.floor??0,r.seed?.ceiling??10000);if(t.minimumGames!==undefined||t.minimumOpponents!==undefined||t.maximumPlace!==undefined)fail(p,'Unsupported tier fields');}else if(t.basis==='placement'){integer(t.maximumPlace,p+'.maximumPlace',1,100000);if(t.minimumGames!==undefined||t.minimumOpponents!==undefined||t.minimumRating!==undefined)fail(p,'Unsupported placement fields');}else fail(p+'.basis','Unsupported reward basis');});}
  if(object(r.notifications,'notifications',['start','results','rewards']))['start','results','rewards'].forEach(function(k){if(typeof (r.notifications as any)[k]!=='boolean')fail('notifications.'+k,'Expected boolean');});
  return issues;
}
export function createDefaultSeasonRules(nowMs: number = Date.now()): SeasonRules {
  var start = Math.ceil((nowMs+86400000)/3600000)*3600000;
  return {schemaVersion:1,name:{en:'New season',uz:'Yangi mavsum'},description:{en:'A ranked competition with permanent cosmetic rewards.',uz:'Doimiy bezak mukofotlari bilan reyting musobaqasi.'},startsAtMs:start,endsAtMs:start+42*86400000,timezone:'Asia/Tashkent',predecessorId:null,activationToleranceMs:900000,maxMatchDurationMs:3600000,scope:'global',topicId:null,topics:[],mode:'human_ranked',seed:{mode:'carry',base:1000,floor:0,ceiling:10000,carryBps:10000},scoring:{version:'season_fixed_delta_v1',magnitude:30},qualification:{games:20,opponents:5,minimumQuestions:3,answerCompletionBps:8000},pairDailyCap:3,ranks:[{id:'bronze',minimumRating:0,label:{en:'Bronze',uz:'Bronza'},asset:'/assets/ranks/bronze.webp'}],minimumPlacementField:10,tiePolicy:'shared_rank_expand',cancellationPolicy:'no_competitive_rewards',reviewPolicy:'hold_until_resolved',rewards:[],rewardRules:[],notifications:{start:false,results:true,rewards:true}};
}
/** Frozen match banner facts; server captures these before the first question. */
export interface SeasonMatchPublic {
  seasonId: string; admissionId: string; name: SeasonLocalized; seasonNumber: number;
  rated: boolean; exclusionReason: string | null; rulesRevision: number; rulesHash: string;
  completionDeadlineMs: number; scoringMagnitude: number; qualificationGames: number;
  qualificationOpponents: number; minimumQuestions: number; answerCompletionBps: number;
}
export interface SeasonMatchResult {
  seasonId: string; admissionId: string; matchId: string; name: SeasonLocalized; seasonNumber: number;
  status: 'pending' | 'applied' | 'ineligible' | 'review'; rated: boolean;
  exclusionReason: string | null; oldRating: number | null; newRating: number | null;
  delta: number | null; qualificationCredit: boolean | null; qualifyingGames: number | null;
  distinctOpponents: number | null; qualified: boolean | null; receiptId: string | null;
}
export interface SeasonCorrectionPreview { previewId: string; revision: number; affectedPlayers: number; grantsAdded: number; grantsRevoked: number; expiresAtMs: number }

export interface SeasonParticipantResult { matchId: string; sourceId: string | null; status: string; reason: string | null; beforeRating: number | null; afterRating: number | null; delta: number | null; qualificationCredit: boolean; completedAtMs: number | null; ordinal: number }
export interface SeasonControl {
  revision: number; admissionsEnabled: boolean; applicationEnabled: boolean; grantsEnabled: boolean;
  deliveryEnabled: boolean; uiEnabled: boolean; publicationEnabled: boolean;
  workerHeartbeatAtMs: number | null; schemaReady: boolean; publicationReady: boolean;
}
export interface SeasonControlUpdate {
  operationId: string; expectedRevision: number; reason: string;
  admissionsEnabled: boolean; applicationEnabled: boolean; grantsEnabled: boolean;
  deliveryEnabled: boolean; uiEnabled: boolean; publicationEnabled: boolean;
}
