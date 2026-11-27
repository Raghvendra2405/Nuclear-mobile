import type { Track } from '@nuclearplayer/model';
import * as FileSystem from 'expo-file-system/legacy';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import { resolveStreamCandidate, streamProxyUrl } from '../data/backend';
import { trackId } from '../playback/mapTrack';
import { DOWNLOADS_DIR, ensureDir, fileStorage } from './persist';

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

        try {
          const candidate = await resolveStreamCandidate(track);
          const url = candidate.stream?.url;
          if (!url) {throw new Error('No stream to download');}

          await ensureDir(DOWNLOADS_DIR);
          const ext = safeExt(candidate.stream?.container);
          const dest = `${DOWNLOADS_DIR}${encodeURIComponent(id)}.${ext}`;
          const result = await FileSystem.downloadAsync(streamProxyUrl(url), dest);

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
