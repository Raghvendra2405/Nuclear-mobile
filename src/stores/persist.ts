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
  setItem: async (name, value) => {
    try {
      await ensureDir(BASE);
      const uri = `${BASE}${name}.json`;
      // Write to a temp file then swap it in, rather than writing the final
      // path directly — an app kill mid-write can otherwise leave a
      // truncated/corrupt file at the path this store reads from on every
      // future launch.
      const tmpUri = `${uri}.tmp`;
      await FileSystem.writeAsStringAsync(tmpUri, value);
      await FileSystem.deleteAsync(uri, { idempotent: true });
      await FileSystem.moveAsync({ from: tmpUri, to: uri });
    } catch {
      // best-effort persistence; ignore write failures
    }
  },
  removeItem: async (name) => {
    try {
      await FileSystem.deleteAsync(`${BASE}${name}.json`, { idempotent: true });
    } catch {
      // ignore
    }
  },
};
