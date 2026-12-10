// MusicBrainz provider (keyless) — broadens search coverage for obscure/regional
// tracks iTunes misses, and backs artist/album pages for MB ids. Cover art via a
// constructed Cover Art Archive URL (no extra request; may 404 silently). A
// descriptive User-Agent is required.

import type {
  AlbumRef,
  ArtistRef,
  ArtworkSet,
  ProviderRef,
  Track,
} from '@nuclearplayer/model';

import type { AlbumDetails, ArtistDetails } from '../data/types';
import { fetchT } from './http';

const API = 'https://musicbrainz.org/ws/2';
const UA = 'NuclearMobile/0.1 (https://github.com/nukeop/nuclear)';
const PROVIDER = 'musicbrainz';

type MbArtistCredit = { name: string; artist?: { id: string; name: string } };
type MbRelease = {
  id: string;
  title?: string;
  'release-group'?: { id: string; 'primary-type'?: string };
};
type MbRecording = {
  id: string;
  title: string;
  length?: number;
  'artist-credit'?: MbArtistCredit[];
  releases?: MbRelease[];
};

const ref = (id: string, url?: string): ProviderRef => ({ provider: PROVIDER, id, url });

const coverArt = (releaseGroupId?: string): ArtworkSet | undefined => {
  if (!releaseGroupId) return undefined;
  return {
    items: [
      {
        url: `https://coverartarchive.org/release-group/${releaseGroupId}/front-500`,
        width: 500,
        height: 500,
        purpose: 'cover',
      },
    ],
  };
};

const toTrack = (r: MbRecording): Track => {
  const credits = r['artist-credit'] ?? [];
  const release = r.releases?.[0];
  const rgid = release?.['release-group']?.id;
  const artwork = coverArt(rgid);
  return {
    title: r.title,
    artists: credits.map((c) => ({
      name: c.artist?.name ?? c.name,
      roles: ['main'],
      source: ref(c.artist?.id ?? ''),
    })),
    album: release
      ? { title: release.title ?? '', artwork, source: ref(rgid ?? release.id) }
      : undefined,
    durationMs: r.length,
    artwork,
    source: ref(r.id, `https://musicbrainz.org/recording/${r.id}`),
  };
};

const MBID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isMbid = (id: string): boolean => MBID_RE.test(id);

// MusicBrainz rate-limits (~1 req/sec → 503); retry once after a short wait.
// Only a clean 404 means "genuinely not found" — a network failure or other
// server error throws instead of returning null, so callers wrapped in
// cached()/cachedPersistent() don't cache a transient hiccup as a permanent
// negative result for the full TTL.
const mbFetch = async <T>(path: string, retries = 2): Promise<T | null> => {
  let res: Response;
  try {
    // retries=0 — fetchT's own built-in retry would otherwise stack with
    // this function's own (already-tuned, 503-aware) retry loop below.
    res = await fetchT(`${API}/${path}`, { headers: { 'User-Agent': UA } }, 12_000, 0);
  } catch (err) {
    if (retries > 0) {
      await new Promise((r) => setTimeout(r, 800));
      return mbFetch<T>(path, retries - 1);
    }
    throw err;
  }
  if (res.status === 503 && retries > 0) {
    await new Promise((r) => setTimeout(r, 1300));
    return mbFetch<T>(path, retries - 1);
  }
  if (res.status === 404) {return null;}
  if (!res.ok) {
    throw new Error(`MusicBrainz request failed: ${res.status}`);
  }
  return (await res.json()) as T;
};

export const searchMusicBrainzTracks = async (query: string, limit: number): Promise<Track[]> => {
  const json = await mbFetch<{ recordings?: MbRecording[] }>(
    `recording?query=${encodeURIComponent(query)}&fmt=json&limit=${limit}`,
  );
  return (json?.recordings ?? [])
    .filter((r) => !/\b(mashup|megamix|medley|nonstop|jukebox)\b/i.test(r.title))
    .filter((r) => {
      const a = r['artist-credit']?.[0]?.artist?.name ?? r['artist-credit']?.[0]?.name ?? '';
      return a.toLowerCase() !== 'various artists';
    })
    .map(toTrack);
};

type MbArtist = { id: string; name: string; disambiguation?: string };
type MbReleaseGroup = {
  id: string;
  title: string;
  'artist-credit'?: MbArtistCredit[];
  'first-release-date'?: string;
  'primary-type'?: string;
};

const artistToRef = (a: MbArtist): ArtistRef => ({
  name: a.name,
  disambiguation: a.disambiguation || undefined,
  source: ref(a.id, `https://musicbrainz.org/artist/${a.id}`),
});

