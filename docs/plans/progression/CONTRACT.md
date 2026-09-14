# Progression implementation contract

The implementation follows PLAN.md. These wire names are shared by the backend, player UI and administration work. Changes must be communicated to the integration owner and other affected agent before being applied.

## Ownership

- Backend agent: migrations 060–062, `server/src/main/progression/{catalogue,contracts,service,rules}.ts`, atomic SQL accounting/correction and backend-specific tests. Provide read/service helpers used by root RPCs.
- Player UI agent: all client progression work, client integration, assets, translations and tests. Own client files; root will request changes instead of editing concurrently.
- Admin agent: all admin progression work, `server/src/main/progression/admin.ts`, admin capability additions in `server/src/main/admin.ts`, admin tests. No other runtime integration files.
- Root: player-facing RPCs, source construction and runtime/game/archive/tournament hooks, startup registration/cleanup, recovery/notifications, isolated integration tests, compose/operations and final reconciliation.

Existing uncommitted quality/beta edits must be preserved. Only the dedicated beta stack at API 7360 / PostgreSQL 5443 belongs to this work; other running stacks belong to other checkouts/apps. No agents may start/stop containers or deploy. No additional subagents.

## Common wire data

All objects use camelCase. Timestamps with `Ms` suffix are integer UTC milliseconds; date/reset strings are ISO UTC. IDs are stable strings. Localized catalogue text uses `{en: string, uz: string}`. Every list returns `{items, nextCursor: string|null}`. Catalogues are small and unpaginated.

`LevelProgress`: `{xp:number, level:number, levelStartXp:number, nextLevelXp:number|null, xpIntoLevel:number, xpRemaining:number, maxLevel:number}`.

`Catalogue`: `{schemaVersion:1, version:string, rulesVersion:string, hash:string, enabled:boolean, startsAt:string|null, rules:{attemptXp:number,correctXp:number,completionPerQuestion:number,completionQuestionCap:number,winXp:number,dailyXp:number,secondaryMultiplier:number,dailyCap:number,secondaryDailyCap:number}, overallThresholds:number[],topicThresholds:number[], achievements:AchievementDefinition[], rewards:RewardDefinition[], milestones:Milestone[]}`. Threshold arrays start with level 1's zero at index 0.

`AchievementDefinition`: `{id:string,family:string,threshold:number,name:LocalizedText,description:LocalizedText,icon:string,rewardIds:string[]}`. Thirty individual definitions per plan. `RewardDefinition`: `{id:string,kind:'title'|'frame'|'cover',name:LocalizedText,description:LocalizedText,asset:string|null,requirement:LocalizedText,topicLevel?:number}`. Topic title template IDs: `topic_explorer`, `topic_enthusiast`, `topic_veteran`, `topic_trailblazer`.

`Milestone`: `{level:number,scope:'overall'|'topic',rewardIds:string[]}`.

`AchievementItem`: definition fields plus `{progress:number,earned:boolean,earnedAt:string|null,featured:boolean}`.

`RewardItem`: definition fields plus `{instanceId:string,owned:boolean,equipped:boolean,topicId:string|null,topicName:string|null}`. `instanceId` is the selection ID; default global rewards can use their definition ID, topic instances use `definitionId:topicUuid`. Empty selection is `null`.

`TopicProgress`: `{topicId:string,revision:number,categoryKey:string|null,name:string,archived:boolean,progress:LevelProgress,lastActivityAt:string|null}`.

`ProgressionSelections`: `{titleId:string|null,frameId:string|null,coverId:string|null,showcaseIds:string[]}`.

`ProgressionPreferences`: `{showPublicProgression:boolean,topicProgressVisibility:'private'|'friends'|'public',achievementCollectionVisibility:'private'|'friends'|'public',celebrationsEnabled:boolean,achievementNotifications:boolean}`.

`OwnerSnapshot`: `{schemaVersion:1,enabled:boolean,status:'disabled'|'ready'|'pending'|'review_required',epochId:string,revision:number,startedAt:string|null,overall:LevelProgress,selections:ProgressionSelections,preferences:ProgressionPreferences,counters:Record<string,number>,pendingCount:number,unseenCount:number,daily:{earned:number,cap:number,secondaryEarned:number,secondaryCap:number,bonusGranted:boolean,resetsAt:string},nextMilestone:Milestone|null,featured:AchievementItem[]}`.

`Receipt`: `{schemaVersion:1,sourceId:string|null,matchId:string|null,status:'disabled'|'unconfirmed'|'pending'|'applied'|'ineligible'|'review_required',reason:string|null,rulesVersion:string,catalogueVersion:string,revision:number,completedAt:string|null,overall:{xpBefore:number,xpAfter:number,delta:number,levelBefore:number,levelAfter:number,levelStartXp:number,nextLevelXp:number|null,xpRemaining:number},components:{key:string,requested:number,granted:number}[],topics:{topicId:string,name:string,delta:number,xpAfter:number,levelAfter:number}[],unlocks:{kind:'title'|'frame'|'cover'|'achievement',id:string}[],limitations:string[],correctionSourceId?:string|null,acknowledged?:boolean}`. Pending/unconfirmed responses may omit award fields; client must not read them until applied/ineligible.

