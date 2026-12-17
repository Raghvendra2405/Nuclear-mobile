import { stripResolutionState, type Track } from '@nuclearplayer/model';
import TrackPlayer, { Event, State, type Track as RNTPTrack } from 'react-native-track-player';

import { recordPlaybackProgress, resetPlaybackSample } from '../analytics/activity';
import { getRecommendations, isStreamNetworkError, refreshStreamCandidate, withResolvedStream } from '../data/backend';
import { useAutoplay } from '../stores/autoplay';
import { useNowPlaying } from '../stores/nowPlaying';
import { useRecentlyPlayed } from '../stores/recentlyPlayed';
import { showToast } from '../stores/toast';
import { useSyncRoom } from '../sync/store';
import { toRNTPTrack, trackId } from './mapTrack';
import {
  currentQueueSession, isPreparingQueue, isRadioMode, notifyQueueChanged,
  recall, remember, setRadioMode, showAutoplaySuggestions, wasQueued,
} from './queueRegistry';

const RADIO_LOOKAHEAD = 10;
const RADIO_RESOLVE_BATCH_SIZE = 3;
type RadioBuffer = {
  session: number;
  suggestions: Track[];
  seed?: string;
  request?: Promise<void>;
};
let radio: RadioBuffer = { session: -1, suggestions: [] };

function canRecommend(session: number): boolean {
  return session === currentQueueSession() && useAutoplay.getState().enabled && !useSyncRoom.getState().room;
}

function canRefill(session: number): boolean {
  return canRecommend(session) && isRadioMode() && !isPreparingQueue();
}

async function readQueue() {
  const [queue, index] = await Promise.all([TrackPlayer.getQueue(), TrackPlayer.getActiveTrackIndex()]);
  return { queue, index: index ?? -1, upcoming: queue.length - (index ?? -1) - 1 };
}

async function fillRadio(buffer: RadioBuffer): Promise<void> {
  const initial = await readQueue();
  const active = initial.queue[initial.index];
  if (!canRecommend(buffer.session) || !active) return;
  const model = recall(String(active.id)) ?? modelFromRntp(active);
  const artist = model.artists[0]?.name;
  if (!artist || !model.title) return;

  const ids = new Set(initial.queue.map((track) => track.id));
  const unused = (track: Track) => track.source.provider === 'lastfm' && !ids.has(trackId(track)) && !wasQueued(track);
  buffer.suggestions = buffer.suggestions.filter(unused);
  const seed = String(active.id);
  const needed = canRefill(buffer.session) ? Math.max(0, RADIO_LOOKAHEAD - initial.upcoming) : 0;
  if (buffer.suggestions.length < RADIO_LOOKAHEAD + needed && buffer.seed !== seed) {
    buffer.seed = seed;
    const suggestions = await getRecommendations(artist, model.title, 50).catch(() => {
      buffer.seed = undefined;
      return [];
    });
    const unique = new Map([...buffer.suggestions, ...suggestions.filter(unused)].map((song) => [trackId(song), song]));
    buffer.suggestions = [...unique.values()];
  }
  if (!canRecommend(buffer.session)) return;
  showAutoplaySuggestions(buffer.session, buffer.suggestions);

  while (buffer.suggestions.length && canRefill(buffer.session)) {
    const current = await readQueue();
    if (!canRefill(buffer.session)) return;
    const available = Math.min(RADIO_LOOKAHEAD - current.upcoming, RADIO_RESOLVE_BATCH_SIZE);
    if (available <= 0) break;
    const candidates = buffer.suggestions.splice(0, available);
    const resolved = await Promise.allSettled(candidates.map((track) => withResolvedStream(track)));
    if (!canRefill(buffer.session)) return;
    const latest = await readQueue();
    if (!canRefill(buffer.session)) return;
    const existing = new Set(latest.queue.map((track) => track.id));
    const append: { model: Track; native: RNTPTrack }[] = [];
    const deferred: Track[] = [];
    resolved.forEach((result, i) => {
      if (result.status !== 'fulfilled') {
        if (isStreamNetworkError(result.reason)) deferred.push(candidates[i]);
        return;
      }
      const native = toRNTPTrack(result.value);
      if (!native || existing.has(native.id) || wasQueued(candidates[i])) return;
      if (latest.upcoming + append.length >= RADIO_LOOKAHEAD) {
        buffer.suggestions.push(candidates[i]);
        return;
      }
      existing.add(native.id);
      append.push({ model: candidates[i], native });
    });
    if (append.length) {
      remember(append.map(({ model }) => model));
      await TrackPlayer.add(append.map(({ native }) => native));
      notifyQueueChanged();
      await resumeEndedQueue(buffer.session);
    }
    buffer.suggestions.unshift(...deferred);
    if (canRecommend(buffer.session)) showAutoplaySuggestions(buffer.session, buffer.suggestions);
    if (deferred.length) break;
  }
}

