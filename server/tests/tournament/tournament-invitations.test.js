const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {withVerifiedAdmin}=require('../helpers/verified-admin');
const {resolveTournamentEligibility,validateTournamentCompetitionSettings}=require('../../build/main/tournament-qualification');
const {rpcAdminTournamentInvitations,rpcRespondTournamentInvitation,getTournamentInvitations}=require('../../build/features/tournament-invitations');
const logger={debug(){},info(){},warn(){},error(){}};
const event=randomUUID(),user=randomUUID(),ctx={userId:user,env:{ADMIN_TELEGRAM_IDS:'123'}};
function adminMock(handler,superAdmin=true){return withVerifiedAdmin({uuidv4:randomUUID,storageRead:()=>[],sqlQuery(sql,args){if(sql.includes('FROM admin_users'))return [{admin_level:superAdmin?'super_admin':'admin'}];if(/^\s*SELECT id FROM user_bans/.test(sql))return [];if(sql.includes('config_key = $1'))return [{config_value:true}];return handler(sql,args);}},user,superAdmin?123:456);}

test('selected entry fails closed on absent invitation and ignores unrelated rating; mixed public still needs rating',()=>{
 const selected={eligibility_mode:'selected',min_mmr:1000,max_mmr:2000};
 for(const invitation of [undefined,null,{status:'invited'},{status:'declined'},{status:'revoked'},{status:'expired'}])assert.equal(resolveTournamentEligibility(selected,{global:{mmr:1500},topics:{}},null,invitation).eligible,false);
 assert.equal(resolveTournamentEligibility(selected,{global:null,topics:{}},null,{status:'accepted'}).eligible,true);
 assert.equal(resolveTournamentEligibility({...selected,eligibility_mode:'mixed'},{global:{mmr:1500},topics:{}}).eligible,true);
 assert.equal(resolveTournamentEligibility({...selected,eligibility_mode:'mixed',rating_source:'topic',rating_topic:'x'},{global:{mmr:1500},topics:{}}).eligible,false);
});
test('invitation settings require explicit ordered deadlines and reserve room for public entry',()=>{
 const request={bracketSize:8,eligibilityMode:'mixed',registrationStart:'2100-01-01',registrationEnd:'2100-01-04',tournamentStart:'2100-01-05',qualificationRules:{reservedSlots:2,acceptBy:'2100-01-02',checkInDeadline:'2100-01-03'}};
 assert.equal(validateTournamentCompetitionSettings({},logger,request).qualificationRules.reservedSlots,2);
 assert.equal(validateTournamentCompetitionSettings({},logger,{...request,eligibilityMode:'selected'}).qualificationRules.reservedSlots,8);
 for(const patch of [{reservedSlots:0},{reservedSlots:8},{reservedSlots:1.5},{acceptBy:'2100-01-04'},{checkInDeadline:'2100-01-01'},{acceptBy:''},{checkInDeadline:'2100-01-06'}])assert.throws(()=>validateTournamentCompetitionSettings({},logger,{...request,qualificationRules:{...request.qualificationRules,...patch}}));
});
test('invitation RPC requires verified administrator and super admin mutation',()=>{
 assert.throws(()=>rpcAdminTournamentInvitations({env:{}},logger,{},JSON.stringify({tournamentId:event})),/Authentication/);
 const nk=adminMock(()=>{throw Error('Mutation must not run');},false);
 assert.throws(()=>rpcAdminTournamentInvitations(ctx,logger,nk,JSON.stringify({tournamentId:event,action:'invite',userIds:[randomUUID()]})),/Super admin/);
});
test('invitation roster mutation uses actor identity, receipt, and explicit selected IDs',()=>{
 const selected=randomUUID();let receipt;
 const nk=adminMock((sql,params)=>{assert.match(sql,/execute_admin_mutation/);receipt=params;return [{result:JSON.stringify({rows:[{data:JSON.stringify({success:true,changed:1})}],rowsAffected:1})}];});
 const result=JSON.parse(rpcAdminTournamentInvitations(ctx,logger,nk,JSON.stringify({tournamentId:event,action:'invite',userIds:[selected]})));
 assert.equal(result.changed,1);assert.equal(receipt[0],user);assert.match(receipt[5],/admin_tournament_invite/);
 assert.deepEqual(JSON.parse(receipt[6]),[event,user,'{'+selected+'}','invite','']);
});
test('player actions cannot spoof the responding user and decline remains available while admissions are paused',()=>{
 const calls=[];const nk={sqlQuery(sql,params){calls.push({sql,params});if(sql.includes('config_key'))return [{config_value:false}];return [{data:'{"success":true,"status":"declined"}'}];}};
 const request={tournamentId:event,action:'decline',userId:randomUUID()};
 assert.equal(JSON.parse(rpcRespondTournamentInvitation(ctx,logger,nk,JSON.stringify(request))).status,'declined');assert.equal(calls[0].params[1],user);
 assert.throws(()=>rpcRespondTournamentInvitation(ctx,logger,nk,JSON.stringify({...request,action:'accept'})),/temporarily paused/);
 assert.throws(()=>rpcRespondTournamentInvitation(ctx,logger,nk,JSON.stringify({...request,action:'force_join'})),/Choose accept/);
});
test('candidate search is bounded, filters published rating source, and rejects reversed or noninteger ranges',()=>{
 let query,args;const nk=adminMock((sql,params)=>{if(sql.includes('SELECT t.*'))return [{eligibility_mode:'mixed',qualification_rules:{reservedSlots:2},rating_source:'topic',rating_topic:'physics'}];query=sql;args=params;return [];});
 const request={tournamentId:event,action:'candidates',search:'%name_',minMmr:1000,maxMmr:2000,activityDays:7};
 const result=JSON.parse(rpcAdminTournamentInvitations(ctx,logger,nk,JSON.stringify(request)));
 assert.equal(result.ratingTopic,'physics');assert.match(query,/competition_account_eligible/);assert.equal(args[1],'topic');assert.equal(args[3],'\\%name\\_');assert.equal(args[7],101);
 for(const patch of [{minMmr:2001},{maxMmr:999.5},{activityDays:0},{activityDays:366}])assert.throws(()=>rpcAdminTournamentInvitations(ctx,logger,nk,JSON.stringify({...request,...patch})),/Invalid rating/);
});
test('invitation action availability comes from server clock and membership',()=>{
 const result=getTournamentInvitations({sqlQuery:()=>[{tournament_id:event,effectiveStatus:'expired',canAccept:false,canCheckIn:false,canDecline:false}]},[event],user);
 assert.equal(result[event].status,'expired');assert.equal(result[event].canAccept,false);
});

test('selected events never queue a broadcast; mixed announcements disclose public places',()=>{
 const {enqueueTournamentCreatedCampaign}=require('../../build/features/notification-campaigns');const calls=[];
 const nk={uuidv4:randomUUID,sqlQuery(sql,args){calls.push({sql,args});return [{id:randomUUID()}];}};
 enqueueTournamentCreatedCampaign(nk,logger,{id:event,name:'Private roster',eligibilityMode:'selected'});assert.equal(calls.length,0);
 enqueueTournamentCreatedCampaign(nk,logger,{id:event,name:'Mixed event',eligibilityMode:'mixed',publicSlots:6});assert.equal(calls.length,1);assert.match(calls[0].args[4],/6 public places/);assert.equal(JSON.parse(calls[0].args[5]).eligibilityMode,'mixed');
});
