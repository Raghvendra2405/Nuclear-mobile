import { stripResolutionState, type Track } from '@nuclearplayer/model';
import { useCallback } from 'react';
import TrackPlayer, {
  RepeatMode, State,
} from 'react-native-track-player';

import { isStreamNetworkError, withResolvedStream } from '../data/backend';
import { playableLocalFile } from '../data/rank';
import { useSyncRoom } from '../sync/store';
import { useDownloads } from '../stores/downloads';
import { useNowPlaying } from '../stores/nowPlaying';
import { showToast } from '../stores/toast';
import { toRNTPTrack, trackId } from './mapTrack';
import { beginQueueSession, currentQueueSession, finishQueuePreparation, notifyQueueChanged, remember } from './queueRegistry';
import { continueAfterContext, onContextTrackAdded, retryCurrentRecording } from './service';
import { setupPlayer } from './setup';

// Bumped at the start of every playTrack()/playList() call — the "most
// recent play intent." A slow withResolvedStream() for an earlier tap must
// not override whatever a later tap already started playing: without this,
// tapping track A (slow network resolve) then quickly tapping track B (fast
// resolve) would play B first, then get silently replaced by A once its
// resolution finally lands.
let playSeq = 0;
let queueUpdates = Promise.resolve();

export function invalidatePlayRequests(): void {
  playSeq++;
  useNowPlaying.getState().setLoading(false);
}

// Swap in the offline download when one exists, so playback (and playlist
// background-resolution) works without network for anything already
// downloaded — used by every play path, not just the one that happens to
// already carry a resolved stream.
function asPlayable(track: Track): Track {
  const d = useDownloads.getState().items[trackId(track)];
  return d?.status === 'done' && d.track.localFile?.fileUri
    ? { ...track, localFile: d.track.localFile } : track;
}

// Playback control hook. Wraps react-native-track-player with helpers that
// speak in shared @nuclearplayer/model Tracks, so screens never touch the
// RNTP-specific track shape directly.
// Cycle order for the repeat button: no repeat → loop this song → loop queue.
const REPEAT_CYCLE: RepeatMode[] = [
  RepeatMode.Off,
  RepeatMode.Track,
  RepeatMode.Queue,
];

// A listening party drives every member's player from the room's shared
// state (see src/sync/driver.ts) — playing something different directly
// (outside "Add to Queue") would fight that driver instead of actually
// playing, so it's blocked entirely rather than silently getting reverted a
// few seconds later by the next drift correction.
function blockedByParty(): boolean {
  if (useSyncRoom.getState().room) {
    showToast('Leave the Listening Party to play something else');
    return true;
  }
  return false;
}

// Fisher-Yates shuffle (returns a new array; leaves the input untouched).
function shuffled<T>(items: T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  if (out.length > 1 && out.every((item, index) => item === items[index])) {
    return [...out.slice(1), out[0]];
  }
  return out;
}

async function appendContext(tracks: Track[], session: number, offline: boolean): Promise<void> {
  try {
    for (const raw of tracks) {
      if (useNowPlaying.getState().loading) {
        await new Promise<void>((resolve) => {
          const unsubscribe = useNowPlaying.subscribe(({ loading }) => {
            if (!loading) {
              unsubscribe();
              resolve();
            }
          });
        });
      }
      if (session !== currentQueueSession() || useSyncRoom.getState().room) return;
      const track = asPlayable(raw);
      if (offline && !playableLocalFile(track)?.fileUri) continue;
      try {
        const resolved = await withResolvedStream(track);
        if (session !== currentQueueSession() || useSyncRoom.getState().room) return;
        const native = toRNTPTrack(resolved);
        if (!native) continue;
        remember([stripResolutionState(resolved)]);
        await TrackPlayer.add(native);
        notifyQueueChanged();
        await onContextTrackAdded(session);
      } catch (err) {
        offline ||= isStreamNetworkError(err);
      }
    }
  } finally {
    finishQueuePreparation(session);
    // If a network outage interrupted the list, leave local playback usable
    // without immediately kicking off another sequence of network retries.
    if (!offline) await continueAfterContext(session);
  }
}

