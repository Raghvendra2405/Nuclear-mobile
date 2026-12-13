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
  LyricLine,
  Lyrics,
  PlaylistDetail,
  PlaylistSummary,
  SearchOptions,
  SearchType,
} from './types';
import { knownRecording, matchesDuration, playableLocalFile, rankCandidates } from './rank';
import { extractFormat, searchVideos, type ExtractedFormat, type FlatCandidate } from './ytExtractor';
import { searchMusicTracks } from './youtubeInnertube';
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
  opts?: SearchOptions,
): Promise<SearchResults> {
  return searchMetadata(query, opts);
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
const extractInflight = new Map<string, Promise<ExtractedFormat>>();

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

export const isStreamNetworkError = (err: unknown): boolean => errorCode(err) === NETWORK_ERROR_CODE;

async function withNetworkRetry<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (errorCode(err) !== NETWORK_ERROR_CODE) {throw err;}
    await new Promise((resolve) => setTimeout(resolve, NETWORK_RETRY_DELAY_MS));
    return fn();
  }
}

function resolveFormat(videoId: string): Promise<ExtractedFormat> {
  const existing = extractInflight.get(videoId);
  if (existing) return existing;
  const cached = getCachedStream(videoId);
  if (cached) return Promise.resolve(cached);
  const request = withNetworkRetry(() => extractFormat(videoId)).then((format) => {
    setCachedStream(videoId, format);
    return format;
  }).finally(() => extractInflight.delete(videoId));
  extractInflight.set(videoId, request);
  return request;
}

// Shared by resolveStreamCandidate and refreshStreamCandidate so both agree
// on exactly how a track maps to a search-cache key.
function buildSearchQuery(track: Track) {
  const artist = track.artists?.[0]?.name;
  const query = [artist, track.title].filter(Boolean).join(' ').trim() || track.title;
  const durationSec = track.durationMs ? Math.round(track.durationMs / 1000) : undefined;
  return { query, cacheKey: `${resolveKey(track)}:${query}`, durationSec };
}

function recordingRef(track: Track): FlatCandidate | undefined {
  if (track.source.provider !== PROVIDER || !/^[\w-]{11}$/.test(track.source.id)) return undefined;
  return {
    id: track.source.id,
    title: track.title,
    channel: track.artists.map(({ name }) => name).join(' & '),
    durationSec: track.durationMs ? Math.round(track.durationMs / 1000) : 0,
  };
}

// Resolve a playable stream using a catalog recording ID or a validated match.
export async function resolveStreamCandidate(track: Track): Promise<StreamCandidate> {
  const key = resolveKey(track);
  const existing = resolveInflight.get(key);
  if (existing) {return existing;}

  const request = (async () => {
    const { query, cacheKey, durationSec } = buildSearchQuery(track);
    const attempted = new Set<string>();
    let failure: unknown = new Error('No matching recording found');

    async function tryRecording(match: FlatCandidate): Promise<StreamCandidate | undefined> {
      if (attempted.has(match.id)) return undefined;
      attempted.add(match.id);
      try {
        const format = await resolveFormat(match.id);
        const durationMs = format.durationMs || (match.durationSec ? match.durationSec * 1000 : undefined);
        if (!matchesDuration(track.durationMs, durationMs)) throw new Error('Recording length does not match');

        const source: ProviderRef = { provider: PROVIDER, id: match.id };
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
        return {
          id: match.id,
          title: match.title,
          durationMs,
          stream,
          lastResolvedAtIso: new Date().toISOString(),
          failed: false,
          source,
        };
      } catch (err) {
        // A network outage does not invalidate a previously verified match.
        if (errorCode(err) === NETWORK_ERROR_CODE) throw err;
        failure = err;
        return undefined;
      }
    }

    const direct = knownRecording(track) ?? recordingRef(track);
    if (direct) {
      const resolved = await tryRecording(direct);
      if (resolved) return resolved;
      throw failure;
    }

    const cachedMatch = getCachedSearch(cacheKey, durationSec);
    if (cachedMatch) {
      const resolved = await tryRecording(cachedMatch);
      if (resolved) return resolved;
      evictCachedSearch(cacheKey, durationSec);
    }

    async function tryMatches(candidates: FlatCandidate[]): Promise<StreamCandidate | undefined> {
      const matches = rankCandidates(track, candidates).filter(({ id }) => !attempted.has(id));
      for (const match of matches.slice(0, 2)) {
        const resolved = await tryRecording(match);
        if (resolved) {
          setCachedSearch(cacheKey, match, durationSec);
          return resolved;
        }
      }
      return undefined;
    }

    try {
      const songs = await searchMusicTracks(query, 8);
      const resolved = await tryMatches(songs.flatMap((song) => recordingRef(song) ?? []));
      if (resolved) return resolved;
    } catch (err) {
      if (errorCode(err) === NETWORK_ERROR_CODE) throw err;
      failure = err;
    }

    const resolved = await tryMatches(await withNetworkRetry(() => searchVideos(query)));
    if (resolved) return resolved;
    throw failure;
  })();

  resolveInflight.set(key, request);
  try {
    return await request;
  } finally {
    resolveInflight.delete(key);
  }
}

// Resolve fresh URLs via the cache and ignore resolver state from older app versions.
export async function withResolvedStream(track: Track): Promise<Track> {
  if (playableLocalFile(track)?.fileUri) return track;
  const candidate = await resolveStreamCandidate(track);
  return { ...track, localFile: undefined, streamCandidates: [candidate] };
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
  const { cacheKey, durationSec } = buildSearchQuery(track);
  const staleId = (knownRecording(track) ?? recordingRef(track))?.id ??
    getCachedSearch(cacheKey, durationSec)?.id;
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