export function refillRadio(requestPreview = false): Promise<void> {
  const session = currentQueueSession();
  if (!canRecommend(session) || (!requestPreview && !canRefill(session))) return Promise.resolve();
  if (radio.session !== session) radio = { session, suggestions: [] };
  const buffer = radio;
  buffer.request ??= fillRadio(buffer).catch(() => {}).finally(() => { buffer.request = undefined; });
  return buffer.request;
}

// Reconstruct a model Track from RNTP's slimmer shape, for when the active track
// wasn't registered (fallback). RNTP ids are "provider:sourceId" (see trackId).
function modelFromRntp(rntp: RNTPTrack): Track {
  const id = String(rntp.id ?? '');
  const sep = id.indexOf(':');
  const provider = sep > 0 ? id.slice(0, sep) : 'youtube';
  const sourceId = sep > 0 ? id.slice(sep + 1) : id;
  return {
    title: rntp.title ?? 'Unknown',
    artists: rntp.artist ? [{ name: rntp.artist, roles: ['main'] }] : [],
    durationMs: typeof rntp.duration === 'number' ? Math.round(rntp.duration * 1000) : undefined,
    artwork: rntp.artwork
      ? { items: [{ url: String(rntp.artwork), purpose: 'cover' }] }
      : undefined,
    source: { provider, id: sourceId },
  };
}

// Single source of truth for "what's playing now" + history: fires on the first
// track and on every change (skip, auto-advance, lock-screen/notification next).
let activeQueueIndex: number | undefined;

function onActiveTrackChanged({ track: rntp, index }: { track?: RNTPTrack; index?: number }): void {
  activeQueueIndex = index;
  if (!rntp || rntp.id == null) {
    useNowPlaying.getState().set(null);
    return;
  }
  const model = recall(String(rntp.id)) ?? modelFromRntp(rntp);
  useNowPlaying.getState().set(model);
  useRecentlyPlayed.getState().add(model);
  // Top up the radio queue if it's running low.
  void refillRadio();
}

let endedSession: number | undefined;

async function resumeEndedQueue(session: number): Promise<void> {
  if (endedSession !== session || session !== currentQueueSession() || useSyncRoom.getState().room) return;
  const [{ index, upcoming }, { state }] = await Promise.all([readQueue(), TrackPlayer.getPlaybackState()]);
  if (upcoming <= 0 || session !== currentQueueSession() || endedSession !== session || useSyncRoom.getState().room) return;
  endedSession = undefined;
  if (state !== State.Ended) return;
  await TrackPlayer.skip(index + 1);
  if (session === currentQueueSession() && !useSyncRoom.getState().room) await TrackPlayer.play();
}

export function onContextTrackAdded(session: number): Promise<void> {
  return resumeEndedQueue(session).catch(() => {});
}

export async function continueAfterContext(session: number): Promise<void> {
  if (session !== currentQueueSession() || useSyncRoom.getState().room) return;
  if (endedSession === session) await autoQueueNext();
  else await refillRadio();
}

async function autoQueueNext(): Promise<void> {
  if (useSyncRoom.getState().room) return;
  const session = currentQueueSession();
  endedSession = session;
  try {
    if (!isPreparingQueue() && useAutoplay.getState().enabled) {
      setRadioMode(true);
      await refillRadio();
    }
    await resumeEndedQueue(session);
  } catch {
    // A later playback attempt can resume from the current queue.
  }
}

const MAX_RETRIES_PER_TRACK = 2;
let recovery: { session: number; entry: string; attempts: number; running: boolean } | undefined;

