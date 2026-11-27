import type { Track } from '@nuclearplayer/model';
import TrackPlayer, { Event, type Track as RNTPTrack } from 'react-native-track-player';

import { getRecommendations, withResolvedStream } from '../data/backend';
import { useNowPlaying } from '../stores/nowPlaying';
import { useRecentlyPlayed } from '../stores/recentlyPlayed';
import { toRNTPTrack } from './mapTrack';
import { isRadioMode, recall, remember, setRadioMode, wasQueued } from './queueRegistry';

// Keep at least this many upcoming tracks queued in radio mode; refill when below.
const MIN_UPCOMING = 5;
const MAX_QUEUE = 40;
// Request well more than MIN_UPCOMING per seed — some recs are duplicates
// (wasQueued) or fail to resolve, so a tight batch regularly came up short.
const RECS_PER_SEED = 20;
// Resolve this many recommendations concurrently per batch. Matches the
// native module's worker pool size (YtExtractorModule.kt) — bounded
// deliberately: enough to meaningfully cut refill latency without creating
// a burst pattern or excess simultaneous CPU/network/battery load.
const RESOLVE_CONCURRENCY = 3;
// If one seed's batch doesn't fill the target (sparse/niche artist data),
// try again from a different already-queued track before giving up.
const MAX_SEED_ATTEMPTS = 3;
let refilling = false;

// "Upcoming" count: tracks after the active one, or the whole queue length
// when nothing is active yet (queue genuinely empty, e.g. right after
// PlaybackQueueEnded — there's no active index to subtract against).
async function upcomingCount(): Promise<{ queue: RNTPTrack[]; upcoming: number }> {
  const queue = await TrackPlayer.getQueue();
  const activeIndex = await TrackPlayer.getActiveTrackIndex();
  return { queue, upcoming: activeIndex == null ? queue.length : queue.length - 1 - activeIndex };
}

// Resolve and add recommendations seeded from `seedArtist`/`seedTitle` until
// the upcoming-track count reaches `target` or candidates run out. Returns
// true once the target is met.
async function fillQueueTo(
  target: number,
  seedArtist: string,
  seedTitle: string,
): Promise<boolean> {
  let attempts = 0;
  let artist = seedArtist;
  let title = seedTitle;

  while (attempts < MAX_SEED_ATTEMPTS) {
    attempts++;
    const recs = await getRecommendations(artist, title, RECS_PER_SEED);
    let lastAdded: Track | undefined;

    // The same song can resolve to a different video id each time it's
    // recommended — skip by title+artist, not just the resolved id. Filter
    // up front so concurrency slots aren't spent resolving a known discard.
    const candidates = recs.filter((rec) => !wasQueued(rec));

    for (let i = 0; i < candidates.length; i += RESOLVE_CONCURRENCY) {
      const { queue, upcoming } = await upcomingCount();
      if (upcoming >= target) {return true;}
      if (queue.length >= MAX_QUEUE) {return false;}

      const chunk = candidates.slice(i, i + RESOLVE_CONCURRENCY).filter((rec) => {
        const id = rec.source ? `${rec.source.provider}:${rec.source.id}` : '';
        return id && !queue.some((t) => t.id === id);
      });
      if (chunk.length === 0) {continue;}

      const settled = await Promise.allSettled(chunk.map((rec) => withResolvedStream(rec)));
      for (let j = 0; j < chunk.length; j++) {
        const result = settled[j];
        if (result.status !== 'fulfilled') {continue;}
        const rntp = toRNTPTrack(result.value);
        if (!rntp) {continue;}
        const current = await TrackPlayer.getQueue();
        if (current.some((t) => t.id === rntp.id)) {continue;}
        const meta = { ...chunk[j] };
        delete meta.streamCandidates;
        remember([meta]);
        await TrackPlayer.add(rntp);
        lastAdded = chunk[j];
      }
    }

    if ((await upcomingCount()).upcoming >= target) {return true;}
    // This seed is exhausted (sparse data or all duplicates) — reseed from
    // the last track we did manage to add, if any, and try again.
    if (!lastAdded?.artists?.[0]?.name) {break;}
    artist = lastAdded.artists[0].name;
    title = lastAdded.title;
  }
  return false;
}

