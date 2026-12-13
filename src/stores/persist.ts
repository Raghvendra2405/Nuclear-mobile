import * as FileSystem from 'expo-file-system/legacy';
import type { StateStorage } from 'zustand/middleware';

const BASE = `${FileSystem.documentDirectory}nuclear/`;
export const DOWNLOADS_DIR = `${BASE}downloads/`;

export const ensureDir = async (dir: string): Promise<void> => {
  const info = await FileSystem.getInfoAsync(dir);
  if (!info.exists) await FileSystem.makeDirectoryAsync(dir, { intermediates: true });
};

type PendingWrite = { value: string | null; finished: Promise<void> };
const pendingWrites = new Map<string, PendingWrite>();
const persisted = new Map<string, string | null>();

async function writeSnapshot(name: string, value: string | null): Promise<void> {
  const uri = `${BASE}${name}.json`;
  const temp = `${uri}.tmp`;
  if (value === null) {
    await FileSystem.deleteAsync(temp, { idempotent: true });
    await FileSystem.deleteAsync(uri, { idempotent: true });
    return;
  }
  await ensureDir(BASE);
  await FileSystem.writeAsStringAsync(temp, value);
  await FileSystem.deleteAsync(uri, { idempotent: true });
  await FileSystem.moveAsync({ from: temp, to: uri });
}

function enqueue(name: string, value: string | null): Promise<void> {
  const pending = pendingWrites.get(name);
  if (pending) {
    pending.value = value;
    return pending.finished;
  }
  if (persisted.get(name) === value) return Promise.resolve();

  // Keep the newest snapshot behind each active write. Transient download
  // states often serialize to identical completed-download data.
  const finished = Promise.resolve().then(async () => {
    let written: string | null;
    do {
      written = entry.value;
      if (persisted.get(name) === written) continue;
      try {
        await writeSnapshot(name, written);
        persisted.set(name, written);
      } catch {
        persisted.delete(name);
      }
    } while (written !== entry.value);
    pendingWrites.delete(name);
  });
  const entry: PendingWrite = { value, finished };
  pendingWrites.set(name, entry);
  return finished;
}

async function readSnapshot(uri: string): Promise<string | null> {
  try {
    const info = await FileSystem.getInfoAsync(uri);
    if (!info.exists) return null;
    const value = await FileSystem.readAsStringAsync(uri);
    JSON.parse(value);
    return value;
  } catch {
    return null;
  }
}

export const fileStorage: StateStorage = {
  getItem: async (name) => {
    await pendingWrites.get(name)?.finished;
    const uri = `${BASE}${name}.json`;
    // The temporary snapshot is complete if the app stopped between deleting
    // the previous snapshot and moving its replacement into place.
    return await readSnapshot(uri) ?? await readSnapshot(`${uri}.tmp`);
  },
  setItem: enqueue,
  removeItem: (name) => enqueue(name, null),
};
