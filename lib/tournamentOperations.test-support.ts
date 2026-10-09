import { operationsPreset } from './tournamentOperations';
import type { OperationsAdminDetail } from './tournamentOperations';
export const opsEventId='11111111-1111-4111-8111-111111111111';
export const opsPlayerId='22222222-2222-4222-8222-222222222222';
export const opsMatchId='33333333-3333-4333-8333-333333333333';
export const opsWindowId='44444444-4444-4444-8444-444444444444';
export function operationsFixture():OperationsAdminDetail {
 const now=Date.now(),opens=new Date(now+60000).toISOString(),closes=new Date(now+4*3600000+60000).toISOString();
 return {worker:{state:'healthy',lastSuccessAt:new Date(now).toISOString(),lastErrorAt:null,lastError:null,pendingProgression:false,pendingSince:null,progressionError:null,attempts:0},tournamentId:opsEventId,enabled:true,revision:8,policy:operationsPreset('multi_day','Asia/Tashkent'),heldReason:null,outageAt:null,publicationState:'playing',publicationDueAt:null,publicationVersion:0,archivedAt:null,serverNow:new Date(now).toISOString(),
 windows:[{id:opsWindowId,bracketType:'winners',roundNumber:1,finalNumber:0,wave:1,opensAt:opens,closesAt:closes,checkinAt:new Date(now-60000).toISOString(),heldReason:null,revision:1}],
 matches:[{id:opsMatchId,bracketType:'winners',roundNumber:1,matchNumber:1,status:'ready',revision:2,hold:null,generation:0,player1Id:opsPlayerId,player2Id:'55555555-5555-4555-8555-555555555555',player1Name:'Aziza Karimova',player2Name:'Jamshid Aliyev',admission:{state:'checkin_required',opensAt:opens,closesAt:closes,timezone:'Asia/Tashkent'},appealUntil:null,bestOf:3,wins1:0,wins2:0}],
 checkins:[],availability:[],cases:[],publications:[],roles:['owner'],staff:[],availableStaff:[],timeline:[],delivery:{pending:2,delivered:2,failed:0,telegram:{pending:2,sent:1,uncertain:1,skipped:0}},rewardAdjustments:[],templates:[],availabilityResponses:[],waitlist:[],contentBudget:{availableQuestions:1000,recommendedQuestions:600,maximumGamesPerPlayer:20,sufficientForWorstCase:true,message:'Fresh content covers the planned event.'}};
}
