import type { ProviderRef, SearchResults, Stream, StreamCandidate, Track } from '@nuclearplayer/model';

import {
  getAlbumDetails,
  getArtistDetails,
  getDashboardSections,
  getDiscoveryTracks,
  getLyricsMeta,
  getPlaylistDetailMeta,
  getRecommendationsMeta,
  getTopPlaylistsMeta,
  searchMetadata,
} from './metadata';
import type {
  AlbumDetails,
  ArtistDetails,
  DashboardSection,
  Lyrics,
  LyricLine,
  PlaylistDetail,
  PlaylistSummary,
  SearchType,
} from './types';
import { extractFormat, searchVideos } from './ytExtractor';
import { pickBestCandidate } from './rank';
import {
  evictCachedSearch,
  evictCachedStream,
  getCachedSearch,
  getCachedStream,
  setCachedSearch,
  setCachedStream,
} from './persistentCache';

// Re-export the composite metadata shapes so existing screen imports
// (`import { ArtistDetails } from '../data/backend'`) keep working.
export type {
  AlbumDetails,
  ArtistDetails,
  DashboardSection,
  Lyrics,
  LyricLine,
  PlaylistDetail,
  PlaylistSummary,
  SearchType,
};

// PHASE 1 — metadata (search/artist/album/dashboard/discovery/playlists/
// recommendations/lyrics) now runs ON-DEVICE (see ./metadata + ../providers), so
// browsing needs no server and is instant. Stream resolution is on-device too
// (see ./ytExtractor) — no hosted backend is involved anywhere anymore.

// Resolved googlevideo URLs are IP-bound to whichever host resolved them (the
// backend). Fetching through the backend's /stream proxy means the IP matches
// exactly — which YouTube's CDN blocks with a 403 on this exact-match path.
// Fetching directly from the device (a different IP, almost always) instead
// takes YouTube's "ipbypass" redirect, which it reliably allows. react-native's
// native HTTP stack (ExoPlayer/AVPlayer) has no CORS restriction and follows
// redirects and Range requests on its own, so the stream URL is used as-is.
export function streamProxyUrl(url: string): string {
  return url;
}

// --- Search + metadata (ON-DEVICE) --------------------------------------------

export async function searchBackend(
  query: string,
  opts?: { types?: SearchType[]; limit?: number },
): Promise<SearchResults> {
  return searchMetadata(query, { types: opts?.types, limit: opts?.limit });
}

export async function getArtist(id: string): Promise<ArtistDetails> {
  const artist = await getArtistDetails(id);
  if (!artist) {throw new Error('Artist not found');}
  return artist;
}

export async function getAlbum(id: string): Promise<AlbumDetails> {
  const album = await getAlbumDetails(id);
  if (!album) {throw new Error('Album not found');}
  return album;
}

export async function getDashboard(country?: string): Promise<DashboardSection[]> {
  return getDashboardSections(country);
}

export async function getDiscovery(artist: string, limit = 20): Promise<Track[]> {
  return getDiscoveryTracks(artist, limit);
}

export async function getTopPlaylists(limit = 20): Promise<PlaylistSummary[]> {
  return getTopPlaylistsMeta(limit);
}

export async function getPlaylistDetail(id: string): Promise<PlaylistDetail> {
  const playlist = await getPlaylistDetailMeta(id);
  if (!playlist) {throw new Error('Playlist not found');}
  return playlist;
}

export async function getRecommendations(
  artist: string,
  track?: string,
  limit = 20,
): Promise<Track[]> {
  return getRecommendationsMeta(artist, track, limit);
}

// Returns null when no lyrics are found.
export async function getLyrics(track: Track): Promise<Lyrics | null> {
  return getLyricsMeta(
    track.title,
    track.artists?.[0]?.name ?? '',
    track.durationMs ? Math.round(track.durationMs / 1000) : undefined,
  );
}

// --- Stream resolution (ON-DEVICE via the native YtExtractor module) ---------
// Runs entirely on this phone, with this phone's own IP — no backend involved.
// See src/data/ytExtractor.ts (native bridge) and src/data/rank.ts (candidate
// scoring, ported from the backend's own tuned logic).

const PROVIDER = 'youtube';

// In-flight dedup only — actual caching is two persistent SQLite layers (see
// persistentCache.ts): the search match (query -> video id, no expiry) and
// the resolved stream (video id -> CDN url, TTL'd under the CDN's lifetime).
// Concurrent requests for the same track still share one extraction.
const resolveInflight = new Map<string, Promise<StreamCandidate>>();

const resolveKey = (track: Track): string =>
  `${track.source.provider}:${track.source.id}`;

// Codex's native module (android/.../YtExtractorModule.kt) rejects with these
// exact codes so this side can tell "transient, worth retrying" apart from
// "this video is genuinely unavailable, don't bother" (see conversation.md).
const NETWORK_ERROR_CODE = 'E_YT_NETWORK';
const NETWORK_RETRY_DELAY_MS = 500;

