import type { Track } from '@nuclearplayer/model';
import { useCallback, useEffect, useState } from 'react';
import TrackPlayer, {
  RepeatMode,
  State,
  usePlaybackState,
} from 'react-native-track-player';

import { prefetchStream, withResolvedStream } from '../data/backend';
import { useDownloads } from '../stores/downloads';
import { useNowPlaying } from '../stores/nowPlaying';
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

// Playback control hook. Wraps react-native-track-player with helpers that
// speak in shared @nuclearplayer/model Tracks, so screens never touch the
// RNTP-specific track shape directly.
// Cycle order for the repeat button: no repeat → loop this song → loop queue.
const REPEAT_CYCLE: RepeatMode[] = [
  RepeatMode.Off,
  RepeatMode.Track,
  RepeatMode.Queue,
];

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
    await setupPlayer();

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
      // Swap in the offline download when one exists — plays without network.
      const dl = useDownloads.getState().items;
      const asPlayable = (t: Track): Track => {
        const d = dl[trackId(t)];
        return d?.status === 'done' && d.track.localFile?.fileUri ? d.track : t;
      };

      const tapped = asPlayable(track);
      // Already playable (downloaded, or already carries a stream) → play the
      // whole context as a queue so it auto-advances (fixes downloads/albums
      // only playing one track). Tapping a single track — as opposed to the
      // explicit "Play" button on an album/playlist (see playList) — always
      // means "keep the music going": radio mode stays on even for a
      // multi-item context, so the service tops the queue up with
      // recommendations well before a short list (e.g. a few recently-played
      // tracks) runs dry, instead of leaving the queue looking empty until
      // every item in that list has played.
      if (streamUrl(tapped)) {
        const list = (context ?? [track]).map(asPlayable);
        const index = Math.max(
          0,
          list.findIndex((t) => trackId(t) === trackId(track)),
        );
        setRadioMode(true);
        return playQueue(list, index);
      }

      // Search results have no stream yet — resolve on demand. Show the track in
      // the mini player immediately (loading) so the wait doesn't feel frozen,
      // then play it (often a cache hit if it was prefetched). Endless radio: the
      // service tops up the queue with recommendations as it runs low.
      setRadioMode(true);
      const np = useNowPlaying.getState();
      np.set(asMetadata(track));
      np.setLoading(true);
      try {
        const resolved = await withResolvedStream(track);
        await playQueue([resolved], 0);
      } finally {
        np.setLoading(false);
      }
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
      if (tracks.length === 0) {return;}
      // Explicit list — don't dilute it with recommendations (recs resume once
      // it ends, via the queue-ended handler).
      setRadioMode(false);
      const start = tracks[startIndex] ?? tracks[0];
      const np = useNowPlaying.getState();
      np.set(asMetadata(start));
      np.setLoading(true);
      try {
        const resolved = await withResolvedStream(start);
        await playQueue([resolved], 0);
      } finally {
        np.setLoading(false);
      }
      // Enqueue the tracks after the start one, in order, resolving as we go.
      void (async () => {
        for (const t of tracks.slice(startIndex + 1)) {
          try {
            const r = await withResolvedStream(t);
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

  const togglePlay = useCallback(async () => {
    await setupPlayer();
    const state = (await TrackPlayer.getPlaybackState()).state;
    if (state === State.Playing) {
      await TrackPlayer.pause();
    } else {
      await TrackPlayer.play();
    }
  }, []);

  const next = useCallback(() => TrackPlayer.skipToNext().catch(() => {}), []);
  const previous = useCallback(
    () => TrackPlayer.skipToPrevious().catch(() => {}),
    [],
  );
  const seekTo = useCallback((seconds: number) => TrackPlayer.seekTo(seconds), []);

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
