// On-device metadata composition and provider fallback.

import type { SearchResults, Track } from '@nuclearplayer/model';

import { cached, cachedPersistent } from '../providers/cache';
import { getPlaylist, getTopPlaylists } from '../providers/deezer';
import {
  getAlbum,
  getArtist,
  getDashboard,
  getDiscovery,
  search,
} from '../providers/itunes';
import { getArtistTopTracks, getSimilarTracks, lastfmEnabled } from '../providers/lastfm';
import { getLyrics } from '../providers/lyrics';
import {
  getMusicBrainzAlbum,
  getMusicBrainzArtist,
  isMbid,
  searchMusicBrainzAlbums,
  searchMusicBrainzArtists,
  searchMusicBrainzTracks,
} from '../providers/musicbrainz';
import { containsPhrase, normalizeName } from './rank';
import type {
  AlbumDetails,
  ArtistDetails,
  DashboardSection,
  Lyrics,
  PlaylistDetail,
  PlaylistSummary,
  SearchOptions,
  SearchType,
} from './types';
import { searchMusicTracks } from './youtubeInnertube';

const SUPPORTED_TYPES: SearchType[] = ['artists', 'albums', 'tracks'];
const searchConsumers = new Map<string, Set<() => boolean>>();

async function cachedSearch(
  key: string,
  signal: AbortSignal | undefined,
  load: (checkActive: () => void) => Promise<SearchResults>,
): Promise<SearchResults> {
  const consumers = searchConsumers.get(key) ?? new Set<() => boolean>();
  const isActive = () => !signal?.aborted;
  consumers.add(isActive);
  searchConsumers.set(key, consumers);
  const checkActive = () => {
    if (![...consumers].some((active) => active())) throw new Error('Search superseded');
  };
  try {
    return await cached(key, 5 * 60_000, () => load(checkActive));
  } finally {
    consumers.delete(isActive);
    if (consumers.size === 0) searchConsumers.delete(key);
  }
}

// "song by artist" — split on the LAST standalone " by " so titles containing
// "by" still work. null when the syntax isn't used.
function parseByQuery(q: string): { title: string; artist: string } | null {
  const m = q.match(/^(.+)\s+by\s+(.+)$/i);
  if (!m) return null;
  const title = (m[1] ?? '').trim();
  const artist = (m[2] ?? '').trim();
  return title && artist ? { title, artist } : null;
}

