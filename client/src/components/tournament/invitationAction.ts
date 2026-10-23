export type InvitationAction = 'accept' | 'decline' | 'check_in';
// A lost response can still mean the server committed the action. Reconcile
// before showing a retry, and never refresh a different account or event.
export async function reconcileInvitationAction({action,request,refresh,isCurrent,readStatus}:{
  action:InvitationAction;request:()=>Promise<unknown>;refresh:()=>Promise<unknown>;isCurrent:()=>boolean;readStatus:()=>string|undefined;
}):Promise<{error:unknown}|undefined> {
  let failure:unknown=null;
  try{await request();}catch(error){failure=error;}
  if(!isCurrent())return;
  try{await refresh();}catch(error){failure=failure || error;}
  if(!isCurrent())return;
  const status=readStatus();
  const confirmed=action==='accept'?['accepted','checked_in','waitlisted'].includes(status || ''):action==='check_in'?['checked_in','waitlisted'].includes(status || ''):status==='declined';
  return {error:confirmed?null:failure};
}
