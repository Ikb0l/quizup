import { Session } from '@heroiclabs/nakama-js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import adminNakama, { type AdminAuthResponse } from './nakama';
import { adminQueryClient } from './queryClient';
import { useAdminAuthStore } from '../stores/authStore';
const { closeMiniApp } = vi.hoisted(() => ({ closeMiniApp: vi.fn() }));
vi.mock('./telegram', () => ({ telegram: { isAvailable: true, initData: '', close: closeMiniApp, ready: vi.fn(), expand: vi.fn() } }));
const actor='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const info:AdminAuthResponse={isAdmin:true,adminLevel:'admin',roleKey:'admin',userId:actor,telegramId:81001,displayName:'Reviewer',capabilities:['fair_play.view','fair_play.review'],featureFlags:[]};
const privateKey=['admin','fair-play','private-session','detail','case'];
function session(expired=false,revision=1) {
 const token=btoa(JSON.stringify({alg:'HS256'}))+'.'+btoa(JSON.stringify({uid:actor,usn:'reviewer',exp:Math.floor(Date.now()/1000)+(expired?-100:3600),vrs:revision}))+'.synthetic';
 return Session.restore(token, token);
}
function response(status:number,message:string) {return new Response(JSON.stringify({message}),{status,headers:{'Content-Type':'application/json'}});}
function deferred<T>() {let resolve!:(value:T)=>void;let reject!:(error:unknown)=>void;const promise=new Promise<T>((done,fail)=>{resolve=done;reject=fail;});return {promise,resolve,reject};}
beforeEach(()=>{
 adminNakama.logout();adminQueryClient.clear();closeMiniApp.mockClear();
 Object.assign(adminNakama,{session:session(),adminInfo:info});useAdminAuthStore.setState({admin:info,isAuthenticated:true,isLoading:false,error:null});
 adminQueryClient.setQueryData(privateKey,{privateEvidence:'Authorized earlier'});adminQueryClient.setQueryData(['public','catalog'],{items:[]});
});
afterEach(()=>{adminNakama.logout();adminQueryClient.clear();vi.unstubAllGlobals();});
it('actual SDK 401 clears store and private cache without closing Telegram',async()=>{
 vi.stubGlobal('fetch',vi.fn().mockResolvedValue(response(401,'Unauthenticated')));const epoch=adminNakama.getAuthEpoch();
 await expect(adminNakama.rpc('admin_fair_play_get',{id:'case'})).rejects.toThrow('Session expired');
 expect(adminNakama.getAuthEpoch()).toBeGreaterThan(epoch);expect(adminNakama.getSession()).toBeNull();expect(useAdminAuthStore.getState()).toMatchObject({admin:null,isAuthenticated:false,isLoading:false});
 expect(adminQueryClient.getQueryData(privateKey)).toBeUndefined();expect(adminQueryClient.getQueryData(['public','catalog'])).toEqual({items:[]});expect(closeMiniApp).not.toHaveBeenCalled();
});
it('failed SDK refresh clears auth and cache before sending an RPC',async()=>{
 Object.assign(adminNakama,{session:session(true)});vi.spyOn(adminNakama.getClient(),'sessionRefresh').mockRejectedValue(new Error('Refresh rejected'));
 const fetch=vi.fn();vi.stubGlobal('fetch',fetch);await expect(adminNakama.rpc('admin_fair_play_list',{})).rejects.toThrow('Session expired');
 expect(fetch).not.toHaveBeenCalled();expect(useAdminAuthStore.getState().isAuthenticated).toBe(false);expect(adminQueryClient.getQueryData(privateKey)).toBeUndefined();expect(closeMiniApp).not.toHaveBeenCalled();
});
it('unauthenticated errors notify subscribers and unsubscribe detaches listeners',async()=>{
 const listener=vi.fn(),unsubscribe=adminNakama.onAuthLoss(listener);vi.spyOn(adminNakama.getClient(),'rpc').mockRejectedValue(new Error('Unauthenticated: invalid token'));
 await expect(adminNakama.rpc('admin_fair_play_list')).rejects.toThrow('Session expired');expect(listener).toHaveBeenCalledTimes(1);unsubscribe();adminNakama.logout();expect(listener).toHaveBeenCalledTimes(1);
});
it('late old-session 401 cannot revoke a new login',async()=>{
 const old=deferred<Response>();vi.stubGlobal('fetch',vi.fn(()=>old.promise));const pending=adminNakama.rpc('admin_fair_play_get',{id:'case'}).catch(error=>error);
 await vi.waitFor(()=>expect(fetch).toHaveBeenCalledTimes(1));const next=session(false,2);vi.spyOn(adminNakama.getClient(),'authenticateCustom').mockResolvedValue(next);
 vi.spyOn(adminNakama.getClient(),'rpc').mockResolvedValue({payload:{valid:true,adminInfo:info}});await useAdminAuthStore.getState().loginWithToken(81001,'synthetic-new-token');
 const epoch=adminNakama.getAuthEpoch();old.resolve(response(401,'Unauthenticated'));expect(await pending).toMatchObject({message:'Session expired. Please login again.'});
 expect(adminNakama.getAuthEpoch()).toBe(epoch);expect(adminNakama.getSession()).toBe(next);expect(useAdminAuthStore.getState()).toMatchObject({isAuthenticated:true,admin:{userId:actor}});expect(closeMiniApp).not.toHaveBeenCalled();
});
it('late old success is rejected after same-account login changes the epoch',async()=>{
 const old=deferred<Response>();vi.stubGlobal('fetch',vi.fn(()=>old.promise));const pending=adminNakama.rpc('admin_fair_play_get',{id:'case'}).catch(error=>error);
 await vi.waitFor(()=>expect(fetch).toHaveBeenCalledTimes(1));vi.spyOn(adminNakama.getClient(),'authenticateCustom').mockResolvedValue(session(false,2));
 vi.spyOn(adminNakama.getClient(),'rpc').mockResolvedValue({payload:{valid:true,adminInfo:info}});await useAdminAuthStore.getState().loginWithToken(81001,'synthetic-new-token');
 old.resolve(new Response(JSON.stringify({payload:JSON.stringify({privateEvidence:'Old session result'})}),{headers:{'Content-Type':'application/json'}}));
 expect(await pending).toMatchObject({message:'The admin session changed. Please retry.'});expect(useAdminAuthStore.getState().isAuthenticated).toBe(true);
});
it('late failed refresh cannot revoke a successful newer session',async()=>{
 const old=deferred<Session>();Object.assign(adminNakama,{session:session(true)});vi.spyOn(adminNakama.getClient(),'sessionRefresh').mockReturnValue(old.promise);
 const pending=adminNakama.rpc('admin_fair_play_list').catch(error=>error),next=session(false,2);vi.spyOn(adminNakama.getClient(),'authenticateCustom').mockResolvedValue(next);
 vi.spyOn(adminNakama.getClient(),'rpc').mockResolvedValue({payload:{valid:true,adminInfo:info}});await useAdminAuthStore.getState().loginWithToken(81001,'synthetic-new-token');const epoch=adminNakama.getAuthEpoch();
 old.reject(new Error('Old refresh failed'));expect(await pending).toMatchObject({message:'Session expired. Please login again.'});expect(adminNakama.getAuthEpoch()).toBe(epoch);expect(adminNakama.getSession()).toBe(next);expect(useAdminAuthStore.getState().isAuthenticated).toBe(true);
});
it('403 permissions remain distinguishable; failed role revalidation clears evidence',async()=>{
 vi.stubGlobal('fetch',vi.fn().mockResolvedValue(response(403,'Missing required admin capability: fair_play.view')));const epoch=adminNakama.getAuthEpoch();
 await expect(adminNakama.rpc('admin_fair_play_get')).rejects.toThrow('Missing required admin capability');expect(adminNakama.getAuthEpoch()).toBe(epoch);expect(useAdminAuthStore.getState().isAuthenticated).toBe(true);
 adminNakama.saveSession();vi.spyOn(adminNakama.getClient(),'sessionRefresh').mockResolvedValue(session());vi.spyOn(adminNakama.getClient(),'rpc').mockResolvedValue({payload:{valid:false}});
 expect(await useAdminAuthStore.getState().checkSession()).toBe(false);expect(useAdminAuthStore.getState().isAuthenticated).toBe(false);expect(adminQueryClient.getQueryData(privateKey)).toBeUndefined();expect(closeMiniApp).not.toHaveBeenCalled();
});
it('SDK authentication loss cancels and removes pending private queries',async()=>{
 const pending=deferred<unknown>();let signal:AbortSignal|undefined;
 const loading=adminQueryClient.fetchQuery({queryKey:['admin','fair-play','pending'],queryFn:({signal:current})=>{signal=current;return pending.promise;}}).catch(error=>error);
 adminNakama.logout();expect(signal?.aborted).toBe(true);pending.resolve({privateEvidence:'Late data'});await loading;expect(adminQueryClient.getQueryCache().findAll({queryKey:['admin']})).toHaveLength(0);
});