export function usePlayback() {
  const playQueue = useCallback((track: Track, intent: number, radio: boolean, context: Track[], offline = false) => {
    const start = queueUpdates.then(async () => {
      await setupPlayer();
      if (intent !== playSeq || blockedByParty()) return;
      const playable = toRNTPTrack(track);
      if (!playable) throw new Error('No playable stream');
      const session = beginQueueSession(radio, context.length > 0);
      remember([stripResolutionState(track)]);
      try {
        await TrackPlayer.setQueue([playable]);
        notifyQueueChanged();
        if (intent !== playSeq || session !== currentQueueSession() || useSyncRoom.getState().room) {
          finishQueuePreparation(session);
          return;
        }
        await TrackPlayer.play();
      } catch (err) {
        finishQueuePreparation(session);
        throw err;
      }
      if (context.length) void appendContext(context, session, offline).catch(() => {});
    });
    queueUpdates = start.then(() => {}, () => {});
    return start;
  }, []);

  const playTrack = useCallback(async (track: Track, context?: Track[]) => {
    if (blockedByParty()) return;
    const intent = ++playSeq;
    const index = context?.findIndex((item) => trackId(item) === trackId(track)) ?? -1;
    const rest = context && index >= 0 ? [...context.slice(index + 1), ...context.slice(0, index)] : [];
    const np = useNowPlaying.getState();
    np.setLoading(true);
    try {
      const resolved = await withResolvedStream(asPlayable(track));
      if (intent === playSeq) await playQueue(resolved, intent, true, rest);
    } finally {
      if (intent === playSeq) np.setLoading(false);
    }
  }, [playQueue]);

  const playList = useCallback(async (tracks: Track[], startIndex?: number) => {
    if (blockedByParty() || !tracks.length) return;
    const intent = ++playSeq;
    const np = useNowPlaying.getState();
    let offline = false;
    let failure: unknown;
    np.setLoading(true);
    try {
      for (let index = startIndex ?? 0; index < tracks.length; index++) {
        if (intent !== playSeq) return;
        const track = asPlayable(tracks[index]);
        if (offline && !playableLocalFile(track)?.fileUri) continue;
        let resolved: Track;
        try {
          resolved = await withResolvedStream(track);
        } catch (err) {
          if (startIndex != null) throw err;
          failure ??= err;
          offline ||= isStreamNetworkError(err);
          continue;
        }
        if (intent === playSeq) await playQueue(resolved, intent, false, tracks.slice(index + 1), offline);
        return;
      }
      throw failure ?? new Error('Could not play any track in this list');
    } finally {
      if (intent === playSeq) np.setLoading(false);
    }
  }, [playQueue]);

  const shuffleList = useCallback((tracks: Track[], onShuffle?: (order: Track[]) => void) => {
    const order = shuffled(tracks);
    onShuffle?.(order);
    return playList(order);
  }, [playList]);

  // Append a single track to the end of the queue without interrupting
  // whatever's currently playing (no navigation, no radio-mode change). In a
  // listening party, this goes to the shared room queue instead of the local
  // player directly — the driver resolves/plays it on every member's phone.
  const addToQueue = useCallback(async (track: Track) => {
    if (useSyncRoom.getState().room) {
      const sent = useSyncRoom.getState().addToQueue(track);
      if (!sent) {throw new Error('Not connected to the listening party — try again in a moment.');}
      return;
    }
    const session = currentQueueSession();
    await setupPlayer();
    const resolved = await withResolvedStream(asPlayable(track));
    if (session !== currentQueueSession() || useSyncRoom.getState().room) {
      throw new Error('The playback queue changed');
    }
    const rntp = toRNTPTrack(resolved);
    if (!rntp) {throw new Error('Could not resolve a stream for this track');}
    remember([stripResolutionState(resolved)]);
    await TrackPlayer.add(rntp);
    notifyQueueChanged();
  }, []);

  // In an active listening party, playback is driven by room state (see
  // src/sync/driver.ts) — pressing play/pause/skip locally has to go through
  // the room so every member's player reacts, not just this one.
  const togglePlay = useCallback(async () => {
    const room = useSyncRoom.getState().room;
    if (room) {
      if (room.isPlaying) {useSyncRoom.getState().pause();}
      else {useSyncRoom.getState().play();}
      return;
    }
    await setupPlayer();
    if ((await TrackPlayer.getPlaybackState()).state === State.Error) {
      await retryCurrentRecording();
      return;
    }
    if (await TrackPlayer.getPlayWhenReady()) {
      await TrackPlayer.pause();
    } else {
      await TrackPlayer.play();
    }
  }, []);

  const next = useCallback(() => {
    const room = useSyncRoom.getState().room;
    if (room) {
      useSyncRoom.getState().skipTo(room.currentIndex + 1);
      return;
    }
    return TrackPlayer.skipToNext().catch(() => {});
  }, []);
  const previous = useCallback(() => {
    const room = useSyncRoom.getState().room;
    if (room) {
      useSyncRoom.getState().skipTo(Math.max(0, room.currentIndex - 1));
      return;
    }
    return TrackPlayer.skipToPrevious().catch(() => {});
  }, []);
  const seekTo = useCallback(async (seconds: number) => {
    const room = useSyncRoom.getState().room;
    if (room) {
      useSyncRoom.getState().seek(seconds * 1000);
      return;
    }
    return TrackPlayer.seekTo(seconds);
  }, []);

  // Cycle repeat: Off → Track (loop song) → Queue (loop all) → Off.
  const cycleRepeat = useCallback(async () => {
    await setupPlayer();
    const current = await TrackPlayer.getRepeatMode();
    const idx = REPEAT_CYCLE.indexOf(current);
    const mode = REPEAT_CYCLE[(idx + 1) % REPEAT_CYCLE.length];
    await TrackPlayer.setRepeatMode(mode);
    return mode;
  }, []);

  // Shuffle the upcoming queue (tracks after the current one), leaving the
  // currently playing track in place.
  const shuffle = useCallback(async () => {
    await setupPlayer();
    const queue = await TrackPlayer.getQueue();
    const current = await TrackPlayer.getActiveTrackIndex();
    if (current == null || queue.length - current < 3) {return;}
    const upNext = queue.slice(current + 1);
    const removeIndices = upNext.map((_, i) => current + 1 + i);
    await TrackPlayer.remove(removeIndices);
    await TrackPlayer.add(shuffled(upNext));
    notifyQueueChanged();
  }, []);

  return {
    playTrack,
    playList,
    shuffleList,
    addToQueue,
    togglePlay,
    next,
    previous,
    seekTo,
    cycleRepeat,
    shuffle,
  };
}
