import { create } from 'zustand';
import nakama, { type MatchReviewItem } from '../shared/lib/nakama';
import type { MatchHistoryItem } from './profileStore';

export type MatchMode = 'ranked' | 'practice' | 'challenge' | 'tournament' | 'bot';
export type MatchOutcome = MatchHistoryItem['result'] | 'completed' | 'cancelled';
export interface ArchivedMatch extends Omit<MatchHistoryItem, 'result'> {
  mode: MatchMode;
  result: MatchOutcome;
  reason?: string;
  ratingPending?: boolean;
  reviewAvailable: boolean;
}
export interface HistoryFilters { mode: MatchMode | ''; result: MatchOutcome | ''; category: string }
interface ArchivePage { categoryNames?: { key: string; name: string }[]; matches: ArchivedMatch[]; total: number; categories: string[]; nextCursor: string | null }
interface ReviewPage {
  matchId: string;
  summary: ArchivedMatch;
  reviewAvailable: boolean;
  questions: MatchReviewItem[];
  total: number;
  revealedTotal: number;
  nextOffset: number | null;
}
interface HistoryState {
  ownerId: string | null;
  filters: HistoryFilters;
  categories: string[];
  categoryNames: Map<string, string>;
  matches: ArchivedMatch[];
  total: number;
  nextCursor: string | null;
  loading: boolean;
  loadingMore: boolean;
  error: 'initial' | 'more' | null;
  selected: ArchivedMatch | null;
  openingMatchId: string | null;
  questions: MatchReviewItem[];
  reviewTotal: number;
  reviewRevealedTotal: number;
  incorrectOnly: boolean;
  nextOffset: number | null;
  reviewLoading: boolean;
  reviewLoadingMore: boolean;
  reviewError: 'initial' | 'more' | null;
  setOwner: (userId: string | null) => void;
  setFilters: (filters: Partial<HistoryFilters>) => Promise<void>;
  fetchMatches: (append?: boolean) => Promise<void>;
  retry: () => Promise<void>;
  openReviewById: (matchId: string) => Promise<void>;
  openReview: (match: ArchivedMatch) => Promise<void>;
  fetchReview: (append?: boolean) => Promise<void>;
  closeReview: () => void;
  setIncorrectOnly: (value: boolean) => Promise<void>;
}

const emptyReview = () => ({ selected: null, openingMatchId: null, questions: [], reviewTotal: 0, reviewRevealedTotal: 0, incorrectOnly: false, nextOffset: null,
  reviewLoading: false, reviewLoadingMore: false, reviewError: null });
let listRequest = 0;
let reviewRequest = 0;

export const useMatchHistoryStore = create<HistoryState>((set, get) => ({
  ownerId: null, filters: { mode: '', result: '', category: '' }, categories: [], categoryNames: new Map(), matches: [], total: 0,
  nextCursor: null, loading: false, loadingMore: false, error: null, ...emptyReview(),

  setOwner: (ownerId) => {
    ++listRequest;
    ++reviewRequest;
    set({ ownerId, filters: { mode: '', result: '', category: '' }, categories: [], categoryNames: new Map(), matches: [], total: 0,
      nextCursor: null, loading: false, loadingMore: false, error: null, ...emptyReview() });
  },
  setFilters: async (filters) => {
    set({ filters: { ...get().filters, ...filters } });
    await get().fetchMatches();
  },
  fetchMatches: async (append = false) => {
    const state = get();
    if (!state.ownerId || (append && (!state.nextCursor || state.loading || state.loadingMore))) return;
    const request = ++listRequest;
    const cursor = append ? state.nextCursor : null;
    set(append ? { loadingMore: true, error: null }
      : { loading: true, loadingMore: false, error: null, matches: [], total: 0, nextCursor: null });
    try {
      const response = await nakama.rpc<ArchivePage>('get_match_archive', {
        ...state.filters, limit: 20, ...(cursor ? { cursor } : {}),
      });
      if (request !== listRequest) return;
      const matches = append ? get().matches.slice() : [];
      const known = new Set(matches.map((match) => match.matchId));
      for (const match of response.matches) {
        if (!known.has(match.matchId)) { matches.push(match); known.add(match.matchId); }
      }
      const categoryNames = new Map((response.categoryNames || []).map(item => [item.key, item.name]));
      set({ matches, total: response.total, categoryNames, categories: response.categories || [], nextCursor: response.nextCursor, loading: false, loadingMore: false });
    } catch {
      if (request === listRequest) set({ error: append ? 'more' : 'initial', loading: false, loadingMore: false });
    }
  },
  retry: () => get().fetchMatches(get().error === 'more'),
  openReview: async (selected) => {
    ++reviewRequest;
    if (!get().ownerId) return;
    set({ ...emptyReview(), selected });
    // Legacy summaries explicitly have no original question snapshot.
    if (selected.reviewAvailable) await get().fetchReview();
  },
  openReviewById: async (openingMatchId) => {
    ++reviewRequest;
    if (!get().ownerId) return;
    set({ ...emptyReview(), openingMatchId });
    await get().fetchReview();
  },
  closeReview: () => { ++reviewRequest; set(emptyReview()); },
  setIncorrectOnly: async (incorrectOnly) => { set({ incorrectOnly }); await get().fetchReview(); },
  fetchReview: async (append = false) => {
    const state = get();
    if (!state.ownerId || (!state.selected && !state.openingMatchId) || (append && (state.nextOffset == null || state.reviewLoading || state.reviewLoadingMore))) return;
    const request = ++reviewRequest;
    const matchId = state.selected?.matchId || state.openingMatchId!;
    set(append ? { reviewLoadingMore: true, reviewError: null }
      : { reviewLoading: true, reviewLoadingMore: false, reviewError: null, questions: [], nextOffset: null, reviewTotal: 0 });
    try {
      const response = await nakama.rpc<ReviewPage>('get_match_review', { matchId, offset: append ? state.nextOffset : 0, limit: 30, incorrectOnly: state.incorrectOnly });
      if (request !== reviewRequest) return;
      if (response.matchId !== matchId) throw new Error('Unexpected match review');
      const questions = append ? get().questions.slice() : [];
      const known = new Set(questions.map((question) => question.questionNumber));
      for (const question of response.questions) {
        if (!known.has(question.questionNumber)) { questions.push(question); known.add(question.questionNumber); }
      }
      questions.sort((a, b) => a.questionNumber - b.questionNumber);
      set({ openingMatchId: null, selected: { ...response.summary, reviewAvailable: response.reviewAvailable }, questions,
        reviewTotal: response.total, reviewRevealedTotal: response.revealedTotal ?? response.total,
        nextOffset: response.nextOffset, reviewLoading: false, reviewLoadingMore: false });
    } catch {
      if (request === reviewRequest) set({ reviewError: append ? 'more' : 'initial', reviewLoading: false, reviewLoadingMore: false });
    }
  },
}));
