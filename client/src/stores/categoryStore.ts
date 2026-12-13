// Category Store - supports dynamic categories from server
import { create } from 'zustand';
import nakama from '../shared/lib/nakama';
import type { Category } from '../shared/types/game';
import { warmCategoryArtwork } from '../shared/lib/categoryArtworkCache';

const CATEGORY_STALE_MS = 30_000;
const CATEGORY_RETRY_MS = 10_000;

interface FetchCategoriesOptions {
  force?: boolean;
}

interface CategoryState {
  categories: Category[];
  isLoading: boolean;
  isRefreshing: boolean;
  error: string | null;
  lastFetchedAt: number | null;
  lastAttemptAt: number | null;
  fetchCategories: (options?: FetchCategoriesOptions) => Promise<void>;
  invalidateCategories: () => void;
}

// Server category response type
interface ServerCategory {
  ratingPolicy?: Category['ratingPolicy'];
  ratingPolicyVersion?: number;
  effectiveRatingPolicy?: Category['effectiveRatingPolicy'];
  ratingPolicySource?: string;
  overtimeAvailable?: boolean;
  databaseId?: string;
  id: string;
  name?: string;
  icon?: string;
  description?: string;
  iconUrl?: string;
  artworkId?: string | null;
  parentId?: string | null;
  categoryType?: 'normal' | 'vocabulary';
  questionsPerMatch?: number;
  questionsPerMatchOverride?: number | null;
  useGlobalQuestionCount?: boolean;
  timePerQuestion?: number;
}

const ICON_ALIAS_TO_EMOJI: Record<string, string> = {
  BOOK: '📚',
  SCROLL: '📜',
  GLOBE: '🌍',
  SPARKLES: '✨',
};

function normalizeCategoryIcon(icon?: string): string {
  const raw = typeof icon === 'string' ? icon.trim() : '';
  if (!raw) return '📚';
  return ICON_ALIAS_TO_EMOJI[raw.toUpperCase()] || raw;
}

function mapServerCategories(serverCategories: ServerCategory[]): Category[] {
  return serverCategories.map((category) => ({
    id: category.id,
    ratingPolicy: category.ratingPolicy,
    ratingPolicyVersion: category.ratingPolicyVersion,
    effectiveRatingPolicy: category.effectiveRatingPolicy,
    ratingPolicySource: category.ratingPolicySource,
    overtimeAvailable: category.overtimeAvailable,
    databaseId: category.databaseId,
    name: category.name || category.id,
    icon: normalizeCategoryIcon(category.icon),
    description: category.description,
    iconUrl: category.iconUrl,
    artworkId: category.artworkId,
    parentId: category.parentId ?? null,
    categoryType: category.categoryType === 'vocabulary' ? 'vocabulary' : 'normal',
    questionsPerMatch: Number.isFinite(Number(category.questionsPerMatch))
      ? Math.max(1, Math.floor(Number(category.questionsPerMatch)))
      : undefined,
    questionsPerMatchOverride: category.questionsPerMatchOverride ?? null,
    useGlobalQuestionCount: category.useGlobalQuestionCount !== false,
    timePerQuestion: Number.isFinite(Number(category.timePerQuestion))
      ? Math.max(5, Math.floor(Number(category.timePerQuestion)))
      : undefined,
  }));
}

let inFlightFetch: Promise<void> | null = null;
let fetchGeneration = 0;

export const useCategoryStore = create<CategoryState>((set, get) => ({
  categories: [],
  isLoading: false,
  isRefreshing: false,
  error: null,
  lastFetchedAt: null,
  lastAttemptAt: null,

  fetchCategories: async (options) => {
    const force = options?.force === true;
    const state = get();
    const now = Date.now();
    const hasCachedData = state.categories.length > 0;
    const isFresh = !!state.lastFetchedAt && now - state.lastFetchedAt < CATEGORY_STALE_MS;

    if (!force && hasCachedData && isFresh) {
      return;
    }

    if (inFlightFetch) {
      if (hasCachedData && !force) {
        set({ isRefreshing: true });
        return;
      }
      await inFlightFetch;
      return;
    }

    // A previous failure is not retried by every screen that asks for the same
    // metadata. Explicit retry buttons bypass this short backoff.
    if (!force && hasCachedData && state.lastAttemptAt
      && now - state.lastAttemptAt < CATEGORY_RETRY_MS) {
      return;
    }

    const generation = ++fetchGeneration;
    set({
      isLoading: !hasCachedData,
      isRefreshing: hasCachedData,
      error: null,
      lastAttemptAt: now,
    });

    const pending = (async () => {
      try {
        const data = await nakama.rpc<{ categories: ServerCategory[] }>('get_categories', {});
        if (generation !== fetchGeneration) return;
        if (!Array.isArray(data.categories)) throw new Error('Topic catalogue unavailable');
        const categories = mapServerCategories(data.categories);
        // Warm only the first visible row after metadata arrives; this never
        // delays the screen or downloads the full catalogue.
        warmCategoryArtwork(categories.filter(category => !category.parentId).slice(0, 6)
          .map(category => ({ id: category.artworkId, url: category.iconUrl })));
        set({
          categories,
          isLoading: false,
          isRefreshing: false,
          error: null,
          lastFetchedAt: Date.now(),
        });
      } catch (error) {
        if (generation !== fetchGeneration) return;
        console.error('Error fetching categories:', error);
        set({
          isLoading: false,
          isRefreshing: false,
          error: error instanceof Error ? error.message : 'Failed to load categories',
        });
      }
    })().finally(() => {
      if (inFlightFetch === pending) inFlightFetch = null;
    });
    inFlightFetch = pending;

    // Cached screens revalidate in the background and remain interactive.
    if (hasCachedData && !force) return;
    await pending;
  },

  invalidateCategories: () => {
    ++fetchGeneration;
    inFlightFetch = null;
    set({ lastFetchedAt: null, lastAttemptAt: null });
  },
}));

export default useCategoryStore;
