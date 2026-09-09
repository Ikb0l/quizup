import { create } from 'zustand';
import nakama from '../shared/lib/nakama';

export interface HomeBanner {
  id: string;
  title: string;
  body?: string;
  imageUrl?: string;
  actionUrl?: string;
  actionType: 'url' | 'category' | 'tournament' | 'screen';
  actionData?: Record<string, unknown>;
}
export interface HomeSection {
  sectionKey: string;
  name: string;
  displayOrder: number;
  isVisible?: boolean;
}
export interface HomeConfig {
  banners: HomeBanner[];
  featuredCategories: { categoryKey: string; name: string; icon?: string }[];
  featuredTournaments: { id: string; name: string; status: string; tournamentStart?: string }[];
  sections: HomeSection[];
}
interface HomeState {
  config: HomeConfig | null;
  isLoading: boolean;
  error: boolean;
  lastFetched: number;
  fetchHomeConfig: (force?: boolean) => Promise<void>;
}
let inFlight: Promise<void> | null = null;
export const useHomeStore = create<HomeState>((set, get) => ({
  config: null, isLoading: false, error: false, lastFetched: 0,
  fetchHomeConfig: (force = false) => {
    if (inFlight) return inFlight;
    if (!force && get().config && Date.now() - get().lastFetched < 30_000) return Promise.resolve();
    set({ isLoading: true, error: false });
    inFlight = (async () => {
      try {
        const data = await nakama.rpc<HomeConfig>('get_home_config', {});
        // The server returns only visible sections, already filtered by schedule.
        // An empty list is intentional; never replace it with default sections.
        const config: HomeConfig = {
          banners: Array.isArray(data.banners) ? data.banners : [],
          featuredCategories: Array.isArray(data.featuredCategories) ? data.featuredCategories : [],
          featuredTournaments: Array.isArray(data.featuredTournaments) ? data.featuredTournaments : [],
          sections: (Array.isArray(data.sections) ? data.sections : [])
            .filter(section => section.isVisible !== false)
            .sort((a, b) => a.displayOrder - b.displayOrder),
        };
        set({ config, lastFetched: Date.now() });
      } catch {
        set({ error: true });
      } finally {
        set({ isLoading: false });
        inFlight = null;
      }
    })();
    return inFlight;
  },
}));
