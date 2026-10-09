import ReactDOM from 'react-dom/client';
import { createDefaultOnlineChampionshipSettings } from '../../server/src/shared/championship';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import SeasonsPage from '../src/pages/SeasonsPage';
import { fixtureDetail, fixturePreview, fixtureId } from '../src/domains/seasons/fixtures.test-support';
import { fixtureChampionship, fixtureCandidate } from '../src/domains/seasons/championship.test-support';
import type { ChampionshipState, ChampionshipConfig, ChampionshipResultInput } from '../src/domains/seasons/championshipContracts';
import type { SeasonRules, SeasonSummary } from '../src/domains/seasons/contracts';
import { useAdminAuthStore } from '../src/stores/authStore';
import { getCapabilitiesForRole } from '../src/lib/permissions';
import adminNakama from '../src/lib/nakama';
import '../src/index.css';
const params = new URLSearchParams(location.search); const state = params.get('state') || 'draft'; const viewOnly = params.has('view-only');
let control = {revision:3,admissionsEnabled:false,applicationEnabled:false,grantsEnabled:false,deliveryEnabled:false,uiEnabled:false,publicationEnabled:false,workerHeartbeatAtMs:Date.now(),schemaReady:true,publicationReady:false};
let detail = fixtureDetail(); detail.season.state = state as SeasonSummary['state']; detail.latestPreview = fixturePreview(detail.rules); detail.validation = detail.latestPreview.validation;
detail.rules.rewards = [{ id: 'pilot_title', version: 1, kind: 'title', name: { en: 'Autumn Scholar', uz: 'Kuz bilimdoni' }, description: { en: 'Permanent season participation title', uz: 'Mavsum ishtiroki uchun doimiy unvon' }, asset: null }, { id: 'pilot_frame', version: 1, kind: 'frame', name: { en: 'Coral frame', uz: 'Marjon ramka' }, description: { en: 'A lasting season frame', uz: 'Doimiy mavsum ramkasi' }, asset: '/assets/progression/coral_outline.svg' }, { id: 'pilot_cover', version: 1, kind: 'cover', name: { en: 'Library cover', uz: 'Kutubxona muqovasi' }, description: { en: 'A lasting season cover', uz: 'Doimiy mavsum muqovasi' }, asset: '/assets/progression/open_library.svg' }];
detail.rules.rewardRules = [{ id: 'participation', family: 'title', basis: 'participation', rewardId: 'pilot_title', minimumGames: 10, minimumOpponents: 3 }];
detail.latestPreview.scenarios[1].rewardIds = detail.rules.rewards.map(r => r.id);
let event = fixtureChampionship((params.get('championship') || 'inviting') as ChampionshipState);
event.config!.eventStartsAtMs = detail.rules.endsAtMs + 7 * 86400000; event.config!.eventEndsAtMs = event.config!.eventStartsAtMs + 4 * 3600000; event.config!.rsvpDeadlineMs = detail.rules.endsAtMs + 3 * 86400000;
if (event.state !== 'draft') event.serverNowMs = event.config!.rsvpDeadlineMs + 1;
if (params.has('source-changed')) event.cutoff!.sourceChanged = true;
if (params.has('online')) {
  event.config!.delivery = 'online'; event.config!.capacity = 128;
  event.config!.online = { ...createDefaultOnlineChampionshipSettings(128), topicKey: 'private_final', resultsMode: 'review' };
  event.config!.eventEndsAtMs = null;
  if (params.has('legacy')) event.config!.online.operationsPolicy = undefined;
  else event.config!.online.operationsPolicy!.publication = 'manual';
  event.online = { tournamentId: event.state === 'check_in' ? '66666666-6666-4666-8666-666666666666' : null, status: event.state === 'check_in' ? 'results_review' : 'waiting_for_season', tournamentStatus: event.state === 'check_in' ? 'completed' : null, entrants: 100, minimumEntrants: 16, reason: null };
}
const checkedIn = ['check_in', 'completed'].includes(event.state || '');
let entrants = [fixtureCandidate({ invitation: checkedIn ? 'checked_in' : 'review_pending', review: checkedIn ? 'verified' : 'pending', checkedInAtMs: checkedIn ? Date.now() : null }), fixtureCandidate({ userId: '50000000-0000-4000-8000-000000000012', displayName: 'Jamshid Aliyev', qualificationOrder: 2, seasonPlace: 2, rating: 1790, invitation: checkedIn ? 'checked_in' : 'accepted', review: 'verified', checkedInAtMs: checkedIn ? Date.now() : null })];
let results = entrants.map((candidate, index) => ({ userId: candidate.userId, displayName: candidate.displayName, avatarUrl: '', place: index + 1, note: null as string | null, honors: [] }));
let fulfillment = { id: '50000000-0000-4000-8000-000000000099', userId: entrants[0].userId, prize: event.config!.prizes[0], state: 'pending', revision: 1, reason: null as string | null, recordedAtMs: null as number | null };
if (['finalized', 'archived'].includes(state)) detail.season.outcomeRevision = 1;
detail.season.name = { en: 'Autumn season', uz: 'Kuzgi mavsum' }; detail.rules.name = detail.season.name;
useAdminAuthStore.setState({ admin: { isAdmin: true, adminLevel: 'super_admin', roleKey: 'super_admin', userId: 'fixture-operator', telegramId: 0, displayName: 'Fixture operator', capabilities: viewOnly ? ['seasons.view'] : getCapabilitiesForRole('super_admin'), featureFlags: [] }, isAuthenticated: true, isLoading: false });
adminNakama.rpc = async function <T>(endpoint: string, input?: object): Promise<T> {
  const payload = input as { rules?: SeasonRules; expectedRevision?: number; operation?: string; admissionsEnabled?:boolean; config?: ChampionshipConfig; userId?: string; decision?: 'verified' | 'disqualified'; reason?: string; state?: string; results?: ChampionshipResultInput[]; review?: string; invitation?: string } | undefined;
  let result: unknown;
  switch (endpoint) {
    case 'admin_season_setup_options_v1': result = {topics:[],banks:[],bankPreferences:[],series:[],serverNowMs:Date.now()}; break;
    case 'admin_get_season_workflow_v1': result = {detail,rewardMode:'custom',themeId:null,recurring:false,finalConfig:event.config,finalRevision:event.revision,review:null,series:null}; break;
    case 'admin_get_season_championship_v1': result = event; break;
    case 'admin_save_season_championship_v1': event = { ...event, config: payload!.config!, revision: event.revision + 1 }; result = event; break;
    case 'admin_operate_season_championship_v1': {
      const next = { publish: 'published', qualify: 'inviting', open_check_in: 'check_in', publish_results: 'completed', sync_online_results: 'completed', cancel: 'cancelled' }[payload!.operation!] as ChampionshipState;
      event = { ...event, state: next || event.state, revision: event.revision + 1 };
      if (next === 'completed') results = (payload!.results || []).map(row => ({ userId: row.userId, displayName: entrants.find(c => c.userId === row.userId)!.displayName, avatarUrl: '', place: row.place, note: row.note || null, honors: [] }));
      result = event; break;
    }
    case 'admin_list_season_championship_candidates_v1': result = { candidates: entrants.filter(c => (!payload?.review || c.review === payload.review) && (!payload?.invitation || c.invitation === payload.invitation)), nextCursor: null }; break;
    case 'admin_review_season_championship_candidate_v1': entrants = entrants.map(c => c.userId === payload!.userId ? { ...c, review: payload!.decision!, invitation: payload!.decision === 'verified' ? 'invited' : 'disqualified', revision: c.revision + 1 } : c); result = event; break;
    case 'admin_check_in_season_championship_v1': entrants = entrants.map(c => c.userId === payload!.userId ? { ...c, invitation: 'checked_in', checkedInAtMs: Date.now(), revision: c.revision + 1 } : c); result = event; break;
    case 'list_season_championship_results_v1': result = { schemaVersion: 1, seasonId: fixtureId, championshipId: event.championshipId, revision: event.revision, results, nextCursor: null, serverNowMs: Date.now() }; break;
    case 'admin_list_season_championship_fulfillments_v1': result = { fulfillments: [fulfillment], nextCursor: null }; break;
    case 'admin_record_season_championship_fulfillment_v1': fulfillment = { ...fulfillment, state: payload!.state!, reason: payload!.reason!, revision: fulfillment.revision + 1, recordedAtMs: Date.now() }; result = event; break;
    case 'admin_list_season_championship_audit_v1': result = { audit: [], nextCursor: null }; break;
    case 'admin_get_season_control_v2': result = control; break;
    case 'admin_update_season_control_v2': control = {...control,admissionsEnabled:!!payload?.admissionsEnabled,revision:control.revision+1}; result = control; break;
    case 'admin_list_season_control_audit_v2': result = {audit:[],nextCursor:null}; break;
    case 'admin_get_season_v2': result = detail; break;
    case 'admin_list_seasons_v2': result = { schemaVersion: 1, seasons: [detail.season], nextCursor: null, serverNowMs: Date.now() }; break;
    case 'admin_list_categories': result = { categories: [{ id: '44444444-4444-4444-8444-444444444444', categoryKey: 'private_final', name: 'Reserved final bank', revision: 1, isActive: true, questionCount: 80, tournamentOnly: true, effectiveTournamentOnly: true }, { id: fixtureId, categoryKey: 'english', revision: 2, name: 'English', isActive: true, questionCount: 120, ratingPolicy: 'global' }] }; break;
    case 'admin_save_season_v2': detail = { ...detail, rules: payload?.rules || detail.rules, season: { ...detail.season, revision: detail.season.revision + 1 } }; result = detail; break;
    case 'admin_preview_season_v2': result = fixturePreview(detail.rules,detail.season.revision); break;
    case 'admin_publish_season_v2': detail = { ...detail, season: { ...detail.season, state: 'scheduled', revision: detail.season.revision + 1, rulesRevision: detail.season.revision } }; result = detail; break;
    case 'admin_season_operation_v2': detail = { ...detail, season: { ...detail.season, admissionsPaused: payload?.operation === 'pause', revision: detail.season.revision + 1 } }; result = detail; break;
    case 'admin_get_season_job_v2': result = { jobs: [{ id: 'fixture-job', seasonId: fixtureId, kind: 'reconcile', state: 'pending', generation: 2, attempts: 1, leaseOwner: null, leaseExpiresAtMs: null, nextAttemptAtMs: Date.now(), checkpoint: 3, error: null, updatedAtMs: Date.now() }], nextCursor: null }; break;
    case 'admin_list_season_cases_v2': result = { cases: [], nextCursor: null }; break;
    case 'admin_list_season_participants_v2': result = { participants: [], nextCursor: null }; break;
    case 'admin_list_season_audit_v2': result = { audit: [], nextCursor: null }; break;
    default: throw new Error(`Unsupported fixture RPC ${endpoint}`);
  }
  return structuredClone(result) as T;
};
const entry = params.has('list') ? '/seasons' : `/seasons?season=${params.has('new') ? 'new' : fixtureId}&tab=${params.get('tab') || (state === 'draft' ? 'rules' : 'overview')}`;
ReactDOM.createRoot(document.getElementById('root')!).render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}><MemoryRouter initialEntries={[entry]}><main style={{maxWidth:1250,margin:'0 auto',padding:'24px'}}><div className="season-notice mb-5">Isolated component fixture · no live season or production requests</div><SeasonsPage/></main></MemoryRouter></QueryClientProvider>);
