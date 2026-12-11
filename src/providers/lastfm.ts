// Last.fm provider — recommendations ("similar tracks" / artist top tracks).
// Enabled when EXPO_PUBLIC_LASTFM_API_KEY is set (read-only key, safe to embed).

import type { ArtworkSet, ProviderRef, Track } from '@nuclearplayer/model';

import { fetchT, qs } from './http';

const API = 'https://ws.audioscrobbler.com/2.0/';
const PROVIDER = 'lastfm';
const KEY = process.env.EXPO_PUBLIC_LASTFM_API_KEY;

export const lastfmEnabled = (): boolean => !!KEY;

type LastfmImage = { '#text'?: string; size?: string };
type LastfmSimilar = { name: string; artist?: { name: string }; image?: LastfmImage[] };

const ref = (id: string): ProviderRef => ({ provider: PROVIDER, id });
// \p{L}/\p{N} (Unicode letter/number), not a-z0-9 — the ASCII-only version
// stripped entire non-Latin names down to nothing (and accented Latin names
// down to their unaccented skeleton), so two different tracks could collide
// on the same slug and get treated as the same track id downstream (shared
// download/stream-lookup/dedup entries).
const slug = (s: string): string =>
  s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/(^-|-$)/g, '');

// Last.fm's "no image" placeholder hash — treat as no artwork.
const PLACEHOLDER = '2a96cbd8b46e442fc41c2b86b821562f';

const imageToArtwork = (images?: LastfmImage[]): ArtworkSet | undefined => {
  const url = images?.[images.length - 1]?.['#text'];
  if (!url || url.includes(PLACEHOLDER)) return undefined;
  return { items: [{ url, purpose: 'cover' }] };
};

const toTrack = (t: LastfmSimilar): Track => {
  const artist = t.artist?.name ?? '';
  const id = `${slug(artist)}--${slug(t.name)}`;
  return {
    title: t.name,
    artists: artist ? [{ name: artist, roles: ['main'], source: ref(slug(artist)) }] : [],
    artwork: imageToArtwork(t.image),
    source: ref(id),
  };
};

export const getSimilarTracks = async (
  artist: string,
  track: string,
  limit = 20,
): Promise<Track[]> => {
  if (!KEY) return [];
  const url = `${API}?${qs({
    method: 'track.getsimilar',
    artist,
    track,
    api_key: KEY,
    format: 'json',
    limit,
    autocorrect: '1',
  })}`;
  const res = await fetchT(url);
  if (!res.ok) return [];
  const json = (await res.json()) as { similartracks?: { track?: LastfmSimilar[] } };
  return (json.similartracks?.track ?? []).map(toTrack).filter((t) => t.artists.length > 0);
};

export const getArtistTopTracks = async (artist: string, limit = 20): Promise<Track[]> => {
  if (!KEY) return [];
  const url = `${API}?${qs({
    method: 'artist.gettoptracks',
    artist,
    api_key: KEY,
    format: 'json',
    limit,
    autocorrect: '1',
  })}`;
  const res = await fetchT(url);
  if (!res.ok) return [];
  const json = (await res.json()) as { toptracks?: { track?: LastfmSimilar[] } };
  return (json.toptracks?.track ?? []).map(toTrack).filter((t) => t.artists.length > 0);
};
