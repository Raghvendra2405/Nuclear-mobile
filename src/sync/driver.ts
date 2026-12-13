import type { Track } from '@nuclearplayer/model';
import TrackPlayer, { Event } from 'react-native-track-player';

import { refreshStreamCandidate, withResolvedStream } from '../data/backend';
import { toRNTPTrack } from '../playback/mapTrack';
import { beginQueueSession, notifyQueueChanged, remember } from '../playback/queueRegistry';
import { setupPlayer } from '../playback/setup';
import { invalidatePlayRequests } from '../playback/usePlayback';
import type { RoomState, TrackMeta } from './protocol';
import { syncServerNow, useSyncRoom } from './store';

let unsubscribe: (() => void) | undefined;
let driftTimer: ReturnType<typeof setInterval> | undefined;
let loadedKey: string | null | undefined;
let pending = false;
let applying = false;
let failed: { key: string; retries: number; queued: boolean } | undefined;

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

function audibleTrack(room: RoomState | null, isHost: boolean) {
  if (!room || (room.mode === 'host-only' && !isHost)) return null;
  const track = room.queue[room.currentIndex]?.track;
  return track ? { key: `${room.code}:${room.currentIndex}:${track.id}`, track } : null;
}

async function applyLatestRoom(): Promise<void> {
  const initial = useSyncRoom.getState();
  const target = audibleTrack(initial.room, initial.isHost);
  if (!target) {
    if (loadedKey !== null) {
      await TrackPlayer.reset();
      loadedKey = null;
      notifyQueueChanged();
    }
    return;
  }

  const retry = failed?.key === target.key && failed.queued;
  if (loadedKey !== target.key || retry) {
    if (retry && failed) failed.queued = false;
    if (failed?.key !== target.key) failed = undefined;
    const track = metaToTrack(target.track);
    await setupPlayer();
    const resolved = retry ? await refreshStreamCandidate(track) : await withResolvedStream(track);
    const latest = useSyncRoom.getState();
    if (audibleTrack(latest.room, latest.isHost)?.key !== target.key) return;
    const native = toRNTPTrack(resolved);
    if (!native) return;
    if (!latest.room?.isPlaying) await TrackPlayer.pause();
    const current = useSyncRoom.getState();
    if (audibleTrack(current.room, current.isHost)?.key !== target.key) return;
    remember([track]);
    await TrackPlayer.setQueue([native]);
    loadedKey = target.key;
    notifyQueueChanged();
    await TrackPlayer.setRate(1);
  }

  const [progress, playWhenReady] = await Promise.all([TrackPlayer.getProgress(), TrackPlayer.getPlayWhenReady()]);
  const latest = useSyncRoom.getState();
  const room = latest.room;
  if (!room || audibleTrack(room, latest.isHost)?.key !== target.key) return;
  if (!room.isPlaying && playWhenReady) await TrackPlayer.pause();
  const elapsedMs = room.isPlaying ? Math.max(0, syncServerNow() - room.positionAtMs) : 0;
  const targetSec = Math.max(0, (room.positionMs + elapsedMs) / 1000);
  if (Math.abs(progress.position - targetSec) > 0.5) await TrackPlayer.seekTo(targetSec);
  if (room.isPlaying && !playWhenReady && useSyncRoom.getState().room === room) await TrackPlayer.play();
}

function reconcile(): void {
  pending = true;
  if (applying) return;
  applying = true;
  void (async () => {
    while (pending) {
      pending = false;
      await applyLatestRoom().catch(() => {});
    }
    applying = false;
  })();
}

function updateDriftTimer(): void {
  const { room, isHost } = useSyncRoom.getState();
  const playing = room?.isPlaying && audibleTrack(room, isHost);
  if (playing && !driftTimer) driftTimer = setInterval(reconcile, 5000);
  if (!playing && driftTimer) {
    clearInterval(driftTimer);
    driftTimer = undefined;
  }
}

export function startSyncDriver(): void {
  if (unsubscribe) return;
  const roomSub = useSyncRoom.subscribe((state, previous) => {
    if (state.room === previous.room && state.isHost === previous.isHost) return;
    if (state.room?.code !== previous.room?.code) {
      invalidatePlayRequests();
      beginQueueSession(false);
      loadedKey = undefined;
      failed = undefined;
    }
    updateDriftTimer();
    reconcile();
  });
  const playerSub = TrackPlayer.addEventListener(Event.PlaybackError, () => {
    const { room, isHost } = useSyncRoom.getState();
    const target = audibleTrack(room, isHost);
    if (!target || loadedKey !== target.key) return;
    const retries = failed?.key === target.key ? failed.retries : 0;
    if (failed?.queued || retries >= 2) return;
    failed = { key: target.key, queued: true, retries: retries + 1 };
    reconcile();
  });
  unsubscribe = () => {
    roomSub();
    playerSub.remove();
  };
  if (useSyncRoom.getState().room) {
    updateDriftTimer();
    reconcile();
  }
}

export function stopSyncDriver(): void {
  unsubscribe?.();
  unsubscribe = undefined;
  if (driftTimer) clearInterval(driftTimer);
  driftTimer = undefined;
}
