import * as SQLite from 'expo-sqlite';

type Entry = { value: unknown; expiresAt: number; staleUntil?: number };
const store = new Map<string, Entry>();
const inflight = new Map<string, Promise<unknown>>();
const MAX_ENTRIES = 256;
const STALE_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

function remember(key: string, entry: Entry): void {
  store.delete(key);
  store.set(key, entry);
  if (store.size > MAX_ENTRIES) {
    const oldest = store.keys().next().value;
    if (oldest !== undefined) store.delete(oldest);
  }
}

function share<T>(key: string, load: () => Promise<T>): Promise<T> {
  const existing = inflight.get(key);
  if (existing) return existing as Promise<T>;
  const request = Promise.resolve().then(load).finally(() => inflight.delete(key));
  inflight.set(key, request);
  return request;
}

export function cached<T>(key: string, ttlMs: number, produce: () => Promise<T>): Promise<T> {
  const hit = store.get(key);
  if (hit && hit.expiresAt > Date.now()) {
    remember(key, hit);
    return Promise.resolve(hit.value as T);
  }
  return share(key, async () => {
    const value = await produce();
    remember(key, { value, expiresAt: Date.now() + ttlMs });
    return value;
  });
}

let database: Promise<SQLite.SQLiteDatabase | null> | undefined;

function getDatabase() {
  database ??= SQLite.openDatabaseAsync('metadata-cache.db').then(async (db) => {
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS metadata_cache (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        expires_at INTEGER NOT NULL
      );
    `);
    await db.runAsync('DELETE FROM metadata_cache WHERE expires_at < ?', Date.now() - STALE_RETENTION_MS);
    return db;
  }).catch(() => null);
  return database;
}

export function cachedPersistent<T>(
  key: string,
  ttlMs: number,
  produce: () => Promise<T>,
): Promise<T> {
  const hit = store.get(key);
  if (hit && hit.expiresAt > Date.now()) {
    remember(key, hit);
    return Promise.resolve(hit.value as T);
  }
  return share(key, async () => {
    const db = await getDatabase();
    let stale = hit;
    try {
      const row = await db?.getFirstAsync<{ value: string; expires_at: number }>(
        'SELECT value, expires_at FROM metadata_cache WHERE key = ?', key,
      );
      if (row) {
        const entry = { value: JSON.parse(row.value), expiresAt: row.expires_at };
        if (entry.expiresAt > Date.now()) {
          remember(key, entry);
          return entry.value as T;
        }
        stale = entry;
      }
    } catch {
      // A broken cache entry can be repopulated from the provider.
    }
    let value: T;
    try {
      value = await produce();
    } catch (err) {
      const now = Date.now();
      const staleUntil = stale && (stale.staleUntil ?? stale.expiresAt + STALE_RETENTION_MS);
      if (!stale || staleUntil == null || staleUntil <= now) throw err;
      remember(key, { value: stale.value, expiresAt: Math.min(now + 30_000, staleUntil), staleUntil });
      return stale.value as T;
    }
    const expiresAt = Date.now() + ttlMs;
    remember(key, { value, expiresAt });
    await db?.runAsync(
      'INSERT OR REPLACE INTO metadata_cache (key, value, expires_at) VALUES (?, ?, ?)',
      key, JSON.stringify(value), expiresAt,
    ).catch(() => {});
    return value;
  });
}
