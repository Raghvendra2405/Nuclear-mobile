import type { Track } from '@nuclearplayer/model';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import { trackId } from '../playback/mapTrack';
import { fileStorage } from './persist';

export type LocalPlaylist = {
  id: string;
  name: string;
  tracks: Track[]; // metadata only — playback re-resolves the stream on demand.
  createdAt: string;
};

type PlaylistsState = {
  playlists: LocalPlaylist[];
  create: (name: string) => string; // returns the new playlist's id
  rename: (id: string, name: string) => void;
  remove: (id: string) => void;
  addTrack: (id: string, track: Track) => void;
  removeTrack: (id: string, track: Track) => void;
  // Full replacement of the track order — the reorder UI computes the new
  // array and hands it back rather than this store knowing about indices.
  reorderTracks: (id: string, tracks: Track[]) => void;
};

const newId = (): string => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

export const usePlaylists = create<PlaylistsState>()(
  persist(
    (set) => ({
      playlists: [],

      create: (name) => {
        const playlist: LocalPlaylist = {
          id: newId(),
          name: name.trim() || 'New Playlist',
          tracks: [],
          createdAt: new Date().toISOString(),
        };
        set((state) => ({ playlists: [playlist, ...state.playlists] }));
        return playlist.id;
      },

      rename: (id, name) =>
        set((state) => ({
          playlists: state.playlists.map((p) =>
            p.id === id ? { ...p, name: name.trim() || p.name } : p,
          ),
        })),

      remove: (id) =>
        set((state) => ({ playlists: state.playlists.filter((p) => p.id !== id) })),

      addTrack: (id, track) =>
        set((state) => ({
          playlists: state.playlists.map((p) => {
            if (p.id !== id) {return p;}
            if (p.tracks.some((t) => trackId(t) === trackId(track))) {return p;} // already in it
            return { ...p, tracks: [...p.tracks, track] };
          }),
        })),

      removeTrack: (id, track) =>
        set((state) => ({
          playlists: state.playlists.map((p) =>
            p.id === id
              ? { ...p, tracks: p.tracks.filter((t) => trackId(t) !== trackId(track)) }
              : p,
          ),
        })),

      reorderTracks: (id, tracks) =>
        set((state) => ({
          playlists: state.playlists.map((p) => {
            if (p.id !== id) return p;
            const remaining = new Map(p.tracks.map((track) => [trackId(track), track]));
            const reordered = tracks.flatMap((track) => {
              const id = trackId(track);
              const current = remaining.get(id);
              remaining.delete(id);
              return current ? [current] : [];
            });
            return { ...p, tracks: [...reordered, ...remaining.values()] };
          }),
        })),
    }),
    { name: 'playlists', storage: createJSONStorage(() => fileStorage) },
  ),
);

export const getPlaylist = (id: string): LocalPlaylist | undefined =>
  usePlaylists.getState().playlists.find((p) => p.id === id);

export const isInPlaylist = (id: string, track: Track): boolean =>
  getPlaylist(id)?.tracks.some((t) => trackId(t) === trackId(track)) ?? false;
