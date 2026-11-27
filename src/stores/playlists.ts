import type { Track } from '@nuclearplayer/model';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import { trackId } from '../playback/mapTrack';
import { fileStorage } from './persist';

export type Playlist = {
  id: string;
  name: string;
  tracks: Track[];
  createdAt: string;
};

type PlaylistsState = {
  playlists: Playlist[];
  create: (name: string) => string;
  remove: (id: string) => void;
  addTrack: (id: string, track: Track) => void;
  removeTrack: (id: string, key: string) => void;
};

const stripStream = (track: Track): Track => {
  const meta = { ...track };
  delete meta.streamCandidates;
  return meta;
};

export const usePlaylists = create<PlaylistsState>()(
  persist(
    (set) => ({
      playlists: [],

      create: (name) => {
        const id = `pl_${Date.now()}`;
        set((s) => ({
          playlists: [
            { id, name: name.trim() || 'Untitled', tracks: [], createdAt: new Date().toISOString() },
            ...s.playlists,
          ],
        }));
        return id;
      },

      remove: (id) =>
        set((s) => ({ playlists: s.playlists.filter((p) => p.id !== id) })),

      addTrack: (id, track) =>
        set((s) => ({
          playlists: s.playlists.map((p) => {
            if (p.id !== id) return p;
            if (p.tracks.some((t) => trackId(t) === trackId(track))) return p; // dedupe
            return { ...p, tracks: [...p.tracks, stripStream(track)] };
          }),
        })),

      removeTrack: (id, key) =>
        set((s) => ({
          playlists: s.playlists.map((p) =>
            p.id === id ? { ...p, tracks: p.tracks.filter((t) => trackId(t) !== key) } : p,
          ),
        })),
    }),
    { name: 'playlists', storage: createJSONStorage(() => fileStorage) },
  ),
);
