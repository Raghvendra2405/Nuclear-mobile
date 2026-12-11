import type { Track } from '@nuclearplayer/model';
import { useCallback, useEffect, useState } from 'react';
import TrackPlayer, {
  RepeatMode,
  State,
  usePlaybackState,
} from 'react-native-track-player';

import { prefetchStream, withResolvedStream } from '../data/backend';
import { useSyncRoom } from '../sync/store';
import { useDownloads } from '../stores/downloads';
import { useNowPlaying } from '../stores/nowPlaying';
import { showToast } from '../stores/toast';
import { streamUrl, toRNTPTrack, trackId } from './mapTrack';
import { remember, setRadioMode } from './queueRegistry';
import { setupPlayer } from './setup';

// Keep only track metadata (drop the resolved stream) for stores that outlive a
// stream URL's short lifetime — playback re-resolves on demand.
const asMetadata = (track: Track): Track => {
  const meta = { ...track };
  delete meta.streamCandidates;
  return meta;
};

// "Up Next" / endless-radio refilling is handled by the playback service
// (refillRadio), which tops the queue up with recommendations as it runs low.

// Bumped by every playQueue() call (the one choke point every play path goes
// through). playList()'s background enqueue loop checks this before each add
// so that starting a different playback session mid-resolve stops it from
// polluting the new queue with leftover tracks from the one it just abandoned.
let playEpoch = 0;

// Bumped at the start of every playTrack()/playList() call — the "most
// recent play intent." A slow withResolvedStream() for an earlier tap must
// not override whatever a later tap already started playing: without this,
// tapping track A (slow network resolve) then quickly tapping track B (fast
// resolve) would play B first, then get silently replaced by A once its
// resolution finally lands.
let playSeq = 0;

// Swap in the offline download when one exists, so playback (and playlist
// background-resolution) works without network for anything already
// downloaded — used by every play path, not just the one that happens to
// already carry a resolved stream.
function asPlayable(track: Track): Track {
  const d = useDownloads.getState().items[trackId(track)];
  return d?.status === 'done' && d.track.localFile?.fileUri ? d.track : track;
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
  return out;
}

