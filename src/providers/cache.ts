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
//
// This runs at module-import time — reachable from index.js's very first
// static import, before Expo Router (or even AppRegistry) has done anything.
// An uncaught exception here (corrupt db file, disk full, schema mismatch)
// would otherwise crash the whole bundle before even the sign-in screen can
// render. Falling back to `db = null` degrades to "no persistent cache"
// instead, which is a cosmetic loss, not a startup blocker.
let db: SQLite.SQLiteDatabase | null = null;
try {
  db = SQLite.openDatabaseSync('metadata-cache.db');
  db.execSync(`
    CREATE TABLE IF NOT EXISTS metadata_cache (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      expires_at INTEGER NOT NULL
    );
  `);
  db.runSync('DELETE FROM metadata_cache WHERE expires_at < ?', Date.now());
} catch (err) {
  console.warn('[cache] metadata-cache.db failed to open/init, persistent cache disabled:', err);
  db = null;
}

export async function cachedPersistent<T>(
  key: string,
  ttlMs: number,
  produce: () => Promise<T>,
): Promise<T> {
  if (!db) {return produce();}
  try {
    const row = db.getFirstSync<{ value: string; expires_at: number }>(
      'SELECT value, expires_at FROM metadata_cache WHERE key = ?',
      key,
    );
    if (row && row.expires_at > Date.now()) {
      return JSON.parse(row.value) as T;
    }
  } catch {
    // Fall through to re-producing the value below.
  }
  const value = await produce();
  try {
    db.runSync(
      'INSERT OR REPLACE INTO metadata_cache (key, value, expires_at) VALUES (?, ?, ?)',
      key,
      JSON.stringify(value),
      Date.now() + ttlMs,
    );
  } catch {
    // Best-effort cache write; the value is still returned either way.
  }
  return value;
}
