import type { Track } from '@nuclearplayer/model';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import { trackId } from '../playback/mapTrack';
import { fileStorage } from './persist';

// Recently played tracks, most-recent first. Populated by the playback layer
// whenever a track actually starts. Persisted to disk.
const MAX = 30;

type RecentlyPlayedState = {
  tracks: Track[];
  add: (track: Track) => void;
  clear: () => void;
};

export const useRecentlyPlayed = create<RecentlyPlayedState>()(
  persist(
    (set) => ({
      tracks: [],
      add: (track) =>
        set((state) => {
          const id = trackId(track);
          const deduped = state.tracks.filter((t) => trackId(t) !== id);
          return { tracks: [track, ...deduped].slice(0, MAX) };
        }),
      clear: () => set({ tracks: [] }),
    }),
    { name: 'recentlyPlayed', storage: createJSONStorage(() => fileStorage) },
  ),
);
