import type { Track } from '@nuclearplayer/model';
import * as FileSystem from 'expo-file-system/legacy';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import { refreshStreamCandidate, resolveStreamCandidate, streamProxyUrl } from '../data/backend';
import { playableLocalFile } from '../data/rank';
import { trackId } from '../playback/mapTrack';
import { useFavorites } from './favorites';
import { DOWNLOADS_DIR, ensureDir, fileStorage } from './persist';
import { usePlaylists } from './playlists';
import { useRecentlyPlayed } from './recentlyPlayed';

// Favorites/playlists/history all keep their own copy of a Track, including
// localFile if it was added or played while downloaded — strip that
// reference wherever it appears once the file itself is gone, so playback
// falls back to streaming instead of trying to read a deleted path.
function stripLocalFile(id: string): void {
  useFavorites.setState((s) => ({
    tracks: s.tracks.map((t) =>
      trackId(t) === id && t.localFile ? { ...t, localFile: undefined } : t,
    ),
  }));
  useRecentlyPlayed.setState((s) => ({
    tracks: s.tracks.map((t) =>
      trackId(t) === id && t.localFile ? { ...t, localFile: undefined } : t,
    ),
  }));
  usePlaylists.setState((s) => ({
    playlists: s.playlists.map((p) => ({
      ...p,
      tracks: p.tracks.map((t) =>
        trackId(t) === id && t.localFile ? { ...t, localFile: undefined } : t,
      ),
    })),
  }));
}

export type DownloadStatus = 'queued' | 'downloading' | 'done' | 'failed';

export type DownloadItem = {
  track: Track; // metadata; carries localFile.fileUri once done
  status: DownloadStatus;
  progress: number; // 0..1
};

type DownloadsState = {
  items: Record<string, DownloadItem>;
  download: (track: Track) => Promise<boolean>;
  remove: (track: Track) => Promise<void>;
  clear: () => void;
};

const safeExt = (container?: string): string =>
  container && /^[a-z0-9]{2,5}$/i.test(container) ? container.toLowerCase() : 'm4a';

export function isDownloaded(item?: DownloadItem): boolean {
  return item?.status === 'done' && Boolean(playableLocalFile(item.track)?.fileUri);
}

const transfers = new Map<string, Promise<boolean>>();
const removals = new Map<string, Promise<void>>();
let transferTail = Promise.resolve();
let fileSequence = 0;

export const useDownloads = create<DownloadsState>()(
  persist(
    (set, get) => ({
      items: {},

      download: (track) => {
        const id = trackId(track);
        const removing = removals.get(id);
        if (removing) return removing.then(() => get().download(track));
        const pending = transfers.get(id);
        if (pending) return pending;
        const previous = get().items[id];
        if (isDownloaded(previous)) return Promise.resolve(true);

        const meta = { ...track, streamCandidates: undefined, localFile: previous?.track.localFile };
        const queued: DownloadItem = { track: meta, status: 'queued', progress: 0 };
        const put = (item: DownloadItem) => set((s) => ({ items: { ...s.items, [id]: item } }));

        // A playlist can enqueue all its tracks at once. Only one transfer
        // runs at a time, and overlapping requests share the same result.
        const task = transferTail.then(async () => {
          if (get().items[id] !== queued) return false;
          const active: DownloadItem = { ...queued, status: 'downloading' };
          put(active);
          let dest: string | undefined;
          try {
            let candidate = await resolveStreamCandidate(track);
            if (get().items[id] !== active) return false;
            await ensureDir(DOWNLOADS_DIR);
            if (get().items[id] !== active) return false;

            const transfer = async () => {
              const stream = candidate.stream;
              if (!stream?.url) throw new Error('No stream to download');
              const ext = safeExt(stream.container);
              dest = `${DOWNLOADS_DIR}${encodeURIComponent(id)}-${Date.now()}-${++fileSequence}.${ext}`;
              return FileSystem.downloadAsync(streamProxyUrl(stream.url), dest);
            };
            let result = await transfer();
            if ((result.status === 403 || result.status === 410) && get().items[id] === active) {
              if (dest) await FileSystem.deleteAsync(dest, { idempotent: true }).catch(() => {});
              const refreshed = await refreshStreamCandidate(track);
              if (get().items[id] !== active) return false;
              candidate = refreshed.streamCandidates?.[0] ?? candidate;
              result = await transfer();
            }
            if (result.status < 200 || result.status >= 300 || get().items[id] !== active) {
              throw new Error('Download did not complete');
            }

            put({
              track: {
                ...meta,
                durationMs: track.durationMs ?? candidate.durationMs,
                localFile: { fileUri: result.uri, mediaSource: candidate.source },
              },
              status: 'done',
              progress: 1,
            });
            if (meta.localFile?.fileUri) {
              await FileSystem.deleteAsync(meta.localFile.fileUri, { idempotent: true }).catch(() => {});
            }
            return true;
          } catch {
            if (dest) await FileSystem.deleteAsync(dest, { idempotent: true }).catch(() => {});
            if (get().items[id] === active) {
              put(previous?.status === 'done' ? previous : { ...queued, status: 'failed' });
            }
            return false;
          }
        }).finally(() => {
          if (transfers.get(id) === task) transfers.delete(id);
        });
        transfers.set(id, task);
        transferTail = task.then(() => {}, () => {});
        put(queued);
        return task;
      },

      remove: async (track) => {
        const id = trackId(track);
        const removing = removals.get(id);
        if (removing) return removing;
        const pending = transfers.get(id);
        const task = Promise.resolve(pending).then(async () => {
          if (removals.get(id) !== task) return;
          const item = get().items[id];
          if (item?.track.localFile?.fileUri) {
            await FileSystem.deleteAsync(item.track.localFile.fileUri, { idempotent: true }).catch(() => {});
          }
          if (get().items[id] !== item) return;
          stripLocalFile(id);
          set((s) => {
            const next = { ...s.items };
            delete next[id];
            return { items: next };
          });
        }).finally(() => {
          if (removals.get(id) === task) removals.delete(id);
        });
        removals.set(id, task);
        return task;
      },

      clear: () => {
        transfers.clear();
        removals.clear();
        set({ items: {} });
      },
    }),
    {
      name: 'downloads',
      storage: createJSONStorage(() => fileStorage),
      // Only completed downloads survive a restart; drop interrupted ones.
      partialize: (state) => ({
        items: Object.fromEntries(
          Object.entries(state.items).flatMap(([id, item]) => item.track.localFile
            ? [[id, { ...item, status: 'done', progress: 1 }]]
            : []),
        ),
      }),
    },
  ),
);

export const downloadedTracks = (items: Record<string, DownloadItem>): Track[] =>
  Object.values(items)
    .filter((i) => i.status === 'done')
    .map((i) => i.track);
