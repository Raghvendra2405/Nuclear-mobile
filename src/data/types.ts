// Composite metadata shapes returned by the on-device providers. These mirror
// what the backend used to return as JSON (some use full Track[] where the
// model's Album/Artist refs would only carry TrackRef[]), so the screens consume
// them unchanged. Re-exported from ./backend for backwards-compatible imports.
import type {
  AlbumRef,
  ArtistCredit,
  ArtworkSet,
  ProviderRef,
  Track,
} from '@nuclearplayer/model';

export type ArtistDetails = {
  name: string;
  artwork?: ArtworkSet;
  genres?: string[];
  topTracks: Track[];
  albums: AlbumRef[];
  source: ProviderRef;
};

export type AlbumDetails = {
  title: string;
  artists: ArtistCredit[];
  tracks: Track[];
  releaseDate?: { precision: 'year' | 'month' | 'day'; dateIso: string };
  genres?: string[];
  artwork?: ArtworkSet;
  source: ProviderRef;
};

export type DashboardSection = { id: string; title: string; tracks: Track[] };

export type PlaylistSummary = {
  id: string;
  name: string;
  artwork?: ArtworkSet;
  trackCount?: number;
  source: ProviderRef;
};

export type PlaylistDetail = {
  name: string;
  artwork?: ArtworkSet;
  tracks: Track[];
  source: ProviderRef;
};

export type LyricLine = { timeMs: number; text: string };
export type Lyrics = { plain?: string; synced?: LyricLine[]; source: string };

export type SearchType = 'artists' | 'albums' | 'tracks';
export type SearchOptions = {
  types?: SearchType[];
  limit?: number;
  lyrics?: boolean;
  signal?: AbortSignal;
};
