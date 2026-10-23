import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import AdminLayout from '../src/components/layout/AdminLayout';
import DashboardPage from '../src/pages/DashboardPage';
import LoginPage from '../src/pages/LoginPage';
import adminNakama from '../src/lib/nakama';
import { useAdminAuthStore } from '../src/stores/authStore';
import { getCapabilitiesForRole } from '../src/lib/permissions';
import { dashboardSnapshotSchema } from '../src/domains/dashboard/contracts';
import '../src/index.css';

const params = new URLSearchParams(location.search);
const login = params.has('login');
const unavailable = params.has('unavailable');
const empty = params.has('empty');
const restricted = params.has('restricted');
const now = new Date('2026-10-20T10:00:00Z');
const fixtureState = { failRefresh: false, calls: [] as string[], loginCalls: [] as string[] };
declare global { interface Window { adminDesignFixture: typeof fixtureState } }
window.adminDesignFixture = fixtureState;

// Fictional, contract-validated data; this fixture never sends live requests.
const snapshot = dashboardSnapshotSchema.parse({
  summary: { totalUsers: 487, activeUsers24h: 126, totalMatches: 3291, matchesToday: 84, totalQuestions: 22045, activeCategories: 87, bannedUsers: 2, newUsersToday: 8 },
  activity: Array.from({length:7}, (_,i) => ({date:`2026-10-${14+i}`, matches:[12,19,28,23,39,31,24][i], users:90+i*3, newUsers:i+1})),
  recentMatches: [
    {matchId:'match-1',category:'English',player1Id:'player-1',player1Name:'Aziza Karimova',player2Id:'player-2',player2Name:'Jamshid Aliyev',player1Score:1290,player2Score:1140,winnerId:'player-1',completedAt:now.toISOString()},
    {matchId:'match-2',category:'Science',player1Id:'player-3',player1Name:'Madina Akramova',player2Id:'player-4',player2Name:'Sardor Bek',player1Score:980,player2Score:980,winnerId:null,completedAt:now.toISOString()},
  ],
  recentActions: [
    {id:'action-1',actionType:'question_updated',targetType:'question',targetId:'question-1',adminName:'Demo operator',createdAt:now.toISOString()},
    {id:'action-2',actionType:'season_draft_saved',targetType:'season',targetId:'season-1',adminName:'Demo operator',createdAt:now.toISOString()},
    {id:'action-3',actionType:'report_reviewed',targetType:'report',targetId:'report-1',adminName:'Demo moderator',createdAt:now.toISOString()},
  ],
  jobsSummary: {activeJobs:1,failedJobs:1,queuedJobs:2},
  recentJobs: [
    {id:'job-1',kind:'ai_generation',title:'English practice questions',label:'AI generation',status:'review_required',detail:'24 questions ready for editorial review.',updatedAt:now.toISOString(),routePath:'/ai-questions'},
  ],
  healthCheck: {status:'healthy',timestamp:now.getTime(),version:'1.0.0'},
  serverStatus: {status:'healthy',timestamp:now.getTime(),version:'1.0.0',metrics:{activeMatches:12,registeredPlayers:487,registeredPlayersSampleLimit:1000,categories:87},config:{questionsPerMatch:15,timePerQuestion:20,rankTiers:7}},
  onlineStats: {playersOnline:36,activeMatches:12,onlineWindowSeconds:120,timestamp:now.getTime()},
  warnings: [{id:'warning-1',tone:'warning',title:'Question import needs review',description:'One import could not finish. Review the validation report before retrying.'}],
});
if (empty) {
  snapshot.activity=[]; snapshot.warnings=[]; snapshot.recentActions=[]; snapshot.recentMatches=[]; snapshot.recentJobs=[];
  snapshot.healthCheck=null; snapshot.serverStatus=null; snapshot.onlineStats=null;
}
adminNakama.rpc = async <T,>(endpoint:string):Promise<T> => {
  fixtureState.calls.push(endpoint);
  if (endpoint !== 'admin_get_dashboard_snapshot') throw new Error(`Unsupported fixture RPC: ${endpoint}`);
  if (unavailable || fixtureState.failRefresh) throw new Error('Fixture snapshot unavailable');
  return structuredClone(snapshot) as T;
};
useAdminAuthStore.setState({
  admin: {isAdmin:true,adminLevel:'super_admin',roleKey:'super_admin',userId:'demo-operator',telegramId:0,displayName:'Demo operator',capabilities:restricted?['dashboard.view']:getCapabilitiesForRole('super_admin'),featureFlags:[]},
  isAuthenticated:!login,isLoading:false,isTelegramMiniApp:false,error:null,
  loginWithToken: async () => { fixtureState.loginCalls.push('token'); },
  authenticate: async () => { fixtureState.loginCalls.push('telegram'); },
});
export function Destination() { const {pathname}=useLocation();return <h1>Fixture destination: {pathname}</h1>; }
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false,refetchOnWindowFocus:false},mutations:{retry:false}}})}>
    <MemoryRouter initialEntries={[login?'/login':'/dashboard']}>
      <Routes>
        <Route path="/login" element={<LoginPage/>}/>
        <Route element={<AdminLayout/>}>
          <Route path="/dashboard" element={<DashboardPage/>}/>
          <Route path="*" element={<Destination/>}/>
        </Route>
      </Routes>
    </MemoryRouter>
  </QueryClientProvider>,
);
