import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import { fileStorage } from './persist';

// Committed search queries, most-recent first, capped at 50. Persisted to disk.
const MAX = 50;

type SearchHistoryState = {
  queries: string[];
  add: (query: string) => void;
  remove: (query: string) => void;
  clear: () => void;
};

export const useSearchHistory = create<SearchHistoryState>()(
  persist(
    (set) => ({
      queries: [],
      add: (query) =>
        set((state) => {
          const trimmed = query.trim();
          if (!trimmed) {return state;}
          const norm = trimmed.toLowerCase();
          const deduped = state.queries.filter((q) => q.toLowerCase() !== norm);
          return { queries: [trimmed, ...deduped].slice(0, MAX) };
        }),
      remove: (query) =>
        set((state) => ({ queries: state.queries.filter((q) => q !== query) })),
      clear: () => set({ queries: [] }),
    }),
    { name: 'searchHistory', storage: createJSONStorage(() => fileStorage) },
  ),
);
