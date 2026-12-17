import type { Track } from '@nuclearplayer/model';
import { File } from 'expo-file-system';
import * as FileSystem from 'expo-file-system/legacy';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import { isStreamNetworkError, RecordingUnavailableError, refreshStreamCandidate, resolveStreamCandidate, streamProxyUrl } from '../data/backend';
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

export type DownloadStatus = 'queued' | 'downloading' | 'paused' | 'done' | 'failed';

export type DownloadItem = {
  track: Track; // metadata; carries localFile.fileUri once done
  status: DownloadStatus;
  progress: number; // 0..1
  error?: string;
};

type DownloadsState = {
  items: Record<string, DownloadItem>;
  download: (track: Track) => Promise<boolean>;
  pause: (tracks: Track[]) => void;
  stop: (tracks: Track[]) => void;
  remove: (track: Track) => Promise<void>;
  clear: () => void;
};

const safeExt = (container?: string): string =>
  container && /^[a-z0-9]{2,5}$/i.test(container) ? container.toLowerCase() : 'm4a';

export function isDownloaded(item?: DownloadItem): boolean {
  return item?.status === 'done' && Boolean(playableLocalFile(item.track)?.fileUri);
}

export function isDownloadBusy(item?: DownloadItem): boolean {
  return item?.status === 'queued' || item?.status === 'downloading';
}

function downloadError(err: unknown): string {
  const message = err instanceof Error ? err.message : '';
  if (err instanceof RecordingUnavailableError) return 'This recording is unavailable.';
  if (isStreamNetworkError(err) || /timeout|network|unknownhost|connection/i.test(message)) {
    return 'The download lost its connection. Try again when you’re online.';
  }
  if (/ENOSPC|no space|disk full/i.test(message)) return 'There isn’t enough storage to download this song.';
  if (/\bHTTP 429\b/i.test(message)) return 'The audio provider is limiting downloads. Try again in a moment.';
  if (/\bHTTP (403|404|410)\b/i.test(message)) return 'The audio provider couldn’t deliver this recording.';
  if (/\bHTTP 5\d\d\b/i.test(message)) return 'The audio provider is temporarily unavailable.';
  return 'This song couldn’t be downloaded. Try again.';
}

const transfers = new Map<string, Promise<boolean>>();
const controllers = new Map<string, AbortController>();
const removals = new Map<string, Promise<void>>();
const MAX_CONCURRENT_DOWNLOADS = 4;
const waitingTransfers: (() => void)[] = [];
let activeTransfers = 0;
let preparingDirectory: Promise<void> | undefined;
let fileSequence = 0;

async function runTransfer(transfer: () => Promise<boolean>): Promise<boolean> {
  await new Promise<void>((start) => {
    if (activeTransfers === MAX_CONCURRENT_DOWNLOADS) {
      waitingTransfers.push(start);
    } else {
      activeTransfers++;
      start();
    }
  });

  try {
    return await transfer();
  } finally {
    // Hand the freed slot to the next queued track before accepting new work.
    const next = waitingTransfers.shift();
    if (next) next();
    else activeTransfers--;
  }
}

export const useDownloads = create<DownloadsState>()(
  persist(
    (set, get) => ({
      items: {},

      download: (track) => {
        const id = trackId(track);
        const removing = removals.get(id);
        if (removing) return removing.then(() => get().download(track));
        const previous = get().items[id];
        const pending = transfers.get(id);
        if (pending) {
          if (previous?.status !== 'paused') return pending;
          return pending.then(() => get().items[id] === previous && get().download(track));
        }
        if (isDownloaded(previous)) return Promise.resolve(true);

        const meta = { ...track, streamCandidates: undefined, localFile: previous?.track.localFile };
        const queued: DownloadItem = { track: meta, status: 'queued', progress: 0 };
        const put = (item: DownloadItem) => set((s) => ({ items: { ...s.items, [id]: item } }));
        const controller = new AbortController();

        // Resolve each stream when its slot opens so URLs stay fresh.
        const task = runTransfer(async () => {
          if (get().items[id] !== queued) return false;
          const active: DownloadItem = { ...queued, status: 'downloading' };
          put(active);
          let dest: string | undefined;
          try {
            let candidate = await resolveStreamCandidate(track);
            if (get().items[id] !== active) return false;
            // Parallel transfers share directory setup on the first download.
            preparingDirectory ??= ensureDir(DOWNLOADS_DIR).finally(() => {
              preparingDirectory = undefined;
            });
            await preparingDirectory;
            if (get().items[id] !== active) return false;

            const transfer = async () => {
              const stream = candidate.stream;
              if (!stream?.url) throw new Error('No stream to download');
              const ext = safeExt(stream.container);
              dest = `${DOWNLOADS_DIR}${encodeURIComponent(id)}-${Date.now()}-${++fileSequence}.${ext}`;
              const native = File.createDownloadTask(streamProxyUrl(stream.url), new File(dest), {
                signal: controller.signal,
              });
              try {
                const file = await native.downloadAsync();
                if (!file) throw new Error('Download did not complete');
                return file;
              } finally {
                native.release();
              }
            };
            const result = await transfer().catch(async (err: unknown) => {
              const expired = err instanceof Error && /\bHTTP (403|410)\b/i.test(err.message);
              if (!expired || get().items[id] !== active) throw err;
              if (dest) await FileSystem.deleteAsync(dest, { idempotent: true }).catch(() => {});
              const refreshed = await refreshStreamCandidate(track, candidate.id);
              if (get().items[id] !== active) throw err;
              candidate = refreshed.streamCandidates?.[0] ?? candidate;
              return transfer();
            });
            if (get().items[id] !== active) {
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
          } catch (err) {
            if (dest) await FileSystem.deleteAsync(dest, { idempotent: true }).catch(() => {});
            if (get().items[id] === active) {
              put({ ...queued, status: 'failed', error: downloadError(err) });
            }
            return false;
          }
        }).finally(() => {
          if (transfers.get(id) === task) {
            transfers.delete(id);
            controllers.delete(id);
          }
        });
        transfers.set(id, task);
        controllers.set(id, controller);
        put(queued);
        return task;
      },

      pause: (tracks) => set(({ items }) => {
        const next = { ...items };
        for (const track of tracks) {
          const id = trackId(track);
          const item = items[id];
          if (!isDownloadBusy(item)) continue;
          next[id] = { ...item, status: 'paused' };
          // Resuming makes a fresh request for this recording's signed URL.
          controllers.get(id)?.abort();
        }
        return { items: next };
      }),

      stop: (tracks) => set(({ items }) => {
        const next = { ...items };
        for (const track of tracks) {
          const id = trackId(track);
          const item = items[id];
          if (!isDownloadBusy(item) && item?.status !== 'paused') continue;
          if (item.track.localFile) next[id] = { ...item, status: 'done', progress: 1 };
          else delete next[id];
          controllers.get(id)?.abort();
          controllers.delete(id);
          transfers.delete(id);
        }
        return { items: next };
      }),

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
        controllers.forEach((controller) => controller.abort());
        controllers.clear();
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
