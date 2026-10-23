import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import AdminLayout from '../src/components/layout/AdminLayout';
import QuestionsPage from '../src/pages/QuestionsPage';
import QuestionEditPage from '../src/pages/QuestionEditPage';
import QuestionDraftsPage from '../src/pages/QuestionDraftsPage';
import QuestionImportsPage from '../src/pages/QuestionImportsPage';
import CategoriesPage from '../src/pages/CategoriesPage';
import CategoryDetailPage from '../src/pages/CategoryDetailPage';
import AiQuestionGenerationPage from '../src/pages/AiQuestionGenerationPage';
import HomeControlPage from '../src/pages/HomeControlPage';
import { categorySchema } from '../src/domains/categories/contracts';
import { questionSchema } from '../src/domains/questions/contracts';
import { homeControlSnapshotSchema } from '../src/domains/homeControl/contracts';
import { aiGenerationSettingsSchema, aiProviderProfileSchema, aiSourcePackSchema, aiGeneratedCandidateSchema, aiGenerationJobSchema } from '../src/domains/aiQuestions/contracts';
import { useAdminAuthStore } from '../src/stores/authStore';
import { getCapabilitiesForRole } from '../src/lib/permissions';
import adminNakama from '../src/lib/nakama';
import '../src/index.css';

// All names, content and counts below are fictional. No endpoint falls through to a backend.
const stamp = '2026-10-20T08:30:00.000Z';
const topicId = '40000000-0000-4000-8000-000000000001';
const questionId = '50000000-0000-4000-8000-000000000001';
const topics = [
  { id: topicId, categoryKey: 'english', name: 'English', icon: '📚', description: 'Learn the language for real conversations.', questionCount: 1280 },
  { id: 'grammar', categoryKey: 'grammar', name: 'English grammar', icon: '✍️', parentId: topicId, questionCount: 248 },
  { id: 'vocabulary', categoryKey: 'vocabulary', name: 'Vocabulary', icon: 'Aa', parentId: topicId, categoryType: 'vocabulary', questionCount: 86 },
  { id: 'science', categoryKey: 'science', name: 'Science', icon: '🌿', questionCount: 570 },
  { id: 'biology', categoryKey: 'biology', name: 'Biology', icon: '🧬', parentId: 'science', questionCount: 4 },
  { id: 'final', categoryKey: 'final', name: 'December final bank', icon: '🏆', tournamentOnly: true, questionCount: 80 },
].map((topic, index) => categorySchema.parse({ ...topic, isActive: true, displayOrder: index, revision: 3, ratingPolicy: 'topic', minQuestionsRequired: 20, updatedAt: stamp }));
const questions = [
  { questionText: 'Which sentence uses the present perfect?', options: ['She goes to school.', 'She has gone to school.', 'She will go to school.', 'She went to school.'], correctIndex: 1, explanation: 'Use has or have with the past participle.', difficulty: 'medium', category: 'english' },
  { questionText: 'What is the capital of Australia?', options: ['Sydney', 'Canberra', 'Perth', 'Melbourne'], correctIndex: 1, difficulty: 'easy', category: 'english' },
  { questionText: 'Plants make their own food using sunlight.', options: ['True', 'False'], correctIndex: 0, questionType: 'true_false', difficulty: 'easy', category: 'science' },
  { questionText: 'Which number is a prime number?', options: ['12', '15', '17', '21'], correctIndex: 2, difficulty: 'medium', category: 'english' },
  { questionText: 'Which gas do plants absorb from the atmosphere?', options: ['Oxygen', 'Carbon dioxide', 'Nitrogen', 'Helium'], correctIndex: 1, difficulty: 'hard', category: 'biology' },
].map((question, index) => questionSchema.parse({ id: index ? `question-${index}` : questionId, revision: 3, explanation: '', timesShown: 140 + index * 12, timesCorrect: 100, averageAnswerTimeMs: 8000, createdAt: stamp, updatedAt: stamp, isActive: true, ...question }));
let drafts = questions.map((question, index) => ({ id: `draft-${index}`, question_id: index ? null : question.id, base_revision: question.revision, revision: 2, content: question, published_revision: null, updated_at: stamp }));
const importJob = { id: 'import-fixture', name: 'english-december.csv', source_hash: 'fixture-hash', status: 'ready', revision: 2, expected_rows: 248, received_rows: 248, valid_rows: 246, invalid_rows: 2, imported_rows: 0, skipped_rows: 0, metadata: {}, created_at: stamp };
const sections = [
  ['banners', 'Announcements'], ['featured_categories', 'Featured topics'], ['quick_match', 'Quick match'], ['featured_tournaments', 'Upcoming tournaments'], ['leaderboard_preview', 'Leaderboard'],
].map(([sectionKey, name], index) => ({ id: `section-${index}`, sectionKey, name, isVisible: true, displayOrder: index + 1, config: {} }));
const home = homeControlSnapshotSchema.parse({ revision: 1, banners: [{ id: 'banner-1', title: 'Build your English skills', body: 'Practice, compete and keep learning.', actionType: 'category', actionUrl: topicId, displayOrder: 1, isActive: true }], sections, featuredItems: [{ id: 'featured-1', itemType: 'category', itemId: topicId, displayOrder: 1, isActive: true }, { id: 'featured-2', itemType: 'category', itemId: 'science', displayOrder: 2, isActive: true }, { id: 'featured-3', itemType: 'tournament', itemId: 'tournament-1', displayOrder: 3, isActive: true }], categories: topics, tournaments: [{ id: 'tournament-1', name: 'December English Challenge', status: 'upcoming' }], warnings: [] });
const settings = aiGenerationSettingsSchema.parse({ enabled: true, autoPublish: false, strictMode: true, maxQuestionsPerRun: 50, dailyBudgetUsd: 10, monthlyBudgetUsd: 150, defaultLanguage: 'en', allowedQuestionTypes: ['mcq', 'true_false'], defaultProfileKey: 'Editorial profile' });
const profiles = [aiProviderProfileSchema.parse({ id: 'profile-1', profileKey: 'Editorial profile', providerKey: 'deepseek', credentialProviderKey: 'deepseek', endpointUrl: 'https://api.deepseek.com/chat/completions', model: 'deepseek-chat', temperature: .3, maxTokens: 1400, timeoutMs: 45000, isDefault: true })];
const sourcePacks = [aiSourcePackSchema.parse({ id: 'pack-1', packKey: 'grammar-foundations', categoryKey: 'english', name: 'Grammar foundations', description: 'An editorial source pack for everyday English.', language: 'en', documentCount: 5, chunkCount: 48 })];
const candidates = questions.slice(0, 3).map((question, index) => aiGeneratedCandidateSchema.parse({ ...question, id: `candidate-${index}`, categoryKey: question.category, sourcePackId: 'pack-1', profileId: 'profile-1', explanation: 'Review this explanation against the source before approving.', sourceReference: 'Grammar foundations · Chapter 4', citations: [{ chunkId: 'chunk-1', quote: 'The present perfect connects a completed action to the present.' }], failureReasons: index === 2 ? ['Citation needs editorial review'] : [], createdAt: stamp }));
const jobs = ['running', 'completed', 'review_required'].map((status, index) => aiGenerationJobSchema.parse({ id: `job-${index}`, categoryKey: 'english', status, questionTargetCount: 20, stats: { imported: index ? 18 : 0, queuedForReview: 2, failed: 0 }, createdAt: stamp, startedAt: stamp, finishedAt: index ? stamp : null }));
const calls: Array<{ endpoint: string; input: unknown }> = [];
Object.assign(window, { __contentFixtureCalls: calls });
useAdminAuthStore.setState({ admin: { isAdmin: true, adminLevel: 'super_admin', roleKey: 'super_admin', userId: 'content-fixture', telegramId: 0, displayName: 'Editorial team', capabilities: getCapabilitiesForRole('super_admin'), featureFlags: [] }, isAuthenticated: true, isLoading: false });
adminNakama.rpc = async function<T>(endpoint: string, input?: object): Promise<T> {
  const payload = (input || {}) as Record<string, unknown>;
  calls.push({ endpoint, input });
  let result: unknown;
  switch (endpoint) {
    case 'admin_list_categories': result = { categories: topics }; break;
    case 'admin_list_questions': { const items = questions.filter(question => (!payload.category || payload.category === question.category) && (!payload.search || question.questionText.toLowerCase().includes(String(payload.search).toLowerCase()))); result = { items, total: items.length, page: 1, pageSize: 20, totalPages: 1 }; break; }
    case 'admin_get_question': result = { question: questions.find(question => question.id === payload.questionId) || questions[0] }; break;
    case 'admin_question_workspace': {
      if (payload.action === 'listPage') result = { data: { items: drafts, nextCursor: null } };
      else if (payload.action === 'get') result = { data: drafts.find(draft => draft.id === payload.id) || drafts[0] };
      else if (payload.action === 'save') { const draft = { id: String(payload.id), question_id: payload.questionId ? String(payload.questionId) : null, base_revision: Number(payload.baseRevision), revision: Number(payload.expectedRevision) + 1, content: payload.content as typeof questions[number], published_revision: null, updated_at: stamp }; drafts = [...drafts.filter(item => item.id !== draft.id), draft]; result = { data: draft }; }
      else if (payload.action === 'historyPage') result = { data: { items: [{ revision: 2, createdAt: stamp, content: { question_text: questions[0].questionText } }], nextCursor: null } };
      else if (payload.action === 'selectionReadiness') result = { data: { policy: { version: 2, historyGames: 10, maxHistoryQuestions: 500, difficultyWeights: [30, 50, 20], shortage: 'fresh_first', historyFailure: 'allow' }, expectedPolicy: null, topics: [{ category: 'english', name: 'English', revision: '3', active: 1280, unique: 1280, invalid: 0, duplicates: 0, difficulty: [400, 600, 280], target: [3, 5, 2], regulation: 10, ready: true, overtimeReady: true, difficultyReady: true, historyQuestions: 100, freshCapacity: true }], recent: { samples: 100, relaxed: 0, degraded: 0, shortages: 0, covered: 640 } } };
      else throw new Error(`Unimplemented fixture-only action ${String(payload.action)}`);
      break;
    }
    case 'admin_question_imports':
      if (payload.action === 'listPage') result = { data: { items: [importJob], nextCursor: null } };
      else if (payload.action === 'get') result = { data: importJob };
      else if (payload.action === 'rows') result = { data: questions.map((question, index) => ({ row: index + 1, content: question, error: index === 2 ? 'Select a correct answer' : null })) };
      else throw new Error(`Unimplemented fixture-only import ${String(payload.action)}`);
      break;
    case 'admin_category_impact': result = { children: 2, questions: 1280, tournaments: 0 }; break;
    case 'admin_season_dependency_impact_v2': result = { kind: 'topic', id: topicId, references: [], blocked: false, total: 0, message: 'No published seasons depend on this topic.' }; break;
    case 'get_tournaments': result = { tournaments: [], hasMore: false }; break;
    case 'admin_get_home_control_snapshot': result = home; break;
    case 'admin_get_ai_settings': result = { settings, categoryOverrides: [], profiles, sourcePacks }; break;
    case 'admin_list_ai_generation_jobs': result = { items: jobs, total: jobs.length }; break;
    case 'admin_list_ai_review_queue': result = { items: candidates, total: candidates.length }; break;
    default: throw new Error(`Blocked unimplemented fixture endpoint: ${endpoint}`);
  }
  return structuredClone(result) as T;
};
const entry = new URLSearchParams(location.search).get('route') || '/questions';
createRoot(document.getElementById('root')!).render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}><MemoryRouter initialEntries={[entry]}><Routes><Route element={<AdminLayout />}>
  <Route path="questions" element={<QuestionsPage />} /><Route path="questions/drafts" element={<QuestionDraftsPage />} /><Route path="questions/import" element={<QuestionImportsPage />} /><Route path="questions/new" element={<QuestionEditPage />} /><Route path="questions/:id" element={<QuestionEditPage />} />
  <Route path="categories" element={<CategoriesPage />} /><Route path="categories/:id" element={<CategoryDetailPage />} /><Route path="ai-questions" element={<AiQuestionGenerationPage />} /><Route path="home-control" element={<HomeControlPage />} />
</Route></Routes></MemoryRouter></QueryClientProvider>);
