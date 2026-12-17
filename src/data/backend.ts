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

export class RecordingUnavailableError extends Error {}

export function playbackErrorMessage(err: unknown, fallback: string): string {
  if (isStreamNetworkError(err)) return 'Couldn’t reach the audio provider. Check your connection and try again.';
  if (err instanceof RecordingUnavailableError || errorCode(err) === 'E_YT_UNAVAILABLE') {
    return 'The original recording is unavailable.';
  }
  if (errorCode(err) === 'E_YT_EXTRACT') return 'Couldn’t load audio for this recording. Try again in a moment.';
  return fallback;
}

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

async function resolveRecording(track: Track, match: FlatCandidate): Promise<StreamCandidate> {
  const format = await resolveFormat(match.id).catch((err: unknown) => {
    if (errorCode(err) === 'E_YT_UNAVAILABLE') throw new RecordingUnavailableError('Recording unavailable');
    throw err;
  });
  const durationMs = format.durationMs || (match.durationSec ? match.durationSec * 1000 : undefined);
  if (!matchesDuration(track.durationMs, durationMs)) throw new RecordingUnavailableError('Recording length does not match');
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
    id: match.id, title: match.title, durationMs, stream,
    lastResolvedAtIso: new Date().toISOString(), failed: false, source,
  };
}

// Resolve a playable stream using a catalog recording ID or a validated match.
export async function resolveStreamCandidate(track: Track): Promise<StreamCandidate> {
  const key = resolveKey(track);
  const existing = resolveInflight.get(key);
  if (existing) {return existing;}

  const request = (async () => {
    const { query, cacheKey, durationSec } = buildSearchQuery(track);
    const original = recordingRef(track) ?? knownRecording(track) ?? getCachedSearch(cacheKey, durationSec);
    if (original) return resolveRecording(track, original);

    let musicMatches: FlatCandidate[] = [];
    try {
      const songs = await searchMusicTracks(query, 8);
      musicMatches = songs.flatMap((song) => recordingRef(song) ?? []);
    } catch (err) {
      if (errorCode(err) === NETWORK_ERROR_CODE) throw err;
    }

    const match = rankCandidates(track, musicMatches)[0] ??
      rankCandidates(track, await withNetworkRetry(() => searchVideos(query)))[0];
    if (!match) throw new RecordingUnavailableError('No matching recording found');
    setCachedSearch(cacheKey, match, durationSec);
    return resolveRecording(track, match);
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
export async function refreshStreamCandidate(track: Track, failedRecordingId?: string): Promise<Track> {
  const { cacheKey, durationSec } = buildSearchQuery(track);
  const saved = track.localFile?.mediaSource;
  const id = failedRecordingId ?? (saved?.provider === PROVIDER ? saved.id : undefined);
  const direct = recordingRef(track) ?? knownRecording(track);
  const match = direct ?? (id ? { id, title: track.title, channel: '', durationSec: durationSec ?? 0 } :
    getCachedSearch(cacheKey, durationSec));
  if (!match) throw new RecordingUnavailableError('No original recording to retry');
  evictCachedStream(match.id);
  const candidate = await resolveRecording(track, match);
  return { ...track, localFile: undefined, streamCandidates: [candidate] };
}
