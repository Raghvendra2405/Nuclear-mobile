import type { Track } from '@nuclearplayer/model';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import { trackId } from '../playback/mapTrack';
import { fileStorage } from './persist';

// Favorited tracks. Stores metadata only (no stream) — playback re-resolves the
// stream on demand, which also sidesteps expiring stream URLs. Persisted to disk.
type FavoritesState = {
  tracks: Track[];
  toggle: (track: Track) => void;
};

export const useFavorites = create<FavoritesState>()(
  persist(
    (set) => ({
      tracks: [],
      toggle: (track) =>
        set((state) => {
          const id = trackId(track);
          const exists = state.tracks.some((t) => trackId(t) === id);
          return {
            tracks: exists
              ? state.tracks.filter((t) => trackId(t) !== id)
              : [track, ...state.tracks],
          };
        }),
    }),
    { name: 'favorites', storage: createJSONStorage(() => fileStorage) },
  ),
);

// Non-reactive helper for one-off checks.
export const isFavorite = (track: Track): boolean =>
  useFavorites.getState().tracks.some((t) => trackId(t) === trackId(track));
