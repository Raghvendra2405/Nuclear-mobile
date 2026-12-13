// Lyrics provider — lrclib.net (keyless, plain + synced lyrics).

import type { Lyrics, LyricLine } from '../data/types';
import { fetchT, qs } from './http';

const API = 'https://lrclib.net/api';
const UA = 'NuclearMobile/0.1 (https://github.com/nukeop/nuclear)';

type LrclibResult = {
  plainLyrics?: string | null;
  syncedLyrics?: string | null;
  instrumental?: boolean;
};

// Parse LRC ("[mm:ss.xx] text") into timestamped lines.
const parseLrc = (lrc: string): LyricLine[] => {
  const stampRe = /\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
  const out: LyricLine[] = [];
  for (const raw of lrc.split(/\r?\n/)) {
    const matches = [...raw.matchAll(stampRe)];
    if (matches.length === 0) continue;
    const text = raw.replace(stampRe, '').trim();
    for (const m of matches) {
      const min = parseInt(m[1]!, 10);
      const sec = parseInt(m[2]!, 10);
      const frac = m[3] ? parseInt(m[3].padEnd(3, '0').slice(0, 3), 10) : 0;
      out.push({ timeMs: min * 60000 + sec * 1000 + frac, text });
    }
  }
  return out.sort((a, b) => a.timeMs - b.timeMs);
};

const hasLyrics = (r: LrclibResult | null): r is LrclibResult =>
  !!r && (!!r.syncedLyrics || !!r.plainLyrics);

export const getLyrics = async (
  title: string,
  artist: string,
  durationSec?: number,
): Promise<Lyrics | null> => {
  const headers = { 'User-Agent': UA };

  let result: LrclibResult | null = null;
  // True once either request actually gets a real response from the server
  // (match or not) — distinguishes "confirmed no lyrics" from "couldn't even
  // reach lrclib right now". Both used to collapse to the same `null`
  // return, which the caller's cache (getLyricsMeta) then treated as a
  // confirmed miss for a full hour, hiding lyrics that do exist for as long
  // as a brief network blip happened to land on.
  let reachedServer = false;
  try {
    const q = qs({ track_name: title, artist_name: artist, duration: durationSec ? Math.round(durationSec) : undefined });
    const res = await fetchT(`${API}/get?${q}`, { headers }, 6000, 0);
    if (res.ok) {
      reachedServer = true;
      result = (await res.json()) as LrclibResult;
    }
  } catch {
    // fall through to search
  }

  if (!hasLyrics(result)) {
    try {
      const q = qs({ track_name: title, artist_name: artist });
      const res = await fetchT(`${API}/search?${q}`, { headers }, 6000, 0);
      if (res.ok) {
        reachedServer = true;
        const arr = (await res.json()) as LrclibResult[];
        result = arr.find(hasLyrics) ?? null;
      }
    } catch {
      // ignore
    }
  }

  if (!hasLyrics(result)) {
    if (!reachedServer) {
      // Neither attempt got a real response — don't let the caller cache
      // this as "no lyrics", it's "unknown, try again".
      throw new Error('Could not reach the lyrics provider.');
    }
    return null;
  }
  // parseLrc returns [] (not undefined) for malformed/unparseable LRC text —
  // an empty-but-truthy array here would make the lyrics screen render a
  // blank synced-lyrics list instead of falling back to the plain text it
  // already has.
  const synced = result.syncedLyrics ? parseLrc(result.syncedLyrics) : [];
  return {
    plain: result.plainLyrics ?? undefined,
    synced: synced.length > 0 ? synced : undefined,
    source: 'lrclib',
  };
};
