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
    try {
      const uri = `${BASE}${name}.json`;
      const info = await FileSystem.getInfoAsync(uri);
      return info.exists ? await FileSystem.readAsStringAsync(uri) : null;
    } catch {
      return null;
    }
  },
  setItem: async (name, value) => {
    try {
      await ensureDir(BASE);
      await FileSystem.writeAsStringAsync(`${BASE}${name}.json`, value);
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
