// Two-layer persistent resolve cache (SQLite — scales fine to 10k+ rows,
// unlike AsyncStorage/JSON-file approaches). Survives app restarts.
//
// Layer 1 (search_cache): "artist title" query -> matched video id + flat
// metadata. No expiry — a video id doesn't go stale on its own. Self-heals:
// if extraction later fails (video removed/private), the caller evicts this
// row so the next resolve re-searches instead of retrying a dead id forever.
//
// Layer 2 (stream_cache): video id -> resolved CDN stream. TTL-bound — the
// actual googlevideo URL expires in ~6h, so entries are kept well under that.
import * as SQLite from 'expo-sqlite';

import type { ExtractedFormat, FlatCandidate } from './ytExtractor';

const STREAM_TTL_MS = 5 * 60 * 60 * 1000; // 5h — safely under the ~6h CDN URL lifetime.

const db = SQLite.openDatabaseSync('resolve-cache.db');

db.execSync(`
  CREATE TABLE IF NOT EXISTS search_cache (
    query TEXT PRIMARY KEY,
    video_id TEXT NOT NULL,
    title TEXT NOT NULL,
    channel TEXT NOT NULL,
    duration_sec REAL,
    cached_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS stream_cache (
    video_id TEXT PRIMARY KEY,
    url TEXT NOT NULL,
    codec TEXT NOT NULL,
    container TEXT NOT NULL,
    bitrate_kbps REAL NOT NULL,
    duration_ms REAL NOT NULL,
    cached_at INTEGER NOT NULL
  );
`);

// Duration is part of the key, not just the query text — two tracks can share
// an identical "artist title" (a radio edit vs. an extended/live version) but
// resolve to a genuinely different video. Bucketed to 5s to tolerate minor
// metadata imprecision without fragmenting the cache for near-identical durations.
const durationBucket = (durationSec?: number): string =>
  durationSec == null ? '' : String(Math.round(durationSec / 5) * 5);

const normQuery = (query: string, durationSec?: number): string =>
  `${query.trim().toLowerCase()}::${durationBucket(durationSec)}`;

type SearchRow = {
  video_id: string;
  title: string;
  channel: string;
  duration_sec: number | null;
};

export function getCachedSearch(query: string, durationSec?: number): FlatCandidate | undefined {
  const row = db.getFirstSync<SearchRow>(
    'SELECT video_id, title, channel, duration_sec FROM search_cache WHERE query = ?',
    normQuery(query, durationSec),
  );
  if (!row) {return undefined;}
  return {
    id: row.video_id,
    title: row.title,
    channel: row.channel,
    durationSec: row.duration_sec ?? 0,
  };
}

export function setCachedSearch(query: string, candidate: FlatCandidate, durationSec?: number): void {
  db.runSync(
    `INSERT OR REPLACE INTO search_cache (query, video_id, title, channel, duration_sec, cached_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    normQuery(query, durationSec),
    candidate.id,
    candidate.title,
    candidate.channel,
    candidate.durationSec,
    Date.now(),
  );
}

// Called when a cached video id turns out to be dead (extraction failed) so
// the next attempt re-searches instead of retrying the same id forever.
export function evictCachedSearch(query: string, durationSec?: number): void {
  db.runSync('DELETE FROM search_cache WHERE query = ?', normQuery(query, durationSec));
}

type StreamRow = {
  url: string;
  codec: string;
  container: string;
  bitrate_kbps: number;
  duration_ms: number;
  cached_at: number;
};

export function getCachedStream(videoId: string): ExtractedFormat | undefined {
  const row = db.getFirstSync<StreamRow>(
    'SELECT url, codec, container, bitrate_kbps, duration_ms, cached_at FROM stream_cache WHERE video_id = ?',
    videoId,
  );
  if (!row || Date.now() - row.cached_at >= STREAM_TTL_MS) {return undefined;}
  return {
    url: row.url,
    codec: row.codec,
    container: row.container,
    bitrateKbps: row.bitrate_kbps,
    durationMs: row.duration_ms,
  };
}

// Called when a cached stream URL turns out to be dead despite still being
// within its TTL (CDN urls can be revoked early) — drops it so the next
// resolve does a fresh extraction instead of handing back the same dead URL.
export function evictCachedStream(videoId: string): void {
  db.runSync('DELETE FROM stream_cache WHERE video_id = ?', videoId);
}

export function setCachedStream(videoId: string, format: ExtractedFormat): void {
  db.runSync(
    `INSERT OR REPLACE INTO stream_cache (video_id, url, codec, container, bitrate_kbps, duration_ms, cached_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    videoId,
    format.url,
    format.codec,
    format.container,
    format.bitrateKbps,
    format.durationMs,
    Date.now(),
  );
}

// Sweep of expired stream rows — cheap no-op if nothing's expired.
// search_cache rows have no TTL and are left for evictCachedSearch to remove
// individually.
export function sweepExpiredStreams(): void {
  db.runSync('DELETE FROM stream_cache WHERE cached_at < ?', Date.now() - STREAM_TTL_MS);
}

// Run once per app launch (module init) rather than on a timer — this is a
// mobile app, not a long-lived server process.
sweepExpiredStreams();