export function retryCurrentRecording(): Promise<void> {
  if (recovery?.running) return Promise.resolve();
  recovery = undefined;
  return onPlaybackError();
}

async function onPlaybackError(): Promise<void> {
  const session = currentQueueSession();
  if (useSyncRoom.getState().room) return;
  const [active, index] = await Promise.all([TrackPlayer.getActiveTrack(), TrackPlayer.getActiveTrackIndex()]);
  if (!active?.id || index == null || session !== currentQueueSession()) return;

  const entryId = (track: RNTPTrack | undefined) => String(track?.queueEntryId ?? track?.id ?? '');
  const entry = entryId(active);
  if (recovery?.session !== session || recovery.entry !== entry) {
    recovery = { session, entry, attempts: 0, running: false };
  }
  const attempt = recovery;
  if (attempt.running) return;
  attempt.running = true;
  const stillCurrent = async () => {
    if (session !== currentQueueSession() || useSyncRoom.getState().room) return false;
    const current = await TrackPlayer.getActiveTrack();
    return entryId(current) === entry && session === currentQueueSession();
  };
  try {
    if (attempt.attempts >= MAX_RETRIES_PER_TRACK) {
      if (await stillCurrent()) {
        await TrackPlayer.pause();
        showToast(`Couldn’t play “${active.title ?? 'this song'}” after retrying.`);
      }
      return;
    }
    attempt.attempts++;
    await new Promise((resolve) => setTimeout(resolve, 400 * attempt.attempts));
    if (!await stillCurrent()) return;
    const model = recall(String(active.id)) ?? modelFromRntp(active);
    const failedRecordingId = typeof active.streamRecordingId === 'string' ? active.streamRecordingId : undefined;
    const refreshed = await refreshStreamCandidate(model, failedRecordingId).catch(() => null);
    if (!await stillCurrent()) return;
    const replacement = refreshed && toRNTPTrack(refreshed);
    if (!replacement) {
      await TrackPlayer.retry();
      return;
    }
    const currentIndex = await TrackPlayer.getActiveTrackIndex();
    if (currentIndex == null || session !== currentQueueSession()) return;
    replacement.queueEntryId = active.queueEntryId;
    if (refreshed) remember([stripResolutionState(refreshed)]);
    // Insert ahead of the failed slot and address the replacement directly,
    // so removing the last item won't cause the native player to wrap.
    await TrackPlayer.add(replacement, currentIndex);
    if (session !== currentQueueSession()) return;
    await TrackPlayer.skip(currentIndex);
    await TrackPlayer.remove(currentIndex + 1);
    notifyQueueChanged();
    if (session === currentQueueSession()) await TrackPlayer.play();
  } catch {
    // Errors remain recoverable from the player controls.
  } finally {
    attempt.running = false;
  }
}

// --- Fade transitions --------------------------------------------------------
// react-native-track-player has one audio pipeline, not two — true overlapping
// crossfade (both tracks' audio playing at once) isn't achievable here. This
// instead fades the outgoing track's volume down near its end, then fades the
// next track back up from 0 once it starts — smooths the boundary noticeably
// without claiming to be true crossfade. Driven by a local fine-grained timer
// rather than RNTP's own 1-second progress tick, so the ramp itself is smooth.
const FADE_OUT_SEC = 3;
const FADE_IN_SEC = 1.5;
const FADE_STEP_MS = 100;

let fadeTimer: ReturnType<typeof setInterval> | null = null;
let fadingOutTrackId: string | undefined;

function clearFade(): void {
  if (fadeTimer) {
    clearInterval(fadeTimer);
    fadeTimer = null;
  }
}

function rampVolume(from: number, to: number, durationMs: number): void {
  clearFade();
  const steps = Math.max(1, Math.round(durationMs / FADE_STEP_MS));
  let step = 0;
  fadeTimer = setInterval(() => {
    step++;
    const t = Math.min(1, step / steps);
    TrackPlayer.setVolume(from + (to - from) * t).catch(() => {});
    if (t >= 1) {clearFade();}
  }, FADE_STEP_MS);
}