const rgToAlbumRef = (rg: MbReleaseGroup): AlbumRef => ({
  title: rg.title,
  artists: (rg['artist-credit'] ?? []).map((c) => ({
    name: c.artist?.name ?? c.name,
    source: ref(c.artist?.id ?? ''),
  })),
  artwork: coverArt(rg.id),
  source: ref(rg.id, `https://musicbrainz.org/release-group/${rg.id}`),
});

export const searchMusicBrainzArtists = async (
  query: string,
  limit: number,
): Promise<ArtistRef[]> => {
  const json = await mbFetch<{ artists?: MbArtist[] }>(
    `artist?query=${encodeURIComponent(query)}&fmt=json&limit=${limit}`,
  );
  return (json?.artists ?? []).map(artistToRef);
};

export const searchMusicBrainzAlbums = async (
  query: string,
  limit: number,
): Promise<AlbumRef[]> => {
  const json = await mbFetch<{ 'release-groups'?: MbReleaseGroup[] }>(
    `release-group?query=${encodeURIComponent(query)}&fmt=json&limit=${limit}`,
  );
  return (json?.['release-groups'] ?? [])
    .filter((rg) => !rg['primary-type'] || /album|ep|single/i.test(rg['primary-type']))
    .map(rgToAlbumRef);
};

export const getMusicBrainzArtist = async (mbid: string): Promise<ArtistDetails | null> => {
  const artist = await mbFetch<MbArtist & { 'release-groups'?: MbReleaseGroup[] }>(
    `artist/${mbid}?inc=release-groups&fmt=json`,
  );
  if (!artist) return null;
  const albums = (artist['release-groups'] ?? [])
    .filter((rg) => !rg['primary-type'] || /album|ep/i.test(rg['primary-type']))
    .sort((a, b) => (b['first-release-date'] ?? '').localeCompare(a['first-release-date'] ?? ''))
    .map(rgToAlbumRef);
  return {
    name: artist.name,
    artwork: albums[0]?.artwork,
    genres: undefined,
    topTracks: [],
    albums,
    source: ref(mbid, `https://musicbrainz.org/artist/${mbid}`),
  };
};

type MbTrack = {
  title?: string;
  number?: string;
  position?: number;
  length?: number;
  recording?: { id: string; title?: string; length?: number };
  'artist-credit'?: MbArtistCredit[];
};
type MbFullRelease = {
  id: string;
  title?: string;
  date?: string;
  'artist-credit'?: MbArtistCredit[];
  media?: { tracks?: MbTrack[] }[];
};

export const getMusicBrainzAlbum = async (releaseGroupMbid: string): Promise<AlbumDetails | null> => {
  const json = await mbFetch<{ releases?: MbFullRelease[] }>(
    `release?release-group=${releaseGroupMbid}&inc=recordings+artist-credits&limit=25&fmt=json`,
  );
  const releases = json?.releases ?? [];
  if (releases.length === 0) return null;
  const release = releases.reduce((best, r) => {
    const count = (r.media ?? []).reduce((n, m) => n + (m.tracks?.length ?? 0), 0);
    const bestCount = (best.media ?? []).reduce((n, m) => n + (m.tracks?.length ?? 0), 0);
    return count > bestCount ? r : best;
  });
  const artwork = coverArt(releaseGroupMbid);
  const albumArtists = (release['artist-credit'] ?? []).map((c) => ({
    name: c.artist?.name ?? c.name,
    roles: ['main'],
    source: ref(c.artist?.id ?? ''),
  }));
  const tracks: Track[] = (release.media ?? []).flatMap((m) =>
    (m.tracks ?? []).map((t) => ({
      title: t.title ?? t.recording?.title ?? 'Unknown',
      artists: (t['artist-credit'] ?? release['artist-credit'] ?? []).map((c) => ({
        name: c.artist?.name ?? c.name,
        roles: ['main'],
        source: ref(c.artist?.id ?? ''),
      })),
      album: { title: release.title ?? '', artwork, source: ref(releaseGroupMbid) },
      durationMs: t.length ?? t.recording?.length,
      trackNumber: t.position ?? (t.number ? Number(t.number) : undefined),
      artwork,
      source: ref(t.recording?.id ?? '', undefined),
    })),
  );
  return {
    title: release.title ?? 'Unknown album',
    artists: albumArtists,
    tracks,
    releaseDate: release.date ? { precision: 'day', dateIso: release.date } : undefined,
    artwork,
    source: ref(releaseGroupMbid, `https://musicbrainz.org/release-group/${releaseGroupMbid}`),
  };
};