// Proactively top up the radio queue with recommendations (seeded from the
// current track) before it runs out, so playback never stalls at the end.
async function refillRadio(): Promise<void> {
  if (refilling || !isRadioMode()) {return;}
  refilling = true;
  try {
    const queue = await TrackPlayer.getQueue();
    const activeIndex = await TrackPlayer.getActiveTrackIndex();
    if (activeIndex == null) {return;}
    if (queue.length - 1 - activeIndex >= MIN_UPCOMING) {return;}
    if (queue.length >= MAX_QUEUE) {return;}

    const active = queue[activeIndex];
    if (!active?.artist || !active?.title) {return;}

    await fillQueueTo(MIN_UPCOMING, active.artist, active.title);
  } catch {
    // best-effort
  } finally {
    refilling = false;
  }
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
async function onActiveTrackChanged(
  event: { track?: RNTPTrack },
): Promise<void> {
  const rntp = event.track ?? (await TrackPlayer.getActiveTrack()) ?? undefined;
  if (!rntp || rntp.id == null) {return;}
  const model = recall(String(rntp.id)) ?? modelFromRntp(rntp);
  useNowPlaying.getState().set(model);
  useNowPlaying.getState().setLoading(false);
  useRecentlyPlayed.getState().add(model);
  // Top up the radio queue if it's running low.
  void refillRadio();
}

// When the queue runs out, keep the music going with recommendations seeded
// from the track that just finished ("endless radio") — fills up to the same
// minimum as refillRadio, not just one track, so playback doesn't immediately
// run dry again after a single add.
async function autoQueueNext(): Promise<void> {
  try {
    // The queue ran out — from here on keep it topped up as endless radio.
    setRadioMode(true);
    const active = await TrackPlayer.getActiveTrack();
    const artist = active?.artist;
    const title = active?.title;
    if (!artist || !title) {return;}

    const filled = await fillQueueTo(MIN_UPCOMING, artist, title);
    const queue = await TrackPlayer.getQueue();
    if (filled || queue.length > 0) {
      await TrackPlayer.play();
      // now-playing + history are set by the PlaybackActiveTrackChanged handler.
    }
  } catch {
    // best-effort; leave playback stopped if it fails
  }
}

// A track's stream URL can fail to load (dead/expired link, upstream 403,
// network blip) — without this, the player just sits frozen at 0:00 forever
// with no feedback. Retry the same track a couple of times first (handles a
// transient blip); only drop it and move on once retries are exhausted.
const MAX_RETRIES_PER_TRACK = 2;
const retryCounts = new Map<string, number>();

async function onPlaybackError(): Promise<void> {
  try {
    const activeIndex = await TrackPlayer.getActiveTrackIndex();
    if (activeIndex == null) return;
    const active = await TrackPlayer.getActiveTrack();
    const id = active?.id != null ? String(active.id) : undefined;

    if (id) {
      const attempts = retryCounts.get(id) ?? 0;
      if (attempts < MAX_RETRIES_PER_TRACK) {
        retryCounts.set(id, attempts + 1);
        await TrackPlayer.retry();
        return;
      }
      retryCounts.delete(id);
    }

    await TrackPlayer.remove(activeIndex);
    const queue = await TrackPlayer.getQueue();
    if (queue.length > 0) {
      await TrackPlayer.play();
    } else {
      useNowPlaying.getState().set(null);
    }
  } catch {
    // best-effort
  } finally {
    useNowPlaying.getState().setLoading(false);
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

async function onProgress({
  position,
  duration,
}: {
  position: number;
  duration: number;
}): Promise<void> {
  if (!duration) {return;}
  const active = await TrackPlayer.getActiveTrack();
  const id = active?.id != null ? String(active.id) : undefined;
  if (!id) {return;}
  const remaining = duration - position;
  if (remaining > 0 && remaining <= FADE_OUT_SEC && fadingOutTrackId !== id) {
    fadingOutTrackId = id;
    rampVolume(1, 0, remaining * 1000);
  }
}

// The playback service runs in a headless JS context and wires the OS media
// controls (lock screen, notification, headset buttons) to the player. It is
// registered via TrackPlayer.registerPlaybackService in the app entry.
export async function PlaybackService(): Promise<void> {
  TrackPlayer.addEventListener(Event.PlaybackActiveTrackChanged, onActiveTrackChanged);
  TrackPlayer.addEventListener(Event.PlaybackActiveTrackChanged, () => {
    fadingOutTrackId = undefined;
    rampVolume(0, 1, FADE_IN_SEC * 1000);
  });
  TrackPlayer.addEventListener(Event.PlaybackProgressUpdated, onProgress);
  TrackPlayer.addEventListener(Event.PlaybackQueueEnded, autoQueueNext);
  TrackPlayer.addEventListener(Event.PlaybackError, onPlaybackError);
  TrackPlayer.addEventListener(Event.RemotePlay, () => TrackPlayer.play());
  TrackPlayer.addEventListener(Event.RemotePause, () => TrackPlayer.pause());
  TrackPlayer.addEventListener(Event.RemoteStop, () => TrackPlayer.stop());
  TrackPlayer.addEventListener(Event.RemoteNext, () =>
    TrackPlayer.skipToNext().catch(() => {}),
  );
  TrackPlayer.addEventListener(Event.RemotePrevious, () =>
    TrackPlayer.skipToPrevious().catch(() => {}),
  );
  TrackPlayer.addEventListener(Event.RemoteSeek, ({ position }) =>
    TrackPlayer.seekTo(position),
  );
  TrackPlayer.addEventListener(Event.RemoteJumpForward, async ({ interval }) => {
    const position = (await TrackPlayer.getProgress()).position;
    await TrackPlayer.seekTo(position + interval);
  });
  TrackPlayer.addEventListener(Event.RemoteJumpBackward, async ({ interval }) => {
    const position = (await TrackPlayer.getProgress()).position;
    await TrackPlayer.seekTo(Math.max(0, position - interval));
  });
}
