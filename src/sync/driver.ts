import type { Track } from '@nuclearplayer/model';
import TrackPlayer, { State } from 'react-native-track-player';

import { withResolvedStream } from '../data/backend';
import { toRNTPTrack } from '../playback/mapTrack';
import { setupPlayer } from '../playback/setup';
import type { RoomState, TrackMeta } from './protocol';
import { syncServerNow, useSyncRoom } from './store';

// Drives the local TrackPlayer from the room's authoritative state while a
// "listening party" is active. The local player holds exactly one track at a
// time (the room's current one) rather than its own pre-resolved queue —
// the room's queue (metadata only) is the source of truth for what's
// upcoming, rendered directly from room state in the UI.
let unsubscribe: (() => void) | null = null;
let driftTimer: ReturnType<typeof setInterval> | null = null;
let loadedTrackId: string | null = null;
let applying = false; // guards against overlapping async applies racing each other

// Reconstruct a minimal playable Track from the room's flat metadata so the
// existing resolve pipeline (withResolvedStream) works unmodified.
function metaToTrack(meta: TrackMeta): Track {
  const sep = meta.id.indexOf(':');
  const provider = sep > 0 ? meta.id.slice(0, sep) : 'youtube';
  const sourceId = sep > 0 ? meta.id.slice(sep + 1) : meta.id;
  return {
    title: meta.title,
    artists: [{ name: meta.artist, roles: ['main'] }],
    durationMs: meta.durationMs,
    artwork: meta.artwork ? { items: [{ url: meta.artwork, purpose: 'cover' }] } : undefined,
    source: { provider, id: sourceId },
  };
}

async function applyRoomState(room: RoomState): Promise<void> {
  if (applying) {return;}
  applying = true;
  try {
    // "Play from Main": only the host's device actually produces audio —
    // everyone else just watches room state (rendered directly from it in
    // the UI) without loading anything locally. Stop and clear whatever this
    // device had loaded if it just lost audio-driving responsibility (e.g.
    // the host switched modes mid-session).
    const isHost = useSyncRoom.getState().isHost;
    if (room.mode === 'host-only' && !isHost) {
      // loadedTrackId only tracks what *this driver* has loaded — it's still
      // null the moment a room is joined even if solo playback was already
      // running beforehand, so gating the stop on it left pre-existing solo
      // audio playing right through a host-only join. Stop unconditionally;
      // pause()/reset() on an already-idle player is a cheap no-op.
      await TrackPlayer.pause().catch(() => {});
      await TrackPlayer.reset().catch(() => {});
      loadedTrackId = null;
      return;
    }

    const current = room.queue[room.currentIndex];
    if (!current) {
      // Same reasoning as above — an empty room must stop whatever's
      // playing, not just whatever this driver itself previously loaded.
      await TrackPlayer.pause().catch(() => {});
      await TrackPlayer.reset().catch(() => {});
      loadedTrackId = null;
      return;
    }

    if (loadedTrackId !== current.track.id) {
      await setupPlayer();
      const resolved = await withResolvedStream(metaToTrack(current.track));
      // The user may have left the room, or the room moved on to a
      // different track, while this resolve was in flight — loading and
      // playing a now-stale selection would start audio the user never
      // asked for (or already walked away from).
      const latestRoom = useSyncRoom.getState().room;
      const latestCurrent = latestRoom?.queue[latestRoom.currentIndex];
      if (!latestRoom || latestCurrent?.track.id !== current.track.id) {return;}
      const rntp = toRNTPTrack(resolved);
      if (!rntp) {return;}
      await TrackPlayer.reset();
      await TrackPlayer.add(rntp);
      loadedTrackId = current.track.id;
    }

    // Every device plays at the same speed, always — nothing in this app
    // exposes a rate control, so any deviation here (OS-level accessibility
    // setting, a stray native default) is a bug to correct, not a user choice.
    const rate = await TrackPlayer.getRate();
    if (Math.abs(rate - 1) > 0.01) {await TrackPlayer.setRate(1);}

    const elapsedMs = room.isPlaying ? Math.max(0, syncServerNow() - room.positionAtMs) : 0;
    const targetSec = (room.positionMs + elapsedMs) / 1000;
    const progress = await TrackPlayer.getProgress();
    // Correct drift beyond ~0.5s — tight enough to feel in sync, loose
    // enough that normal network jitter doesn't cause constant re-seeking.
    if (Math.abs(progress.position - targetSec) > 0.5) {
      await TrackPlayer.seekTo(Math.max(0, targetSec));
    }

    // "Playing" is the only state that counts as not-paused — Buffering,
    // Ready, Loading, etc. all previously fell through the "already matches
    // room.isPlaying" gap on the pause side: if the room wants paused while
    // the player happens to be Buffering (not yet Playing), the old
    // !isActuallyPlaying check treated that as "already paused" and skipped
    // calling pause() — so once buffering finished the track would start
    // audibly playing despite the room saying paused.
    const state = (await TrackPlayer.getPlaybackState()).state;
    const isPaused = state === State.Paused || state === State.Stopped || state === State.None;
    if (room.isPlaying && state !== State.Playing) {await TrackPlayer.play();}
    else if (!room.isPlaying && !isPaused) {await TrackPlayer.pause();}
  } catch {
    // best-effort — a resolve failure here shouldn't crash the room session
  } finally {
    applying = false;
  }
}

export function startSyncDriver(): void {
  if (unsubscribe) {return;}
  unsubscribe = useSyncRoom.subscribe((state, prev) => {
    if (state.room && state.room !== prev.room) {
      void applyRoomState(state.room);
    }
    if (!state.room && prev.room) {
      // Left the room — hand control back to solo playback. Resetting
      // loadedTrackId alone doesn't stop anything: there's no "next"
      // applyRoomState call to act on it once the room is gone, so without
      // an explicit stop here the room's last-loaded track just keeps
      // playing, now completely unsynced.
      loadedTrackId = null;
      void TrackPlayer.pause().catch(() => {});
      void TrackPlayer.reset().catch(() => {});
    }
  });
  driftTimer = setInterval(() => {
    const room = useSyncRoom.getState().room;
    if (room) {void applyRoomState(room);}
  }, 5000);
}

export function stopSyncDriver(): void {
  unsubscribe?.();
  unsubscribe = null;
  if (driftTimer) {
    clearInterval(driftTimer);
    driftTimer = null;
  }
}
