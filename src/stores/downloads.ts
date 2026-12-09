import type { Track } from '@nuclearplayer/model';
import * as FileSystem from 'expo-file-system/legacy';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import { resolveStreamCandidate, streamProxyUrl } from '../data/backend';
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

export type DownloadStatus = 'downloading' | 'done' | 'failed';

export type DownloadItem = {
  track: Track; // metadata; carries localFile.fileUri once done
  status: DownloadStatus;
  progress: number; // 0..1
};

type DownloadsState = {
  items: Record<string, DownloadItem>;
  download: (track: Track) => Promise<void>;
  remove: (track: Track) => Promise<void>;
};

const safeExt = (container?: string): string =>
  container && /^[a-z0-9]{2,5}$/i.test(container) ? container.toLowerCase() : 'm4a';

export const useDownloads = create<DownloadsState>()(
  persist(
    (set, get) => ({
      items: {},

      download: async (track) => {
        const id = trackId(track);
        const existing = get().items[id];
        if (existing && existing.status !== 'failed') {return;} // already downloading/done

        set((s) => ({
          items: { ...s.items, [id]: { track, status: 'downloading', progress: 0 } },
        }));

        let dest: string | undefined;
        try {
          const candidate = await resolveStreamCandidate(track);
          const url = candidate.stream?.url;
          if (!url) {throw new Error('No stream to download');}

          await ensureDir(DOWNLOADS_DIR);
          const ext = safeExt(candidate.stream?.container);
          dest = `${DOWNLOADS_DIR}${encodeURIComponent(id)}.${ext}`;
          const result = await FileSystem.downloadAsync(streamProxyUrl(url), dest);

          // downloadAsync() writes the response body to disk and resolves
          // regardless of HTTP status — an error response (expired/blocked
          // CDN URL, 403, etc.) gets written and "succeeds" exactly like a
          // real file unless the status is checked explicitly.
          if (result.status < 200 || result.status >= 300) {
            await FileSystem.deleteAsync(dest, { idempotent: true }).catch(() => {});
            throw new Error(`Download failed with status ${result.status}`);
          }

          const meta: Track = {
            ...track,
            durationMs: track.durationMs ?? candidate.durationMs,
            localFile: { fileUri: result.uri },
          };
          delete meta.streamCandidates;

          set((s) => ({
            items: { ...s.items, [id]: { track: meta, status: 'done', progress: 1 } },
          }));
        } catch {
          // Clean up whatever partial/error-body file was left behind —
          // otherwise a failed download (network drop mid-transfer, the bad
          // status case above) leaks disk space forever even though the
          // item is never retried.
          if (dest) {
            await FileSystem.deleteAsync(dest, { idempotent: true }).catch(() => {});
          }
          set((s) => ({
            items: {
              ...s.items,
              [id]: { track, status: 'failed', progress: 0 },
            },
          }));
        }
      },

      remove: async (track) => {
        const id = trackId(track);
        const item = get().items[id];
        const uri = item?.track.localFile?.fileUri;
        if (uri) {
          try {
            await FileSystem.deleteAsync(uri, { idempotent: true });
          } catch {
            // ignore
          }
          stripLocalFile(id);
        }
        set((s) => {
          const next = { ...s.items };
          delete next[id];
          return { items: next };
        });
      },
    }),
    {
      name: 'downloads',
      storage: createJSONStorage(() => fileStorage),
      // Only completed downloads survive a restart; drop interrupted ones.
      partialize: (state) => ({
        items: Object.fromEntries(
          Object.entries(state.items).filter(([, v]) => v.status === 'done'),
        ),
      }),
    },
  ),
);

export const downloadedTracks = (items: Record<string, DownloadItem>): Track[] =>
  Object.values(items)
    .filter((i) => i.status === 'done')
    .map((i) => i.track);