function onProgress({
  position,
  duration,
  track,
}: {
  position: number;
  duration: number;
  track: number;
}): void {
  if (!duration || activeQueueIndex !== track) return;
  const active = useNowPlaying.getState().track;
  const id = active && trackId(active);
  if (!id) {return;}
  const remaining = duration - position;
  if (remaining > 0 && remaining <= FADE_OUT_SEC) {
    if (fadingOutTrackId !== id) {
      fadingOutTrackId = id;
      rampVolume(1, 0, remaining * 1000);
    }
  } else if (fadingOutTrackId === id) {
    // A backward seek (or a repeat-one loop restarting the same track) moved
    // playback back out of the fade-out window after the fade had already
    // started or finished — without this, the ramp either keeps heading
    // toward 0 regardless of the new position, or (once it already hit 0)
    // just stays silent, since a track change is otherwise the only place
    // volume gets restored.
    fadingOutTrackId = undefined;
    rampVolume(0, 1, FADE_IN_SEC * 1000);
  }
}

// The playback service runs in a headless JS context and wires the OS media
// controls (lock screen, notification, headset buttons) to the player. It is
// registered via TrackPlayer.registerPlaybackService in the app entry.
export async function PlaybackService(): Promise<void> {
  TrackPlayer.addEventListener(Event.PlaybackActiveTrackChanged, onActiveTrackChanged);
  TrackPlayer.addEventListener(Event.PlaybackActiveTrackChanged, resetPlaybackSample);
  TrackPlayer.addEventListener(Event.PlaybackState, ({ state }) => {
    if (state !== State.Playing) {resetPlaybackSample();}
  });
  TrackPlayer.addEventListener(Event.PlaybackActiveTrackChanged, () => {
    fadingOutTrackId = undefined;
    rampVolume(0, 1, FADE_IN_SEC * 1000);
  });
  TrackPlayer.addEventListener(Event.PlaybackProgressUpdated, onProgress);
  TrackPlayer.addEventListener(Event.PlaybackProgressUpdated, recordPlaybackProgress);
  TrackPlayer.addEventListener(Event.PlaybackQueueEnded, autoQueueNext);
  TrackPlayer.addEventListener(Event.PlaybackError, () => void onPlaybackError().catch(() => {}));
  // In an active listening party, playback is driven by room state — lock-
  // screen/headset controls have to go through the room (same as the local
  // play/pause/skip buttons in usePlayback.ts) so every member's player
  // reacts, instead of this one device quietly diverging from what the room
  // thinks is happening.
  TrackPlayer.addEventListener(Event.RemotePlay, () => {
    const room = useSyncRoom.getState().room;
    if (room) {useSyncRoom.getState().play(); return;}
    TrackPlayer.play().catch(() => {});
  });
  TrackPlayer.addEventListener(Event.RemotePause, () => {
    const room = useSyncRoom.getState().room;
    if (room) {useSyncRoom.getState().pause(); return;}
    TrackPlayer.pause().catch(() => {});
  });
  TrackPlayer.addEventListener(Event.RemoteStop, () => TrackPlayer.stop().catch(() => {}));
  TrackPlayer.addEventListener(Event.RemoteNext, () => {
    const room = useSyncRoom.getState().room;
    if (room) {useSyncRoom.getState().skipTo(room.currentIndex + 1); return;}
    TrackPlayer.skipToNext().catch(() => {});
  });
  TrackPlayer.addEventListener(Event.RemotePrevious, () => {
    const room = useSyncRoom.getState().room;
    if (room) {useSyncRoom.getState().skipTo(Math.max(0, room.currentIndex - 1)); return;}
    TrackPlayer.skipToPrevious().catch(() => {});
  });
  TrackPlayer.addEventListener(Event.RemoteSeek, ({ position }) =>
    TrackPlayer.seekTo(position).catch(() => {}),
  );
  TrackPlayer.addEventListener(Event.RemoteJumpForward, ({ interval }) =>
    TrackPlayer.getProgress().then(({ position }) => TrackPlayer.seekTo(position + interval)).catch(() => {}));
  TrackPlayer.addEventListener(Event.RemoteJumpBackward, ({ interval }) =>
    TrackPlayer.getProgress().then(({ position }) => TrackPlayer.seekTo(Math.max(0, position - interval))).catch(() => {}));
}