export function usePlayback() {
  const playbackState = usePlaybackState();
  const [repeatMode, setRepeatMode] = useState<RepeatMode>(RepeatMode.Off);

  // Sync the initial repeat mode from the player (survives screen remounts).
  useEffect(() => {
    let cancelled = false;
    setupPlayer()
      .then(() => TrackPlayer.getRepeatMode())
      .then((mode) => !cancelled && setRepeatMode(mode))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  // Load a list of tracks as the queue and start playing at `startIndex`.
  const playQueue = useCallback(async (tracks: Track[], startIndex = 0) => {
    if (blockedByParty()) {return;}
    await setupPlayer();
    playEpoch++;

    const target = tracks[startIndex];
    const rntpTracks = tracks
      .map(toRNTPTrack)
      .filter((t): t is NonNullable<typeof t> => t !== null);

    if (rntpTracks.length === 0) {
      return;
    }

    await TrackPlayer.reset();
    // Register the full model tracks so the service can recover them for
    // now-playing/history when the active track changes.
    remember(tracks);
    await TrackPlayer.add(rntpTracks);

    // Some tracks may have been dropped (no stream); resolve the real index by id.
    const targetId = target ? trackId(target) : rntpTracks[0].id;
    const resolvedIndex = Math.max(
      0,
      rntpTracks.findIndex((t) => t.id === targetId),
    );
    if (resolvedIndex > 0) {
      await TrackPlayer.skip(resolvedIndex);
    }
    await TrackPlayer.play();
    // now-playing + history are set by the service's PlaybackActiveTrackChanged.
  }, []);

  const playTrack = useCallback(
    async (track: Track, context?: Track[]) => {
      if (blockedByParty()) {return;}
      playSeq++;
      const mySeq = playSeq;

      // Tapping a single track — as opposed to the explicit "Play" button on
      // an album/playlist (see playList) — always means "keep the music
      // going": radio mode stays on even for a multi-item context, so the
      // service tops the queue up with recommendations well before a short
      // list (e.g. a few recently-played tracks) runs dry.
      setRadioMode(true);

      const list = (context ?? [track]).map(asPlayable);
      const index = Math.max(0, list.findIndex((t) => trackId(t) === trackId(track)));
      const tapped = list[index];

      const np = useNowPlaying.getState();
      // If resolution fails below, revert to this rather than leaving
      // favorites/downloads/lyrics (all driven off nowPlaying) pointing at a
      // track that never actually started — while the previous track, if
      // any, keeps playing underneath.
      const previousTrack = np.track;
      np.set(asMetadata(tapped));
      np.setLoading(true);
      try {
        const resolvedStart = streamUrl(tapped) ? tapped : await withResolvedStream(tapped);
        // A newer tap has since started — don't let this slower one override
        // whatever that one already put on screen/in the player.
        if (playSeq !== mySeq) {return;}
        await playQueue([resolvedStart], 0);
      } catch (err) {
        if (playSeq === mySeq) {np.set(previousTrack);}
        throw err;
      } finally {
        if (playSeq === mySeq) {np.setLoading(false);}
      }

      // Resolve + append the rest of the context (continuing forward from
      // the tapped track, wrapping to the beginning) in the background, same
      // pattern as playList — so tapping into an album/artist/favorites/
      // history list queues the whole thing, not just the one tapped track,
      // and downloaded-but-not-yet-resolved siblings aren't silently dropped.
      const epoch = playEpoch;
      const rest = [...list.slice(index + 1), ...list.slice(0, index)];
      void (async () => {
        for (const t of rest) {
          if (playEpoch !== epoch) {return;}
          // The user can join (or be driven into) a listening party while
          // this background resolve is still running — the room driver owns
          // the queue exclusively from that point on, and appending solo
          // tracks here would bleed unrelated audio into it.
          if (useSyncRoom.getState().room) {return;}
          try {
            const r = streamUrl(t) ? t : await withResolvedStream(t);
            if (playEpoch !== epoch) {return;}
            const rntp = toRNTPTrack(r);
            if (rntp) {
              remember([asMetadata(t)]);
              await TrackPlayer.add(rntp);
            }
          } catch {
            // skip a track that won't resolve
          }
        }
      })();
    },
    [playQueue],
  );

  // Fire-and-forget: warm the resolve cache for tracks the user is likely to
  // play (e.g. the top search results) so tapping them is near-instant.
  const prefetch = useCallback((tracks: Track[], count = 4) => {
    for (const t of tracks.slice(0, count)) {prefetchStream(t);}
  }, []);

  // Play a whole list (playlist/album) in order starting at startIndex: resolve
  // and play the start track now, then resolve + enqueue the rest in order in
  // the background (no recommendation filler, unlike playTrack).
  const playList = useCallback(
    async (tracks: Track[], startIndex = 0) => {
      if (blockedByParty()) {return;}
      if (tracks.length === 0) {return;}
      playSeq++;
      const mySeq = playSeq;
      // Explicit list — don't dilute it with recommendations (recs resume once
      // it ends, via the queue-ended handler).
      setRadioMode(false);

      const np = useNowPlaying.getState();
      const previousTrack = np.track;
      const safeStart = tracks[startIndex] ? startIndex : 0;

      // Walk forward until a track actually resolves — a single dead/
      // unplayable track (expired link, no match found) shouldn't take the
      // whole album/playlist down with it; the background loop below already
      // skips individual failures the same way once things are underway.
      let workingIndex = -1;
      let resolved: Track | undefined;
      for (let i = safeStart; i < tracks.length; i++) {
        if (playSeq !== mySeq) {return;}
        const candidate = asPlayable(tracks[i]);
        np.set(asMetadata(candidate));
        np.setLoading(true);
        try {
          resolved = streamUrl(candidate) ? candidate : await withResolvedStream(candidate);
          workingIndex = i;
          break;
        } catch {
          // try the next track
        }
      }
      if (playSeq !== mySeq) {return;}
      if (workingIndex === -1 || !resolved) {
        np.set(previousTrack);
        np.setLoading(false);
        throw new Error('Could not play any track in this list');
      }

      try {
        await playQueue([resolved], 0);
      } catch (err) {
        if (playSeq === mySeq) {np.set(previousTrack);}
        throw err;
      } finally {
        if (playSeq === mySeq) {np.setLoading(false);}
      }
      // Enqueue the tracks after the one that actually started, in order,
      // resolving as we go. Captured after playQueue (which just bumped it) —
      // if a different playback session starts before this loop finishes,
      // playEpoch moves on and this loop stops instead of adding stale tracks
      // to the new queue.
      const epoch = playEpoch;
      void (async () => {
        for (const raw of tracks.slice(workingIndex + 1)) {
          if (playEpoch !== epoch) {return;}
          // See the identical guard in playTrack — a party joined mid-resolve
          // takes over the queue, and appending here would bleed solo audio
          // into it.
          if (useSyncRoom.getState().room) {return;}
          const t = asPlayable(raw);
          try {
            const r = streamUrl(t) ? t : await withResolvedStream(t);
            if (playEpoch !== epoch) {return;}
            const rntp = toRNTPTrack(r);
            if (rntp) {
              remember([asMetadata(t)]);
              await TrackPlayer.add(rntp);
            }
          } catch {
            // skip a track that won't resolve
          }
        }
      })();
    },
    [playQueue],
  );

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
    await setupPlayer();
    const playable = asPlayable(track);
    const resolved = streamUrl(playable) ? playable : await withResolvedStream(playable);
    const rntp = toRNTPTrack(resolved);
    if (!rntp) {throw new Error('Could not resolve a stream for this track');}
    remember([asMetadata(track)]);
    await TrackPlayer.add(rntp);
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
    const state = (await TrackPlayer.getPlaybackState()).state;
    if (state === State.Playing) {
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
  const seekTo = useCallback((seconds: number) => {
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
    setRepeatMode(mode);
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
  }, []);

  return {
    playbackState,
    playQueue,
    playTrack,
    playList,
    addToQueue,
    prefetch,
    togglePlay,
    next,
    previous,
    seekTo,
    repeatMode,
    cycleRepeat,
    shuffle,
  };
}
