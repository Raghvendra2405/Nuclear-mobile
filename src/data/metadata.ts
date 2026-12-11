// On-device metadata composition — the logic that used to live in the backend's
// route handlers (search with "song by artist" syntax, provider merge/rerank,
// recommendations enrichment), now running directly on the phone so browsing
// needs no server. Only stream resolution + the /stream proxy still hit the
// backend (see ./backend).

import type { SearchResults, Track } from '@nuclearplayer/model';

import { cached, cachedPersistent } from '../providers/cache';
import { getPlaylist, getTopPlaylists } from '../providers/deezer';
import {
  getAlbum,
  getArtist,
  getDashboard,
  getDiscovery,
  lookupArtwork,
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
import type {
  AlbumDetails,
  ArtistDetails,
  DashboardSection,
  Lyrics,
  PlaylistDetail,
  PlaylistSummary,
  SearchType,
} from './types';

const SUPPORTED_TYPES: SearchType[] = ['artists', 'albums', 'tracks'];

// "song by artist" — split on the LAST standalone " by " so titles containing
// "by" still work. null when the syntax isn't used.
function parseByQuery(q: string): { title: string; artist: string } | null {
  const m = q.match(/^(.+)\s+by\s+(.+)$/i);
  if (!m) return null;
  const title = (m[1] ?? '').trim();
  const artist = (m[2] ?? '').trim();
  return title && artist ? { title, artist } : null;
}

const includesCI = (haystack: string, needle: string): boolean =>
  haystack.toLowerCase().includes(needle.toLowerCase());

function dedupeTracks(tracks: Track[]): Track[] {
  const seen = new Set<string>();
  const out: Track[] = [];
  for (const t of tracks) {
    const key = `${(t.title ?? '').toLowerCase()}|${(t.artists?.[0]?.name ?? '').toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(t);
  }
  return out;
}

function rerankByTitleArtist(tracks: Track[], title: string, artist: string): Track[] {
  const score = (t: Track): number =>
    (includesCI(t.title ?? '', title) ? 2 : 0) +
    ((t.artists ?? []).some((a) => includesCI(a.name, artist)) ? 1 : 0);
  return tracks
    .map((t, i) => ({ t, i, s: score(t) }))
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .map((x) => x.t);
}

export async function searchMetadata(
  q: string,
  opts?: { types?: SearchType[]; limit?: number },
): Promise<SearchResults> {
  const query = q.trim();
  if (!query) return {};
  const limit = Math.min(Math.max(opts?.limit ?? 20, 1), 100);
  const effectiveTypes =
    opts?.types?.filter((t) => SUPPORTED_TYPES.includes(t)).length
      ? opts!.types!.filter((t) => SUPPORTED_TYPES.includes(t))
      : SUPPORTED_TYPES;

  const by = parseByQuery(query);
  const trackTerm = by ? `${by.title} ${by.artist}` : query;
  const entityTerm = by ? by.artist : query;

  return cached(
    `search:${query}:${effectiveTypes.join(',')}:${limit}`,
    60_000,
    async () => {
      const merged: SearchResults = {};
      const wantTracks = effectiveTypes.includes('tracks');
      const entityTypes = effectiveTypes.filter((t) => t !== 'tracks');
      // True once any provider call actually completes (even with zero
      // matches) — distinguishes "every provider is down right now" from "the
      // providers all genuinely found nothing." Without this, a total outage
      // returns the same empty SearchResults as a real no-match query, and
      // that false negative gets cached for 60s, showing "No results found"
      // instead of an error during the outage.
      let anySucceeded = false;

      // iTunes (metadata backbone), best-effort.
      try {
        if (by) {
          const [trackRes, entityRes] = await Promise.all([
            wantTracks ? search(trackTerm, ['tracks'], limit) : Promise.resolve({} as SearchResults),
            entityTypes.length ? search(entityTerm, entityTypes, limit) : Promise.resolve({} as SearchResults),
          ]);
          Object.assign(merged, entityRes, trackRes);
        } else {
          Object.assign(merged, await search(query, effectiveTypes, limit));
        }
        anySucceeded = true;
      } catch {
        // fall back to MusicBrainz below
      }

      // MusicBrainz. For "by", always merge a fielded lookup (surfaces obscure
      // exact matches iTunes ranks away); else only fill an empty type.
      if (wantTracks) {
        try {
          if (by) {
            const mbTracks = await searchMusicBrainzTracks(
              `recording:"${by.title}" AND artist:"${by.artist}"`,
              limit,
            );
            merged.tracks = dedupeTracks([...(merged.tracks ?? []), ...mbTracks]);
          } else if ((merged.tracks?.length ?? 0) === 0) {
            merged.tracks = await searchMusicBrainzTracks(query, limit);
          }
          anySucceeded = true;
        } catch {
          // best-effort
        }
      }
      if (effectiveTypes.includes('artists') && (merged.artists?.length ?? 0) === 0) {
        try {
          merged.artists = await searchMusicBrainzArtists(entityTerm, limit);
          anySucceeded = true;
        } catch {
          // best-effort
        }
      }
      if (effectiveTypes.includes('albums') && (merged.albums?.length ?? 0) === 0) {
        try {
          merged.albums = await searchMusicBrainzAlbums(entityTerm, limit);
          anySucceeded = true;
        } catch {
          // best-effort
        }
      }

      if (!anySucceeded) {
        throw new Error('All search providers are unreachable right now.');
      }

      if (by && merged.tracks?.length) {
        merged.tracks = rerankByTitleArtist(merged.tracks, by.title, by.artist);
      }
      return merged;
    },
  );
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
  cached(`dashboard:${country ? country.toLowerCase() : 'default'}`, 10 * 60 * 1000, () =>
    getDashboard(country ? country.toLowerCase() : undefined),
  );

export const getDiscoveryTracks = (artist: string, limit = 20): Promise<Track[]> =>
  getDiscovery(artist.trim(), Math.min(Math.max(limit, 1), 50));

export const getTopPlaylistsMeta = (limit = 20): Promise<PlaylistSummary[]> =>
  cached(`playlists:${limit}`, 30 * 60 * 1000, () => getTopPlaylists(Math.min(Math.max(limit, 1), 50)));

export const getPlaylistDetailMeta = (id: string): Promise<PlaylistDetail | null> =>
  cached(`playlist:${id.trim()}`, 10 * 60 * 1000, () => getPlaylist(id.trim()));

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
          result = await getArtistTopTracks(artist.trim(), lim);
        } catch {
          // fall through
        }
      }
      if (result.length === 0) {
        result = await getDiscovery(artist.trim(), lim);
      }
      // Last.fm ships no usable cover art — enrich missing artwork via iTunes.
      // Capped + cached: uncapped, this fired one uncached iTunes request per
      // missing-artwork track (up to `lim`, i.e. 50) — a burst of parallel
      // requests on every cold recommendation batch, slow and prone to
      // tripping iTunes's rate limit. Capped to the tracks actually visible
      // without scrolling; cached per title+artist so the same song doesn't
      // get looked up again across different recommendation batches.
      const ARTWORK_ENRICH_LIMIT = 8;
      await Promise.all(
        result.slice(0, ARTWORK_ENRICH_LIMIT).map(async (t) => {
          if (t.artwork?.items?.length) return;
          const artist = t.artists[0]?.name ?? '';
          const art = await cached(
            `artwork:${t.title.trim().toLowerCase()}:${artist.trim().toLowerCase()}`,
            7 * 24 * 60 * 60 * 1000,
            () => lookupArtwork(t.title, artist),
          );
          if (art) t.artwork = art;
        }),
      );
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
  cached(
    `lyrics:${title.trim().toLowerCase()}:${artist.trim().toLowerCase()}:${lyricsDurationBucket(durationSec)}`,
    60 * 60 * 1000,
    () => getLyrics(title.trim(), artist.trim(), durationSec),
  );
