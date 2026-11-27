import type { Track } from '@nuclearplayer/model';

import { trackId } from './mapTrack';

// Maps an RNTP track id -> the rich @nuclearplayer/model Track. RNTP only hands
// back its own slimmer track shape in events, so this lets the playback service
// recover the full Track (artists, artwork, source) when the active track
// changes — for now-playing display and history. The playback service runs in
// the same JS runtime as the app, so this module-level map is shared.
const registry = new Map<string, Track>();
const MAX = 200;

// Same song, title+artist, can resolve to a *different* YouTube video id each
// time it's recommended (search match varies) — dedup by source id alone lets
// it come back repeatedly. Track title+artist separately so radio refills can
// skip a song already queued this session, regardless of which video it
// resolves to.
const songKey = (t: Track): string =>
  `${(t.title ?? '').trim().toLowerCase()}|${(t.artists?.[0]?.name ?? '').trim().toLowerCase()}`;
const playedSongKeys = new Set<string>();

export function remember(tracks: Track[]): void {
  for (const t of tracks) {
    registry.set(trackId(t), t);
    playedSongKeys.add(songKey(t));
  }
  // Trim oldest entries if it grows unbounded.
  if (registry.size > MAX) {
    const excess = registry.size - MAX;
    let i = 0;
    for (const key of registry.keys()) {
      if (i++ >= excess) {break;}
      registry.delete(key);
    }
  }
  if (playedSongKeys.size > MAX) {
    const excess = playedSongKeys.size - MAX;
    let i = 0;
    for (const key of playedSongKeys) {
      if (i++ >= excess) {break;}
      playedSongKeys.delete(key);
    }
  }
}

// Has this song (by title+artist) already been queued this session, under
// any video id? Used to keep radio recommendations from re-adding the same
// song repeatedly.
export function wasQueued(track: Track): boolean {
  return playedSongKeys.has(songKey(track));
}

export function recall(id: string): Track | undefined {
  return registry.get(id);
}

// "Radio" mode: when on, the playback service keeps the queue topped up with
// recommendations as it runs low (endless radio). Turned on for single-track /
// search plays; off for explicit playlists/albums so their tracks aren't diluted
// with recommendations (recs still take over once such a list ends).
let radioMode = false;
export const setRadioMode = (on: boolean): void => {
  radioMode = on;
};
export const isRadioMode = (): boolean => radioMode;
