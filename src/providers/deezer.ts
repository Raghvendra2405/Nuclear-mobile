// Deezer public API (keyless) — editorial/top playlists. Deezer track *search* is
// region-blocked from India, so only playlists are used here; their tracks are
// played by resolving title+artist through the backend.

import type { ArtworkSet, ProviderRef, Track } from '@nuclearplayer/model';

import type { PlaylistDetail, PlaylistSummary } from '../data/types';
import { fetchT } from './http';

const DEEZER_API = 'https://api.deezer.com';
const PROVIDER = 'deezer';

type DeezerArtist = { id: number; name: string; link?: string };
type DeezerAlbum = {
  id: number;
  title: string;
  cover_small?: string;
  cover_medium?: string;
  cover_big?: string;
  cover_xl?: string;
  link?: string;
  artist?: DeezerArtist;
};
type DeezerTrack = {
  id: number;
  title: string;
  duration?: number;
  link?: string;
  artist?: DeezerArtist;
  album?: DeezerAlbum;
};
type DeezerPlaylist = {
  id: number;
  title: string;
  nb_tracks?: number;
  link?: string;
  picture_small?: string;
  picture_medium?: string;
  picture_big?: string;
  picture_xl?: string;
  tracks?: { data?: DeezerTrack[]; next?: string };
  error?: { code?: number };
};
type DeezerResponse<T> = { data?: T[]; error?: unknown; next?: string };

const ref = (id: number | string, url?: string): ProviderRef => ({
  provider: PROVIDER,
  id: String(id),
  url,
});

const sized = (
  entries: [string | undefined, number][],
  purpose: 'cover',
): ArtworkSet | undefined => {
  const items = entries
    .filter(([url]) => Boolean(url))
    .map(([url, size]) => ({ url: url as string, width: size, height: size, purpose }));
  return items.length ? { items } : undefined;
};

const albumArtwork = (al?: DeezerAlbum): ArtworkSet | undefined =>
  al
    ? sized(
        [
          [al.cover_small, 56],
          [al.cover_medium, 250],
          [al.cover_big, 500],
          [al.cover_xl, 1000],
        ],
        'cover',
      )
    : undefined;

const toTrack = (t: DeezerTrack): Track => ({
  title: t.title,
  artists: t.artist
    ? [{ name: t.artist.name, roles: ['main'], source: ref(t.artist.id, t.artist.link) }]
    : [],
  album: t.album
    ? {
        title: t.album.title,
        artwork: albumArtwork(t.album),
        source: ref(t.album.id, t.album.link),
      }
    : undefined,
  durationMs: typeof t.duration === 'number' ? t.duration * 1000 : undefined,
  artwork: albumArtwork(t.album),
  source: ref(t.id, t.link),
});

const playlistArtwork = (p: DeezerPlaylist): ArtworkSet | undefined =>
  sized(
    [
      [p.picture_small, 56],
      [p.picture_medium, 250],
      [p.picture_big, 500],
      [p.picture_xl, 1000],
    ],
    'cover',
  );

export const getTopPlaylists = async (limit = 20): Promise<PlaylistSummary[]> => {
  const res = await fetchT(`${DEEZER_API}/chart/0/playlists?limit=${limit}`);
  // Not a "no playlists" concept — any failure here is transient, so throw
  // rather than returning [] (which metadata.ts's cached() would otherwise
  // persist as a false "no top playlists" for the full TTL).
  if (!res.ok) {throw new Error(`Deezer chart request failed: ${res.status}`);}
  const json = (await res.json()) as DeezerResponse<DeezerPlaylist>;
  if (json.error || !json.data) throw new Error('Deezer chart response was unavailable');
  return (json.data ?? []).map((p) => ({
    id: String(p.id),
    name: p.title,
    artwork: playlistArtwork(p),
    trackCount: p.nb_tracks,
    source: ref(p.id, p.link),
  }));
};

export const getPlaylist = async (id: string): Promise<PlaylistDetail | null> => {
  const res = await fetchT(`${DEEZER_API}/playlist/${encodeURIComponent(id)}`);
  // A 404 (bad id) is genuinely "not found"; anything else is transient and
  // should throw so it isn't cached as a false negative.
  if (res.status === 404) {return null;}
  if (!res.ok) {throw new Error(`Deezer playlist request failed: ${res.status}`);}
  const json = (await res.json()) as DeezerPlaylist;
  if (json.error) {
    if (json.error.code === 800) return null;
    throw new Error(`Deezer playlist request failed: ${json.error.code}`);
  }

  // Deezer paginates a playlist's tracks — the initial response only embeds
  // the first page (25-100 items); follow `next` for the rest instead of
  // silently truncating any playlist longer than one page.
  const allTracks = [...(json.tracks?.data ?? [])];
  let next = json.tracks?.next;
  const MAX_PAGES = 20;
  for (let page = 0; next && page < MAX_PAGES; page++) {
    const pageRes = await fetchT(next);
    if (!pageRes.ok) throw new Error(`Deezer playlist page failed: ${pageRes.status}`);
    const pageJson = (await pageRes.json()) as DeezerResponse<DeezerTrack>;
    if (pageJson.error || !pageJson.data) throw new Error('Deezer playlist page was unavailable');
    allTracks.push(...pageJson.data);
    next = pageJson.next;
  }
  if (next) throw new Error('Deezer playlist pagination did not complete');

  return {
    name: json.title,
    artwork: playlistArtwork(json),
    tracks: allTracks.map(toTrack),
    source: ref(json.id, json.link),
  };
};
