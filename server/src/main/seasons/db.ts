import { decodeData } from '../utils';
export function seasonRows(value: any): any[] { return Array.isArray(value) ? value : []; }
export function seasonJson(value: any): any {
  if (typeof value === 'string') return JSON.parse(value);
  if (value && Array.isArray(value.data)) return JSON.parse(decodeData(new Uint8Array(value.data)));
  if (Array.isArray(value)) return JSON.parse(decodeData(new Uint8Array(value)));
  if (value && typeof value === 'object') return value;
  throw new Error('Invalid season database document');
}
export function seasonSql(nk: nkruntime.Nakama, sql: string, params: any[] = []): any {
  var rows=seasonRows(nk.sqlQuery(sql,params));
  if(!rows.length)throw new Error('Season result unavailable');
  return seasonJson(rows[0].result);
}
export function requireSeasonUser(ctx: nkruntime.Context): string { if(!ctx.userId)throw new Error('Authentication required');return ctx.userId; }
export function seasonRequest(payload: string, allowed: string[]): any {
  var r:any;try{r=JSON.parse(payload||'{}');}catch(_){throw new Error('Invalid season request');}
  if(!r||typeof r!=='object'||Array.isArray(r))throw new Error('Invalid season request');
  Object.keys(r).forEach(function(k){if(allowed.indexOf(k)<0)throw new Error('Unsupported season request field: '+k);});return r;
}
export function seasonId(value: any): string {if(typeof value!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value))throw new Error('Invalid season identity');return value;}
export function seasonLimit(value: any): number {return value===undefined?30:Math.max(1,Math.min(100,Math.floor(Number(value)||30)));}
export function seasonRevision(value: any): number {if(!Number.isSafeInteger(value)||value<0)throw new Error('Expected season revision required');return value;}
export function seasonReason(value: any): string {if(typeof value!=='string'||value.trim().length<5||value.length>1000||/[<>\u0000-\u001f]/.test(value))throw new Error('A plain-text reason of 5–1000 characters is required');return value.trim();}
