import * as FileSystem from 'expo-file-system/legacy';
import type { StateStorage } from 'zustand/middleware';

// App data lives under <documentDirectory>/nuclear/. Store state is persisted as
// JSON files here; downloaded audio goes in the downloads/ subfolder.
const BASE = `${FileSystem.documentDirectory}nuclear/`;

export const DOWNLOADS_DIR = `${BASE}downloads/`;

export const ensureDir = async (dir: string): Promise<void> => {
  const info = await FileSystem.getInfoAsync(dir);
  if (!info.exists) {
    await FileSystem.makeDirectoryAsync(dir, { intermediates: true });
  }
};

// Every write for a given store name is funneled through here, one at a time.
// Without this, two overlapping setItem calls for the same name (a store that
// changes faster than the previous write finished) shared one fixed ".tmp"
// path — the second call's write/delete/move could interleave with the
// first's, and the known-reachable ordering left the final uri deleted with
// no replacement ever landing (the second call's move failing because the
// first had already consumed the shared tmp file). Serializing per name makes
// each write fully complete before the next one starts, which removes the
// interleaving entirely.
const writeQueues = new Map<string, Promise<void>>();

function enqueue(name: string, task: () => Promise<void>): Promise<void> {
  const prev = writeQueues.get(name) ?? Promise.resolve();
  const next = prev.then(task, task);
  writeQueues.set(name, next);
  return next;
}

// zustand persist storage backed by the filesystem (one JSON file per store).
export const fileStorage: StateStorage = {
  getItem: async (name) => {
    const uri = `${BASE}${name}.json`;
    try {
      const info = await FileSystem.getInfoAsync(uri);
      if (!info.exists) {return null;}
      const raw = await FileSystem.readAsStringAsync(uri);
      JSON.parse(raw); // validate before handing off — zustand's own parse
      // failure is swallowed silently with no logging or cleanup, so a
      // corrupt file (e.g. from being killed mid-write) would otherwise
      // reset the store with zero diagnostics, forever, on every launch.
      return raw;
    } catch (err) {
      console.warn(`[persist] ${name}.json is corrupt or unreadable, resetting:`, err);
      await FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => {});
      return null;
    }
  },
  setItem: (name, value) =>
    enqueue(name, async () => {
      try {
        await ensureDir(BASE);
        const uri = `${BASE}${name}.json`;
        // Write to a uniquely-named temp file then swap it in, rather than
        // writing the final path directly — an app kill mid-write can
        // otherwise leave a truncated/corrupt file at the path this store
        // reads from on every future launch. Unique per call (not just
        // per-name) so even a write that somehow races outside the queue
        // above can't collide with another's temp file.
        const tmpUri = `${uri}.${Date.now()}-${Math.random().toString(36).slice(2)}.tmp`;
        await FileSystem.writeAsStringAsync(tmpUri, value);
        await FileSystem.deleteAsync(uri, { idempotent: true });
        await FileSystem.moveAsync({ from: tmpUri, to: uri });
      } catch {
        // best-effort persistence; ignore write failures
      }
    }),
  removeItem: (name) =>
    enqueue(name, async () => {
      try {
        await FileSystem.deleteAsync(`${BASE}${name}.json`, { idempotent: true });
      } catch {
        // ignore
      }
    }),
};
