// Tiny in-memory TTL cache to make repeat metadata requests instant (search,
// dashboard, artist/album, playlists, lyrics). Lives for the app process;
// cleared on cold start.
import * as SQLite from 'expo-sqlite';

type Entry = { value: unknown; expiresAt: number };
const store = new Map<string, Entry>();

export async function cached<T>(
  key: string,
  ttlMs: number,
  produce: () => Promise<T>,
): Promise<T> {
  const hit = store.get(key);
  if (hit && hit.expiresAt > Date.now()) {
    return hit.value as T;
  }
  const value = await produce();
  store.set(key, { value, expiresAt: Date.now() + ttlMs });
  if (store.size > 500) {
    const now = Date.now();
    for (const [k, v] of store) if (v.expiresAt <= now) store.delete(k);
  }
  return value;
}

// Persistent counterpart for metadata worth surviving an app restart
// (currently just recommendations — re-fetching "similar songs" from
// Last.fm on every cold start burns both battery (radio wake) and data for
// no real freshness benefit). Same in-memory layer still sits in front via
// the caller using `cached()` first; this is the cold-start fallback.
const db = SQLite.openDatabaseSync('metadata-cache.db');
db.execSync(`
  CREATE TABLE IF NOT EXISTS metadata_cache (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  );
`);
db.runSync('DELETE FROM metadata_cache WHERE expires_at < ?', Date.now());

export async function cachedPersistent<T>(
  key: string,
  ttlMs: number,
  produce: () => Promise<T>,
): Promise<T> {
  const row = db.getFirstSync<{ value: string; expires_at: number }>(
    'SELECT value, expires_at FROM metadata_cache WHERE key = ?',
    key,
  );
  if (row && row.expires_at > Date.now()) {
    return JSON.parse(row.value) as T;
  }
  const value = await produce();
  db.runSync(
    'INSERT OR REPLACE INTO metadata_cache (key, value, expires_at) VALUES (?, ?, ?)',
    key,
    JSON.stringify(value),
    Date.now() + ttlMs,
  );
  return value;
}