// RN's bridge surfaces a native promise.reject(code, message) as a JS Error
// with `.code` set to that string.
const errorCode = (err: unknown): string | undefined =>
  err && typeof err === 'object' && 'code' in err ? String((err as { code: unknown }).code) : undefined;

async function withNetworkRetry<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (errorCode(err) !== NETWORK_ERROR_CODE) {throw err;}
    await new Promise((resolve) => setTimeout(resolve, NETWORK_RETRY_DELAY_MS));
    return fn();
  }
}

// Shared by resolveStreamCandidate and refreshStreamCandidate so both agree
// on exactly how a track maps to a search-cache key.
function buildSearchQuery(track: Track): { query: string; artist?: string; durationSec?: number } {
  const artist = track.artists?.[0]?.name;
  const query = [artist, track.title].filter(Boolean).join(' ').trim() || track.title;
  const durationSec = track.durationMs ? Math.round(track.durationMs / 1000) : undefined;
  return { query, artist, durationSec };
}

// Resolve a playable stream for a track by title (+ first artist). Cached/deduped.
export async function resolveStreamCandidate(track: Track): Promise<StreamCandidate> {
  const key = resolveKey(track);
  const existing = resolveInflight.get(key);
  if (existing) {return existing;}

  const request = (async () => {
    const { query, artist, durationSec } = buildSearchQuery(track);

    let best = getCachedSearch(query, durationSec);
    if (!best) {
      const results = await withNetworkRetry(() => searchVideos(query));
      best = pickBestCandidate(results, query, durationSec, artist) ?? undefined;
      if (!best) throw new Error('No matching video found');
      setCachedSearch(query, best, durationSec);
    }

    let format = getCachedStream(best.id);
    if (!format) {
      try {
        format = await withNetworkRetry(() => extractFormat(best.id));
      } catch (err) {
        // The cached video id may itself be dead (removed/private) — drop the
        // match so the next attempt re-searches instead of retrying it forever.
        evictCachedSearch(query, durationSec);
        throw err;
      }
      setCachedStream(best.id, format);
    }
    const source: ProviderRef = { provider: PROVIDER, id: best.id };
    const durationMs = format.durationMs || (best.durationSec ? best.durationSec * 1000 : undefined);

    const stream: Stream = {
      url: format.url,
      protocol: 'https',
      mimeType: format.container === 'm4a' ? 'audio/mp4' : undefined,
      bitrateKbps: format.bitrateKbps,
      codec: format.codec,
      container: format.container,
      durationMs,
      source,
    };

    const candidate: StreamCandidate = {
      id: best.id,
      title: best.title,
      durationMs,
      stream,
      lastResolvedAtIso: new Date().toISOString(),
      failed: false,
      source,
    };

    return candidate;
  })();

  resolveInflight.set(key, request);
  try {
    return await request;
  } finally {
    resolveInflight.delete(key);
  }
}

// Fire-and-forget: warm the resolve cache for a track the user is likely to play
// next (e.g. top search results, the next queue item) so the eventual tap/skip
// is instant. Cheap no-op on an already-cached track; never throws.
export function prefetchStream(track: Track): void {
  if (!track?.source?.id) {return;}
  resolveStreamCandidate(track).catch(() => {});
}

// Return the track with a resolved stream attached. No-op if it already has one.
export async function withResolvedStream(track: Track): Promise<Track> {
  const hasStream = track.streamCandidates?.some((c) => !c.failed && c.stream?.url);
  if (hasStream) {return track;}

  const candidate = await resolveStreamCandidate(track);
  return { ...track, streamCandidates: [candidate] };
}

// Force a fresh stream resolution even if the track already carries a
// resolved candidate — used when playback actually failed on a URL that
// looked fine from the cache (CDN urls can be revoked earlier than the
// assumed TTL). Evicts the specific stream-cache row first so the resolve
// can't just hand back the same dead URL.
export async function refreshStreamCandidate(track: Track): Promise<Track> {
  // `track` is frequently a registry-recalled entry whose streamCandidates
  // were already stripped before being remembered (see usePlayback's
  // asMetadata) — in that case there's no track.streamCandidates[0] to read
  // an id from, so the eviction below silently never ran and this handed
  // back the exact same dead cached stream URL that just failed. Falling
  // back to the cached search mapping finds the same video id without
  // needing it to still be attached to the track.
  const { query, durationSec } = buildSearchQuery(track);
  const staleId = track.streamCandidates?.[0]?.source?.id ?? getCachedSearch(query, durationSec)?.id;
  if (staleId) {evictCachedStream(staleId);}
  const candidate = await resolveStreamCandidate(track);
  // Whatever was previously playing failed — that can be a missing/corrupt
  // local download just as easily as a dead stream URL. mapTrack.ts's
  // streamUrl() always prefers localFile over streamCandidates, so leaving a
  // (possibly now-missing) local file reference in the returned track would
  // silently undo this refresh by sending playback right back to it.
  const { localFile, ...rest } = track;
  return { ...rest, streamCandidates: [candidate] };
}
