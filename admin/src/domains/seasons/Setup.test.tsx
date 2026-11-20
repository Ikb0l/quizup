import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { SeasonSetup } from './Setup';
import { fixtureDetail, fixtureId, fixturePreview } from './fixtures.test-support';
import { createSeasonFinalConfig, seasonThemePack } from '../../../../server/src/shared/season-automation';
import { monthlySeasonDates, toZonedDateInput } from './dates';
import type { SeasonWorkflow } from './workflowApi';
const {rpc,can}=vi.hoisted(()=>({rpc:vi.fn(),can:vi.fn((cap: string)=>Boolean(cap))}));
vi.mock('../../lib/rpc',()=>({default:rpc}));
vi.mock('../../hooks/useRBAC',()=>({useRBAC:()=>({can})}));
vi.mock('../../hooks/useCategories',()=>({useCategories:()=>({categories:[],error:null})}));
const control={revision:1,admissionsEnabled:true,applicationEnabled:true,grantsEnabled:true,deliveryEnabled:true,uiEnabled:true,publicationEnabled:true,workerHeartbeatAtMs:Date.now(),schemaReady:true,publicationReady:true};
const options={topics:[{id:fixtureId,key:'english',label:{en:'English',uz:'Ingliz tili'},revision:2,scope:'global',questionCount:120}],banks:[{key:'private_final',name:'Approved final',questionCount:60}],bankPreferences:[{topicId:fixtureId,bankKey:'private_final'}],series:[],serverNowMs:Date.now()};
function workflow():SeasonWorkflow {const detail=fixtureDetail();detail.rules={...detail.rules,...seasonThemePack(detail.rules,'solar')};return {detail,rewardMode:'automatic',themeId:'solar',recurring:false,finalConfig:null,finalRevision:0,review:null,series:null};}
beforeEach(()=>{vi.clearAllMocks();sessionStorage.clear();can.mockReturnValue(true);rpc.mockImplementation(async(endpoint,payload)=>{
  if(endpoint==='admin_get_season_control_v2')return control;
  if(endpoint==='admin_season_setup_options_v1')return {...options,serverNowMs:Date.now()};
  if(endpoint==='admin_review_season_setup_v1'){
    const next=workflow();next.detail.rules={...payload.rules,...seasonThemePack(payload.rules,'atlas')};next.detail.season.revision=payload.expectedRevision+1;
    next.themeId='atlas';next.finalConfig=payload.finalConfig;next.recurring=payload.recurring;
    next.review={id:'23456789-1234-4234-8234-123456789012',revision:next.detail.season.revision,finalRevision:0,validation:fixturePreview().validation,expiresAtMs:Date.now()+900000};return next;
  }
  if(endpoint==='admin_schedule_season_setup_v1'){const next=workflow();next.detail.season.state='scheduled';return next;}
  throw Error('Unexpected fixture RPC '+endpoint);
});});
function open(value?:SeasonWorkflow, duplicate?:SeasonWorkflow) {
  const saved=vi.fn();const client=new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}});
  const ui=(w?:SeasonWorkflow)=><QueryClientProvider client={client}><MemoryRouter><SeasonSetup workflow={w} duplicate={duplicate?.detail} duplicateWorkflow={duplicate} onSaved={saved} onAdvanced={vi.fn()}/></MemoryRouter></QueryClientProvider>;
  const result=render(ui(value));return {...result,saved,rerenderWorkflow:(w:SeasonWorkflow)=>result.rerender(ui(w))};
}
it('creates and schedules without reward selection or advanced controls',async()=>{
  const {saved}=open();await screen.findByRole('option',{name:'English'});
  fireEvent.change(screen.getByLabelText('Topic'),{target:{value:fixtureId}});
  fireEvent.click(screen.getByRole('button',{name:'Review season →'}));
  expect(await screen.findByRole('heading',{name:'Review season'})).toBeTruthy();
  expect(screen.getAllByText(/Atlas Guild/).length).toBeGreaterThan(0);
  const review=rpc.mock.calls.find(([name])=>name==='admin_review_season_setup_v1')![1];
  expect(review.rewardMode).toBe('automatic');expect(review.finalConfig).toBeNull();expect(review.expectedRevision).toBe(0);
  fireEvent.click(screen.getByRole('button',{name:'Schedule season →'}));
  await waitFor(()=>expect(saved).toHaveBeenCalledWith(expect.objectContaining({season:expect.objectContaining({state:'scheduled'})})));
  expect(rpc.mock.calls.filter(([name])=>name==='admin_publish_season_v2'||name==='admin_operate_season_championship_v1')).toHaveLength(0);
});
it('explains a missing topic at the review action and proceeds after it is selected',async()=>{
  open();await screen.findByRole('option',{name:'English'});
  const button=screen.getByRole('button',{name:'Review season →'});
  expect((button as HTMLButtonElement).disabled).toBe(false);
  fireEvent.click(button);
  const checks=screen.getByRole('list',{name:'Setup checks'});
  expect(checks.textContent).toContain('Choose a topic for the season.');
  expect(document.activeElement).toBe(checks.parentElement);
  expect(rpc.mock.calls.some(([name])=>name==='admin_review_season_setup_v1')).toBe(false);
  fireEvent.change(screen.getByLabelText('Topic'),{target:{value:fixtureId}});
  fireEvent.click(button);await screen.findByRole('heading',{name:'Review season'});
  expect(screen.getByRole('button',{name:'Schedule season →'}).closest('header')).toBeTruthy();
});
it('allows repairing the invitation deadline when the final is moved closer to the season end',async()=>{
  const initial=workflow();open(initial);await screen.findByRole('option',{name:'English'});
  fireEvent.change(screen.getByLabelText('Final format'),{target:{value:'online'}});
  fireEvent.change(screen.getByLabelText('Final starts'),{target:{value:toZonedDateInput(initial.detail.rules.endsAtMs+86400000,initial.detail.rules.timezone)}});
  fireEvent.click(screen.getByRole('button',{name:'Review season →'}));
  expect(screen.getByRole('list',{name:'Setup checks'}).textContent).toContain('Set the RSVP deadline after the season closes');
  expect(rpc.mock.calls.some(([name])=>name==='admin_review_season_setup_v1')).toBe(false);
  const deadline=initial.detail.rules.endsAtMs+12*3600000;
  fireEvent.change(screen.getByLabelText('Invitations close'),{target:{value:toZonedDateInput(deadline,initial.detail.rules.timezone)}});
  fireEvent.click(screen.getByRole('button',{name:'Review season →'}));await screen.findByRole('heading',{name:'Review season'});
  expect(rpc.mock.calls.find(([name])=>name==='admin_review_season_setup_v1')![1].finalConfig.rsvpDeadlineMs).toBe(deadline);
});
it('takes a blocked review straight to its missing final question bank and accepts the repaired draft',async()=>{
  const initial=workflow();initial.finalConfig=createSeasonFinalConfig(initial.detail.rules);
  initial.review={id:'23456789-1234-4234-8234-123456789012',revision:initial.detail.season.revision,finalRevision:0,expiresAtMs:Date.now()+900000,validation:{...fixturePreview().validation,valid:false,issues:[{code:'CHAMPIONSHIP_ONLINE_REQUIRES_PRIVATE_LEAF_TOPIC',path:'finalConfig',message:'Choose an active tournament-only question bank for the final.',severity:'blocking'}]}};
  open(initial);await screen.findByRole('heading',{name:'Review season'});
  expect((screen.getByRole('button',{name:'Schedule season and final →'}) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button',{name:'Choose question bank →'}));
  const bank=screen.getByLabelText('Final question bank');expect(document.activeElement).toBe(bank);
  fireEvent.change(bank,{target:{value:'private_final'}});
  fireEvent.click(screen.getByRole('button',{name:'Review season →'}));await screen.findByRole('heading',{name:'Review season'});
  expect((screen.getByRole('button',{name:'Schedule season and final →'}) as HTMLButtonElement).disabled).toBe(false);
  expect(rpc.mock.calls.find(([name])=>name==='admin_review_season_setup_v1')![1].finalConfig.eventStartsAtMs).toBe(initial.finalConfig.eventStartsAtMs);
});
it('remembers the approved private bank and reviews the final with the season',async()=>{
  open();await screen.findByRole('option',{name:'English'});
  fireEvent.change(screen.getByLabelText('Topic'),{target:{value:fixtureId}});
  fireEvent.change(screen.getByLabelText('Final format'),{target:{value:'online'}});
  expect((screen.getByLabelText('Final question bank') as HTMLSelectElement).value).toBe('private_final');
  fireEvent.click(screen.getByRole('button',{name:'Review season →'}));
  expect(await screen.findByRole('button',{name:'Schedule season and final →'})).toBeTruthy();
  const input=rpc.mock.calls.find(([name])=>name==='admin_review_season_setup_v1')![1];
  expect(input.finalConfig.online).toMatchObject({qualificationMode:'automatic',startMode:'scheduled',resultsMode:'automatic',topicKey:'private_final'});
  expect(input.finalConfig.eventEndsAtMs).toBeNull();
});
it('clears explicit question IDs when a topic selects a different remembered final bank',async()=>{
  const secondTopic='22345678-1234-4234-8234-123456789012';
  const original=rpc.getMockImplementation()!;
  rpc.mockImplementation(async(endpoint,payload,...rest)=>endpoint==='admin_season_setup_options_v1'?{
    ...options,topics:[...options.topics,{...options.topics[0],id:secondTopic,key:'science',label:{en:'Science',uz:'Fan'}}],
    banks:[...options.banks,{key:'science_final',name:'Science final',questionCount:60}],
    bankPreferences:[...options.bankPreferences,{topicId:secondTopic,bankKey:'science_final'}]
  }:original(endpoint,payload,...rest));
  const initial=workflow();initial.finalConfig=createSeasonFinalConfig(initial.detail.rules);
  initial.finalConfig.online!.topicKey='private_final';initial.finalConfig.online!.questionPoolIds=['old-bank-question'];
  open(initial);await screen.findByRole('option',{name:'Science'});
  fireEvent.change(screen.getByLabelText('Topic'),{target:{value:secondTopic}});
  expect((screen.getByLabelText('Final question bank') as HTMLSelectElement).value).toBe('science_final');
  fireEvent.click(screen.getByRole('button',{name:'Review season →'}));await screen.findByRole('heading',{name:'Review season'});
  const final=rpc.mock.calls.find(([name])=>name==='admin_review_season_setup_v1')![1].finalConfig;
  expect(final.online.topicKey).toBe('science_final');expect(final.online.questionPoolIds).toBeUndefined();
});
it('takes an unavailable season topic back to the selector and requires a current public topic',async()=>{
  const initial=workflow();initial.detail.rules.topics[0]={...initial.detail.rules.topics[0],id:'archived-topic',key:'tournament',label:{en:'Tournament',uz:'Tournament'}};
  initial.review={id:'review',revision:initial.detail.season.revision,finalRevision:0,expiresAtMs:Date.now()+900000,validation:{...fixturePreview().validation,valid:false,issues:[{code:'topic_unready',path:'topics',severity:'blocking',message:'Season topic "Tournament" is archived. Choose an active public ranked topic for season play.'}]}};
  open(initial);await screen.findByRole('heading',{name:'Review season'});
  fireEvent.click(screen.getByRole('button',{name:'Choose season topic →'}));
  expect(document.activeElement).toBe(screen.getByLabelText('Topic'));
  fireEvent.click(screen.getByRole('button',{name:'Review season →'}));
  expect(rpc.mock.calls.some(([name])=>name==='admin_review_season_setup_v1')).toBe(false);
  expect(screen.getByRole('list',{name:'Setup checks'}).textContent).toContain('no longer a ready public ranked topic');
  fireEvent.change(screen.getByLabelText('Topic'),{target:{value:fixtureId}});
  fireEvent.click(screen.getByRole('button',{name:'Review season →'}));await screen.findByRole('heading',{name:'Review season'});
  expect((screen.getByRole('button',{name:'Schedule season →'}) as HTMLButtonElement).disabled).toBe(false);
});
it('uses server time when the browser clock is ahead instead of rejecting a future start',async()=>{
  const original=rpc.getMockImplementation()!;const serverNow=Date.now()-3600000;
  rpc.mockImplementation(async(endpoint,payload,...rest)=>endpoint==='admin_season_setup_options_v1'?{...options,serverNowMs:serverNow}:original(endpoint,payload,...rest));
  const initial=workflow();initial.detail.rules.startsAtMs=serverNow+1800000;
  open(initial);await screen.findByRole('option',{name:'English'});
  fireEvent.click(screen.getByRole('button',{name:'Review season →'}));
  await screen.findByRole('heading',{name:'Review season'});
  expect(rpc.mock.calls.some(([name])=>name==='admin_review_season_setup_v1')).toBe(true);
  expect((screen.getByRole('button',{name:'Schedule season →'}) as HTMLButtonElement).disabled).toBe(false);
});
it('repairs a passed start without losing the saved bank or changing the final and end dates',async()=>{
  const initial=workflow();initial.detail.rules.startsAtMs=Date.now()-60000;
  initial.finalConfig=createSeasonFinalConfig(initial.detail.rules);initial.finalConfig.online!.topicKey='private_final';
  initial.review={id:'23456789-1234-4234-8234-123456789012',revision:initial.detail.season.revision,finalRevision:0,expiresAtMs:Date.now()+900000,validation:{...fixturePreview().validation,valid:false,issues:[{code:'past_start',path:'startsAtMs',message:'Publication requires a future start',severity:'blocking'}]}};
  const {saved}=open(initial);await screen.findByText('Approved final');
  expect(screen.getByRole('list',{name:'Readiness checks'}).textContent).toContain('has passed');
  expect((screen.getByRole('button',{name:'Schedule season and final →'}) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.queryByRole('button',{name:'Refresh review'})).toBeNull();
  const before=Date.now();fireEvent.click(screen.getByRole('button',{name:'Set start in 30 minutes →'}));
  expect(document.activeElement).toBe(screen.getByLabelText('Starts'));
  expect((screen.getByLabelText('Final question bank') as HTMLSelectElement).value).toBe('private_final');
  expect(rpc.mock.calls.some(([name])=>name==='admin_schedule_season_setup_v1')).toBe(false);
  fireEvent.click(screen.getByRole('button',{name:'Review season →'}));await screen.findByRole('heading',{name:'Review season'});
  const input=rpc.mock.calls.find(([name])=>name==='admin_review_season_setup_v1')![1];
  expect(input.rules.startsAtMs).toBeGreaterThanOrEqual(before+1800000);
  expect(input.rules.startsAtMs).toBeLessThanOrEqual(Date.now()+1860000);
  expect(input.rules.endsAtMs).toBe(initial.detail.rules.endsAtMs);expect(input.finalConfig).toEqual(initial.finalConfig);
  fireEvent.click(screen.getByRole('button',{name:'Schedule season and final →'}));
  await waitFor(()=>expect(saved).toHaveBeenCalledWith(expect.objectContaining({season:expect.objectContaining({state:'scheduled'})})));
});
it('blocks a past start before review and offers recovery beside the date fields',async()=>{
  const initial=workflow();initial.detail.rules.startsAtMs=Date.now()-60000;open(initial);await screen.findByRole('option',{name:'English'});
  fireEvent.click(screen.getByRole('button',{name:'Review season →'}));
  expect(screen.getByRole('alert').textContent).toContain('The season start has passed');
  expect(rpc.mock.calls.some(([name])=>name==='admin_review_season_setup_v1')).toBe(false);
  fireEvent.click(screen.getByRole('button',{name:'Set start in 30 minutes →'}));
  expect(document.activeElement).toBe(screen.getByLabelText('Starts'));
  fireEvent.click(screen.getByRole('button',{name:'Review season →'}));await screen.findByRole('heading',{name:'Review season'});
});
it('stops publication when a previously valid start expires while review is open',async()=>{
  vi.useFakeTimers({toFake:['Date','setInterval','clearInterval']});
  try {
    const initial=workflow();initial.detail.rules.startsAtMs=Date.now()+1000;
    initial.review={id:'23456789-1234-4234-8234-123456789012',revision:initial.detail.season.revision,finalRevision:0,expiresAtMs:Date.now()+900000,validation:fixturePreview().validation};
    open(initial);await screen.findByRole('heading',{name:'Review season'});
    const schedule=screen.getByRole('button',{name:'Schedule season →'}) as HTMLButtonElement;expect(schedule.disabled).toBe(false);
    // Guard the click even before the next clock render updates the button.
    act(()=>vi.advanceTimersByTime(2000));fireEvent.click(schedule);
    expect(screen.getByRole('alert').textContent).toContain('The season start has passed');
    expect(rpc.mock.calls.some(([name])=>name==='admin_schedule_season_setup_v1')).toBe(false);
    act(()=>vi.advanceTimersByTime(15000));expect(schedule.disabled).toBe(true);
    expect(screen.getByRole('button',{name:'Set start in 30 minutes →'})).toBeTruthy();
  } finally { vi.useRealTimers(); }
});
it('reviews double elimination, reset, series and referee settings selected in Setup',async()=>{
  open();await screen.findByRole('option',{name:'English'});
  fireEvent.change(screen.getByLabelText('Topic'),{target:{value:fixtureId}});
  fireEvent.change(screen.getByLabelText('Final format'),{target:{value:'online'}});
  fireEvent.change(screen.getByLabelText('Bracket format'),{target:{value:'double_elimination'}});
  fireEvent.click(screen.getByLabelText('Reset the grand final if the undefeated player loses'));
  fireEvent.change(screen.getByLabelText('Finals'),{target:{value:'5'}});
  fireEvent.change(screen.getByLabelText('Questions per game'),{target:{value:'7'}});
  fireEvent.change(screen.getByLabelText('Start control'),{target:{value:'manual'}});
  fireEvent.change(screen.getByLabelText('Result publication'),{target:{value:'review'}});
  fireEvent.change(screen.getByLabelText('Event schedule'),{target:{value:'multi_day'}});
  fireEvent.change(screen.getByLabelText('Day check-in opens · minutes before'),{target:{value:'45'}});
  fireEvent.click(screen.getByRole('button',{name:'Review season →'}));await screen.findByRole('heading',{name:'Review season'});
  const final=rpc.mock.calls.find(([name])=>name==='admin_review_season_setup_v1')![1].finalConfig;
  expect(final.online).toMatchObject({format:'double_elimination',grandFinalReset:false,finalBestOf:5,questionCount:7,startMode:'manual',resultsMode:'review',operationsPolicy:{mode:'multi_day',checkinMinutes:45,publication:'manual'}});
  expect(screen.getByText('Double elimination · 32 slots')).toBeTruthy();expect(screen.getByText('Grand-final reset')).toBeTruthy();
});
it('repairs the old recovered four-hour wizard end while preserving all entered fields',async()=>{
  const first=open();await screen.findByRole('option',{name:'English'});
  fireEvent.change(screen.getByLabelText('Topic'),{target:{value:fixtureId}});fireEvent.change(screen.getByLabelText('Final format'),{target:{value:'online'}});
  fireEvent.change(screen.getByLabelText('Season name'),{target:{value:'Keep my draft'}});first.unmount();
  const key=Object.keys(sessionStorage).find(k=>k.startsWith('season-setup:'))!,cache=JSON.parse(sessionStorage.getItem(key)!);
  cache.version=1;cache.draft.finalConfig.eventEndsAtMs=cache.draft.finalConfig.eventStartsAtMs+4*3600000;sessionStorage.setItem(key,JSON.stringify(cache));
  open();await screen.findByRole('option',{name:'English'});expect((screen.getByLabelText('Final ends') as HTMLInputElement).value).toBe('');
  fireEvent.click(screen.getByRole('button',{name:'Review season →'}));await screen.findByRole('heading',{name:'Review season'});
  expect(rpc.mock.calls.find(([name])=>name==='admin_review_season_setup_v1')![1]).toMatchObject({expectedRevision:0,expectedFinalRevision:0,rules:{name:{en:'Keep my draft'}},finalConfig:{eventEndsAtMs:null,eventStartsAtMs:cache.draft.finalConfig.eventStartsAtMs,online:{topicKey:'private_final'}}});
});
it('preserves an explicitly entered end after reload and offers clearing it',async()=>{
  const first=open();await screen.findByRole('option',{name:'English'});fireEvent.change(screen.getByLabelText('Topic'),{target:{value:fixtureId}});fireEvent.change(screen.getByLabelText('Final format'),{target:{value:'online'}});
  const key=Object.keys(sessionStorage).find(k=>k.startsWith('season-setup:'))!,cache=JSON.parse(sessionStorage.getItem(key)!);
  const end=toZonedDateInput(cache.draft.finalConfig.eventStartsAtMs+4*3600000,cache.draft.rules.timezone);
  fireEvent.change(screen.getByLabelText('Final ends'),{target:{value:end}});first.unmount();
  open();await screen.findByRole('option',{name:'English'});expect((screen.getByLabelText('Final ends') as HTMLInputElement).value).toBe(end);
  fireEvent.change(screen.getByLabelText('Final ends'),{target:{value:''}});fireEvent.click(screen.getByRole('button',{name:'Review season →'}));await screen.findByRole('heading',{name:'Review season'});
  expect(rpc.mock.calls.find(([name])=>name==='admin_review_season_setup_v1')![1].finalConfig.eventEndsAtMs).toBeNull();
});
it('keeps final and operations timezones aligned before and after creating the final',async()=>{
  open();await screen.findByRole('option',{name:'English'});fireEvent.change(screen.getByLabelText('Topic'),{target:{value:fixtureId}});
  fireEvent.change(screen.getByLabelText('Timezone'),{target:{value:'UTC'}});fireEvent.change(screen.getByLabelText('Final format'),{target:{value:'online'}});
  fireEvent.change(screen.getByLabelText('Timezone'),{target:{value:'Europe/London'}});
  fireEvent.click(screen.getByRole('button',{name:'Review season →'}));await screen.findByRole('heading',{name:'Review season'});
  expect(rpc.mock.calls.find(([name])=>name==='admin_review_season_setup_v1')![1].finalConfig).toMatchObject({timezone:'Europe/London',online:{operationsPolicy:{timezone:'Europe/London'}}});
});
it('monthly approval uses calendar dates and visibly discloses recurrence',async()=>{
  const initial=workflow();open(initial);await screen.findByRole('option',{name:'English'});
  fireEvent.click(screen.getByRole('checkbox',{name:/Repeat every month/}));
  const expected=monthlySeasonDates(initial.detail.rules.startsAtMs,initial.detail.rules.timezone);
  expect((screen.getByLabelText('Ends') as HTMLInputElement).value).toBe(toZonedDateInput(expected.endsAtMs,initial.detail.rules.timezone));
  expect((screen.getByLabelText('Ends') as HTMLInputElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button',{name:'Review season →'}));
  expect(await screen.findByRole('button',{name:'Schedule and repeat monthly →'})).toBeTruthy();
  expect(screen.getByText(/Pause future seasons at any time/)).toBeTruthy();
});
it('stale editors preserve input and require loading the newer revision',async()=>{
  const initial=workflow();const view=open(initial);await screen.findByRole('option',{name:'English'});
  fireEvent.change(screen.getByLabelText('Season name'),{target:{value:'My unsaved title'}});
  const next=structuredClone(initial);next.detail.season.revision++;next.detail.rules.name.en='New saved title';view.rerenderWorkflow(next);
  expect((screen.getByLabelText('Season name') as HTMLInputElement).value).toBe('My unsaved title');
  expect((screen.getByRole('button',{name:'Review season →'}) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button',{name:'Load latest setup'}));
  expect((screen.getByLabelText('Season name') as HTMLInputElement).value).toBe('New saved title');
});
it('restores unsaved fields after reload using their original season and final revisions',async()=>{
  const initial=workflow();initial.detail.season.revision=7;initial.finalRevision=3;
  const first=open(initial);await screen.findByRole('option',{name:'English'});
  fireEvent.change(screen.getByLabelText('Season name'),{target:{value:'Recovered title'}});first.unmount();
  open(initial);await screen.findByRole('option',{name:'English'});
  expect((screen.getByLabelText('Season name') as HTMLInputElement).value).toBe('Recovered title');
  fireEvent.click(screen.getByRole('button',{name:'Review season →'}));await screen.findByRole('heading',{name:'Review season'});
  expect(rpc.mock.calls.find(([name])=>name==='admin_review_season_setup_v1')![1]).toMatchObject({expectedRevision:7,expectedFinalRevision:3,rules:{name:{en:'Recovered title'}}});
});
it('reload and return from Advanced cannot rebase a local draft onto newer server rules',async()=>{
  const initial=workflow();initial.detail.season.revision=7;initial.detail.rules.qualification.games=20;
  const first=open(initial);await screen.findByRole('option',{name:'English'});
  fireEvent.change(screen.getByLabelText('Season name'),{target:{value:'Unsaved old title'}});first.unmount();
  const newer=structuredClone(initial);newer.detail.season.revision=8;newer.detail.rules.name.en='Approved new title';newer.detail.rules.qualification.games=30;
  const second=open(newer);await screen.findByRole('option',{name:'English'});
  expect((screen.getByLabelText('Season name') as HTMLInputElement).value).toBe('Unsaved old title');
  expect(screen.getByRole('alert').textContent).toMatch(/replaces your unsaved changes/);
  expect((screen.getByRole('button',{name:'Review season →'}) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button',{name:'Review season →'}));
  expect(rpc.mock.calls.some(([name])=>name==='admin_review_season_setup_v1')).toBe(false);
  // More typing and another reload must not silently accept the newer revision.
  fireEvent.change(screen.getByLabelText('Season name'),{target:{value:'Still unsaved'}});second.unmount();
  open(newer);await screen.findByRole('option',{name:'English'});
  expect((screen.getByRole('button',{name:'Review season →'}) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button',{name:'Load latest setup'}));
  expect((screen.getByLabelText('Season name') as HTMLInputElement).value).toBe('Approved new title');
  fireEvent.click(screen.getByRole('button',{name:'Review season →'}));await screen.findByRole('heading',{name:'Review season'});
  expect(rpc.mock.calls.find(([name])=>name==='admin_review_season_setup_v1')![1]).toMatchObject({expectedRevision:8,rules:{qualification:{games:30},name:{en:'Approved new title'}}});
});
it('a final-only change also holds a recovered draft until the latest final is loaded',async()=>{
  const initial=workflow();initial.finalConfig=createSeasonFinalConfig(initial.detail.rules);initial.finalConfig.online!.topicKey='private_final';initial.finalRevision=2;
  const first=open(initial);await screen.findByRole('option',{name:'English'});
  fireEvent.change(screen.getByLabelText('Season name'),{target:{value:'Local final draft'}});first.unmount();
  const newer=structuredClone(initial);newer.finalRevision=3;newer.finalConfig!.capacity=64;
  open(newer);await screen.findByRole('option',{name:'English'});
  expect((screen.getByLabelText('Final places') as HTMLSelectElement).value).toBe('32');
  expect((screen.getByRole('button',{name:'Review season →'}) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button',{name:'Load latest setup'}));
  expect((screen.getByLabelText('Final places') as HTMLSelectElement).value).toBe('64');
  fireEvent.click(screen.getByRole('button',{name:'Review season →'}));await screen.findByRole('heading',{name:'Review season'});
  expect(rpc.mock.calls.find(([name])=>name==='admin_review_season_setup_v1')![1]).toMatchObject({expectedFinalRevision:3,finalConfig:{capacity:64}});
});
it('legacy recovery without revision provenance preserves fields but cannot overwrite an existing setup',async()=>{
  const initial=workflow();const first=open(initial);await screen.findByRole('option',{name:'English'});
  fireEvent.change(screen.getByLabelText('Season name'),{target:{value:'Legacy unsaved title'}});first.unmount();
  const key=Object.keys(sessionStorage).find(key=>key.startsWith('season-setup:'))!;
  sessionStorage.setItem(key,JSON.stringify(JSON.parse(sessionStorage.getItem(key)!).draft));
  open(initial);await screen.findByRole('option',{name:'English'});
  expect((screen.getByLabelText('Season name') as HTMLInputElement).value).toBe('Legacy unsaved title');
  expect((screen.getByRole('button',{name:'Review season →'}) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button',{name:'Load latest setup'}));
  expect((screen.getByRole('button',{name:'Review season →'}) as HTMLButtonElement).disabled).toBe(false);
  expect(sessionStorage.getItem(key)).toBeNull();
});
it('a recovered new season can still be created without an existing revision',async()=>{
  const first=open();await screen.findByRole('option',{name:'English'});
  fireEvent.change(screen.getByLabelText('Topic'),{target:{value:fixtureId}});
  fireEvent.change(screen.getByLabelText('Season name'),{target:{value:'New recovered season'}});first.unmount();
  open();await screen.findByRole('option',{name:'English'});
  fireEvent.click(screen.getByRole('button',{name:'Review season →'}));await screen.findByRole('heading',{name:'Review season'});
  expect(rpc.mock.calls.find(([name])=>name==='admin_review_season_setup_v1')![1]).toMatchObject({expectedRevision:0,expectedFinalRevision:0,rules:{name:{en:'New recovered season'}}});
});
it('edits made after a successful review recover against the newly saved revision',async()=>{
  const first=open(workflow());await screen.findByRole('option',{name:'English'});
  fireEvent.click(screen.getByRole('button',{name:'Review season →'}));await screen.findByRole('heading',{name:'Review season'});
  const server=workflow();server.detail=first.saved.mock.calls[0][0];server.themeId='atlas';
  fireEvent.click(screen.getByRole('button',{name:'Edit setup'}));
  fireEvent.change(screen.getByLabelText('Season name'),{target:{value:'Second round edit'}});first.unmount();
  open(server);await screen.findByRole('option',{name:'English'});
  fireEvent.click(screen.getByRole('button',{name:'Review season →'}));await screen.findByRole('heading',{name:'Review season'});
  const attempts=rpc.mock.calls.filter(([name])=>name==='admin_review_season_setup_v1');
  expect(attempts).toHaveLength(2);expect(attempts[1][1]).toMatchObject({expectedRevision:server.detail.season.revision,rules:{name:{en:'Second round edit'}}});
});
it('failed network saves reuse the same durable operation identity',async()=>{
  const original=rpc.getMockImplementation()!;let failed=false;
  rpc.mockImplementation(async(endpoint,payload,...rest)=>{if(endpoint==='admin_review_season_setup_v1'&&!failed){failed=true;throw Error('Network response lost');}return original(endpoint,payload,...rest);});
  open(workflow());await screen.findByRole('option',{name:'English'});
  fireEvent.click(screen.getByRole('button',{name:'Review season →'}));await screen.findByText('Connection interrupted. Refresh to check the current status.');
  expect(document.activeElement).toBe(screen.getByText('Connection interrupted. Refresh to check the current status.').parentElement);
  fireEvent.click(screen.getByRole('button',{name:'Review season →'}));await screen.findByRole('heading',{name:'Review season'});
  const attempts=rpc.mock.calls.filter(([name])=>name==='admin_review_season_setup_v1');expect(attempts).toHaveLength(2);expect(attempts[0][1].operationId).toBe(attempts[1][1].operationId);
});
it('view-only operators cannot edit or schedule',async()=>{
  can.mockImplementation((cap?:string)=>cap==='seasons.view');open(workflow());await screen.findByRole('option',{name:'English'});
  expect((screen.getByLabelText('Topic') as HTMLSelectElement).closest('fieldset')?.disabled).toBe(true);
  expect((screen.getByRole('button',{name:'Review season →'}) as HTMLButtonElement).disabled).toBe(true);
  expect(rpc.mock.calls.some(([name])=>name==='admin_review_season_setup_v1')).toBe(false);
});

it.each(['automatic','theme','custom'] as const)('duplicating a %s season preserves duration and final offsets without approving recurrence',async mode=>{
  const source=workflow();source.rewardMode=mode;source.recurring=true;source.finalConfig=createSeasonFinalConfig(source.detail.rules);source.finalConfig.online!.topicKey='private_final';
  source.detail.rules.endsAtMs=source.detail.rules.startsAtMs+30*86400000;
  open(undefined,source);await screen.findByRole('option',{name:'English'});
  fireEvent.click(screen.getByRole('button',{name:'Review season →'}));await screen.findByRole('heading',{name:'Review season'});
  const input=rpc.mock.calls.find(([name])=>name==='admin_review_season_setup_v1')![1];
  expect(input.rewardMode).toBe(mode);expect(input.themeId).toBe(mode==='theme'?'solar':null);expect(input.recurring).toBe(false);
  expect(input.rules.endsAtMs-input.rules.startsAtMs).toBe(30*86400000);
  expect(input.finalConfig.eventStartsAtMs-input.rules.endsAtMs).toBe(source.finalConfig.eventStartsAtMs-source.detail.rules.endsAtMs);
  expect(input.expectedRevision).toBe(0);expect(input.expectedFinalRevision).toBe(0);
});

it('shows the exact missing bank count before review and focuses the repair field',async()=>{
  const initial=workflow();initial.finalConfig=createSeasonFinalConfig(initial.detail.rules);initial.finalConfig.online!.topicKey='private_final';
  rpc.mockImplementation(async endpoint=>endpoint==='admin_get_season_control_v2'?control:{...options,banks:[{key:'private_final',name:'Small bank',questionCount:1}],serverNowMs:Date.now()});
  open(initial);await screen.findByRole('option',{name:'Small bank · 1 questions'});
  expect(screen.getByRole('list',{name:'Setup checks'}).textContent).toContain('1 eligible questions; this final needs at least 25 (10 per game plus 15 for overtime)');
  expect(screen.getByRole('list',{name:'Setup checks'}).textContent).toContain('Add at least 24');
  fireEvent.click(screen.getByRole('button',{name:'Choose question bank →'}));expect(document.activeElement).toBe(screen.getByLabelText('Final question bank'));
  fireEvent.click(screen.getByRole('button',{name:'Review season →'}));expect(rpc.mock.calls.some(([name])=>name==='admin_review_season_setup_v1')).toBe(false);
});
it('focuses the missing season name in the visible basics section',async()=>{
  const initial=workflow();initial.detail.rules.name.uz='';open(initial);await screen.findByRole('option',{name:'English'});
  expect(screen.getByRole('list',{name:'Setup checks'}).textContent).toContain('Season name (Uzbek) is required');
  fireEvent.click(screen.getByRole('button',{name:'Edit Season name (Uzbek) →'}));
  const field=screen.getByLabelText('Season name (Uzbek)');expect(field.closest('#season-basics')).toBeTruthy();expect(document.activeElement).toBe(field);
  fireEvent.change(field,{target:{value:'Yangi mavsum'}});fireEvent.click(screen.getByRole('button',{name:'Review season →'}));await screen.findByRole('heading',{name:'Review season'});
});
it('explains invalid schedule values and opens the closed schedule controls',async()=>{
  const initial=workflow();initial.finalConfig=createSeasonFinalConfig(initial.detail.rules);initial.finalConfig.online!.topicKey='private_final';initial.finalConfig.online!.operationsPolicy!.windowMinutes=1;
  open(initial);await screen.findByRole('option',{name:'English'});
  expect(screen.getByRole('list',{name:'Setup checks'}).textContent).toContain('Round window · minutes must be a whole number between 5 and 720');
  fireEvent.click(screen.getByRole('button',{name:'Edit Schedule, check-in and appeals →'}));
  expect(screen.getByLabelText('Round window · minutes').closest('details')?.open).toBe(true);
  expect(document.activeElement?.textContent).toBe('Schedule, check-in and appeals');
});
it('requires a venue for an in-person final and explains how to fix recurrence',async()=>{
  open(workflow());await screen.findByRole('option',{name:'English'});
  fireEvent.change(screen.getByLabelText('Final format'),{target:{value:'in_person'}});
  expect(screen.getByRole('list',{name:'Setup checks'}).textContent).toContain('Venue is required');
  fireEvent.click(screen.getByRole('button',{name:'Edit Venue →'}));expect(document.activeElement).toBe(screen.getByLabelText('Venue'));
  fireEvent.click(screen.getByLabelText(/Repeat every month/));
  expect(screen.getByRole('list',{name:'Setup checks'}).textContent).toContain('Turn off Repeat every month');
  fireEvent.click(screen.getByRole('button',{name:'Edit Repeat every month →'}));expect(document.activeElement).toBe(screen.getByLabelText(/Repeat every month/));
});
it('gives a reason and recovery for an expired review',async()=>{
  const initial=workflow();initial.review={id:'expired',revision:initial.detail.season.revision,finalRevision:0,expiresAtMs:Date.now()-1000,validation:fixturePreview().validation};open(initial);
  await screen.findByRole('heading',{name:'Review season'});
  expect((screen.getByRole('button',{name:'Schedule season →'}) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByText(/This review expired or no longer matches/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'Refresh review'}));await waitFor(()=>expect((screen.getByRole('button',{name:'Schedule season →'}) as HTMLButtonElement).disabled).toBe(false));
});
it('explains which permission is missing beside the disabled schedule action',async()=>{
  const initial=workflow();initial.review={id:'ready',revision:initial.detail.season.revision,finalRevision:0,expiresAtMs:Date.now()+900000,validation:fixturePreview().validation};can.mockImplementation(cap=>cap!=='seasons.publish');open(initial);
  await screen.findByRole('heading',{name:'Review season'});
  expect((screen.getByRole('button',{name:'Schedule season →'}) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByText(/Ask a super administrator to grant season publishing permission/)).toBeTruthy();
  expect(screen.queryByText(/Ready to schedule/)).toBeNull();
});
it('names paused service functions and tells an operator who can restore them',async()=>{
  can.mockImplementation(cap=>cap!=='seasons.configure');rpc.mockImplementation(async endpoint=>endpoint==='admin_get_season_control_v2'?{...control,publicationEnabled:false,grantsEnabled:false}:{...options,serverNowMs:Date.now()});
  open();await screen.findByText(/Paused: scheduling, reward grants/);
  expect(screen.getByText(/Ask a super administrator with season configuration permission/)).toBeTruthy();
  expect(screen.getByRole('button',{name:'Check service again'})).toBeTruthy();
});