`PublicProgression`: `{enabled:boolean,visible:boolean,userId:string,revision:number,overall:LevelProgress|null,title:RewardItem|null,frame:RewardItem|null,cover:RewardItem|null,featured:AchievementItem[],canViewTopics:boolean,canViewAchievements:boolean,topics?:TopicProgress[],achievements?:AchievementItem[]}`. Private account details never appear in this response.

## Player RPCs

- `get_progression_catalog({}) -> Catalogue`
- `get_my_progression({}) -> OwnerSnapshot`
- `export_my_progression({}) -> {schemaVersion:1,exportedAt,profile:OwnerSnapshot,topics:TopicProgress[],achievements:AchievementItem[],rewards:RewardItem[]}` (private owner export)
- `get_my_topic_progression({topicIds?:string[],cursor?:string,limit?:number,includeArchived?:boolean}) -> {items:TopicProgress[],nextCursor}`
- `list_my_achievements({filter?:'all'|'earned'|'progress',family?:string,cursor?:string,limit?:number}) -> {items:AchievementItem[],nextCursor,total:number,earnedCount:number}`
- `list_my_rewards({kind?:'title'|'frame'|'cover',ownedOnly?:boolean,cursor?:string,limit?:number}) -> {items:RewardItem[],nextCursor}`
- `get_progression_receipt({matchId?:string,sourceId?:string}) -> Receipt`
- `list_progression_receipts({cursor?:string,limit?:number,mode?:string,topicId?:string}) -> {items:Receipt[],nextCursor}`
- `get_player_progression({userId:string,section?:'identity'|'topics'|'achievements'}) -> PublicProgression`
- `update_progression_profile({expectedRevision:number,requestId:string,selections?:ProgressionSelections,preferences?:Partial<ProgressionPreferences>}) -> OwnerSnapshot`
- `ack_progression_celebrations({sourceIds:string[]}) -> {success:true}`

Notification code 130: `{type:'progression_changed',revision:number,sourceId:string}`. Client may use a browser event `progression:changed` from its central Nakama handler to keep the connection handler decoupled from the progression store.

Root will implement a separate capability-safe public projection and the above RPC names. Backend agent should expose all helpers below; alternate underlying SQL shapes are acceptable if these service boundaries remain stable.

## Backend service boundaries

Named exports from `service.ts`:

- `getProgressionConfig(nk): any|null` -> frozen `{epochId, rulesVersion, catalogueVersion, captureEnabled,applyEnabled,notificationsEnabled,uiEnabled,startsAt,cohortPercent}`. Null means tables/feature not available. Genuine database failures must be logged by the calling integration boundary, not silently treated as zero XP.
- `getProgressionCatalogue(nk): Catalogue`
- `getProgressionSnapshot(nk,userId): OwnerSnapshot`
- `getProgressionTopics(nk,userId): TopicProgress[]`
- `getProgressionAchievements(nk,userId): AchievementItem[]`
- `getProgressionRewards(nk,userId): RewardItem[]`
- `captureProgressionSources(nk,archives:any[],sources:any[]): {sourceId:string,userId:string}[]` -> writes archives and sources in one SQL call.
- `applyProgressionSource(nk,sourceId): Receipt`
- `readProgressionReceipt(nk,userId,query:{sourceId?:string,matchId?:string}): Receipt`
- `listProgressionReceipts(nk,userId,request:any): {items:Receipt[],nextCursor:string|null}`
- `updateProgressionProfile(nk,userId,request:any): OwnerSnapshot`
- `ackProgressionCelebrations(nk,userId,sourceIds:string[]):void`
- `reconcileProgression(nk,limit:number): any` -> bounded pending application/reconciliation.

`sources` capture DTO (one per human): `{userId,logicalSourceId,matchId,sourceKind:'match_completed'|'tournament_completed',epochId,rulesVersion,catalogueVersion,completedAtMs,sourceHash,facts:{mode,reason,topicId,categoryKey,opponentId,opponentIsBot,winnerId,plannedQuestions,opponentAnswered,questions:[{itemId,questionId,topicId,topicName,correct,accepted,index}],tournamentId?,tournamentMatchId?,tournamentEligible?,tournamentChampion?,tournamentHumanGames?,tournamentHumanParticipants?,tournamentBotInfluenced?,tournamentReport?:{winnerId:string|null,player1Score:number,player2Score:number,ordinal:number}}}`. Root supplies stable item hashes/aliases and UUID topic resolution. Runtime/server owns these facts. `accepted` distinguishes timeout from wrong answer; only accepted questions contribute XP. Capture/apply validate all facts and bound lists to the runtime maximum.

Database admin helper function names and table columns must be sent by backend agent to admin agent/root early. Admin agent may expose its own DTOs for admin UI but should use this canonical catalogue/snapshot shape and atomic backend mutation functions. No direct edits to XP totals or claimed-before-granted reward writes.

## Safety defaults and configuration

Migrations seed an immutable initial catalogue and a single control row with feature flags false. Use runtime-backed control via SQL; no production keys or environment values should be printed. Root enables the feature only on the isolated test stack during verification. New tables must not change legacy donation/coin reward state. User-facing feature is complete even when production activation is controlled separately.