function dedupeTracks(tracks: Track[]): Track[] {
  const seen = new Set<string>();
  const out: Track[] = [];
  for (const t of tracks) {
    const leadArtist = (t.artists?.[0]?.name ?? '').split(/\s+&\s+|[,·]/u)[0];
    const key = `${normalizeName(t.title)}|${normalizeName(leadArtist)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(t);
  }
  return out;
}

function rankSearch(tracks: Track[], title: string, artist: string): Track[] {
  return tracks.map((track) => {
    const name = normalizeName(track.title);
    const credits = normalizeName(track.artists.map(({ name }) => name).join(' '));
    const credited = !artist || containsPhrase(credits, artist);
    if (credited && name === title) return { track, score: 3 };
    if (credited && containsPhrase(name, title)) return { track, score: 2 };
    const combined = !artist && (containsPhrase(`${name} ${credits}`, title) ||
      containsPhrase(`${credits} ${name}`, title));
    return { track, score: combined ? 1 : 0 };
  }).sort((a, b) => b.score - a.score).filter(({ score }) => score > 0).map(({ track }) => track);
}

const fuzzyWords = (value: string): string => normalizeName(value).split(' ')
  .filter(Boolean).slice(0, 8).map((word) => word.length >= 4 ? `${word}~1` : word).join(' AND ');

export async function searchMetadata(
  q: string,
  opts?: SearchOptions,
): Promise<SearchResults> {
  const query = q.trim().replace(/\s+/gu, ' ');
  if (!query) return {};
  const limit = Math.min(Math.max(opts?.limit ?? 20, 1), 100);
  if (opts?.lyrics) {
    return cached(`lyrics-search:${query.toLowerCase()}:${limit}`, 5 * 60_000, async () => ({
      tracks: await searchMusicTracks(query, limit),
    }));
  }
  const requested = SUPPORTED_TYPES.filter((type) => opts?.types?.includes(type));
  const types = requested.length ? requested : SUPPORTED_TYPES;
  const by = parseByQuery(query);
  const trackTerm = by ? `${by.title} ${by.artist}` : query;
  const entityTerm = by ? by.artist : query;
  const title = normalizeName(by?.title ?? query);
  const artist = by ? normalizeName(by.artist) : '';

  async function searchCategory(type: SearchType, checkActive: () => void): Promise<SearchResults> {
    checkActive();
    const primary = await search(type === 'tracks' ? trackTerm : entityTerm, [type], limit).catch(() => null);
    if (type === 'artists') {
      if (primary?.artists?.length) return primary;
      checkActive();
      return { artists: await searchMusicBrainzArtists(entityTerm, limit) };
    }
    if (type === 'albums') {
      if (primary?.albums?.length) return primary;
      checkActive();
      return { albums: await searchMusicBrainzAlbums(entityTerm, limit) };
    }

    const tracks = primary?.tracks ?? [];
    const matches = rankSearch(tracks, title, artist);
    if (matches.length) return { tracks: dedupeTracks([...matches, ...tracks]).slice(0, limit) };

    checkActive();
    const catalog = await searchMusicTracks(trackTerm, limit).catch(() => null);
    if (catalog?.length) {
      return { tracks: dedupeTracks([...rankSearch(catalog, title, artist), ...catalog, ...tracks]).slice(0, limit) };
    }
    if (!title) return { tracks };
    checkActive();
    const titleClause = `(recording:"${title}" OR recording:(${fuzzyWords(title)}))`;
    const artistClause = artist ? ` AND (artist:"${artist}" OR artist:(${fuzzyWords(artist)}))` : '';
    try {
      const fallback = await searchMusicBrainzTracks(titleClause + artistClause, limit);
      return { tracks: dedupeTracks([...rankSearch(fallback, title, artist), ...fallback, ...tracks]).slice(0, limit) };
    } catch (err) {
      if (tracks.length) return { tracks };
      throw err;
    }
  }

  const results = await Promise.allSettled(types.map((type) =>
    cachedSearch(`search:${type}:${query.toLowerCase()}:${limit}`, opts?.signal, (check) =>
      searchCategory(type, check),
    ),
  ));
  const found = results.flatMap((result) => result.status === 'fulfilled' ? [result.value] : []);
  if (!found.length) throw new Error('Search providers are unavailable right now.');
  return Object.assign({}, ...found);
}

export const getArtistDetails = (id: string): Promise<ArtistDetails | null> =>
  cached(`artist:${id}`, 10 * 60 * 1000, () =>
    isMbid(id) ? getMusicBrainzArtist(id) : getArtist(id),
  );

export const getAlbumDetails = (id: string): Promise<AlbumDetails | null> =>
  cached(`album:${id}`, 10 * 60 * 1000, () =>
    isMbid(id) ? getMusicBrainzAlbum(id) : getAlbum(id),
  );

export const getDashboardSections = (country?: string): Promise<DashboardSection[]> =>
  cachedPersistent(`dashboard:${country ? country.toLowerCase() : 'default'}`, 30 * 60 * 1000, () =>
    getDashboard(country ? country.toLowerCase() : undefined),
  );

export const getDiscoveryTracks = (artist: string, limit = 20): Promise<Track[]> => {
  const name = artist.trim();
  const size = Math.min(Math.max(limit, 1), 50);
  return cached(`discovery:${name.toLowerCase()}:${size}`, 60 * 60_000, () => getDiscovery(name, size));
};

export const getTopPlaylistsMeta = (limit = 20): Promise<PlaylistSummary[]> =>
  cachedPersistent(`playlists:${limit}`, 30 * 60 * 1000, () => getTopPlaylists(Math.min(Math.max(limit, 1), 50)));

export const getPlaylistDetailMeta = (id: string): Promise<PlaylistDetail | null> =>
  cachedPersistent(`playlist:${id.trim()}`, 10 * 60 * 1000, () => getPlaylist(id.trim()));

export const getRecommendationsMeta = (
  artist: string,
  track?: string,
  limit = 20,
): Promise<Track[]> => {
  const lim = Math.min(Math.max(limit, 1), 50);
  // Persistent, not just in-memory: re-fetching "similar songs" from Last.fm
  // on every cold start wastes battery (radio wake) and data for no real
  // freshness benefit, so this survives app restarts. 24h, not forever —
  // recommendations do drift over time unlike a resolved video id.
  return cachedPersistent(
    `rec:${artist.trim().toLowerCase()}:${(track ?? '').trim().toLowerCase()}:${lim}`,
    24 * 60 * 60 * 1000,
    async () => {
      let result: Track[] = [];
      // Each earlier stage's failure is swallowed so the chain actually falls
      // through as intended — previously a transient Last.fm network error
      // on the first call threw straight out of this producer, skipping the
      // fallbacks entirely instead of trying them. The final stage is left
      // uncaught: if everything fails, this should throw rather than cache
      // an empty result for 24h.
      if (track?.trim() && lastfmEnabled()) {
        try {
          result = await getSimilarTracks(artist.trim(), track.trim(), lim);
        } catch {
          // fall through to the next source
        }
      }
      if (result.length === 0 && lastfmEnabled()) {
        try {
          result = await cached(`artist-top:${artist.trim().toLowerCase()}:${lim}`, 60 * 60_000,
            () => getArtistTopTracks(artist.trim(), lim));
        } catch {
          // fall through
        }
      }
      if (result.length === 0) {
        result = await getDiscoveryTracks(artist, lim);
      }
      return result;
    },
  );
};

// Bucketed to 5s, same tolerance as the YT resolve cache — different
// recordings of the same title+artist (radio edit vs. extended mix, etc.)
// can have different durations and genuinely different synced lyrics
// timing, so omitting duration from the key let them share one cached result.
const lyricsDurationBucket = (durationSec?: number): string =>
  durationSec == null ? '' : String(Math.round(durationSec / 5) * 5);

export const getLyricsMeta = (
  title: string,
  artist: string,
  durationSec?: number,
): Promise<Lyrics | null> =>
  cachedPersistent(
    `lyrics:${title.trim().toLowerCase()}:${artist.trim().toLowerCase()}:${lyricsDurationBucket(durationSec)}`,
    60 * 60 * 1000,
    () => getLyrics(title.trim(), artist.trim(), durationSec),
  );
