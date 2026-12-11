import type { Track } from '@nuclearplayer/model';
import TrackPlayer, { Event, State, type Track as RNTPTrack } from 'react-native-track-player';

import { recordPlaybackProgress, resetPlaybackSample } from '../analytics/activity';
import { getRecommendations, refreshStreamCandidate, withResolvedStream } from '../data/backend';
import { useAutoplay } from '../stores/autoplay';
import { useNowPlaying } from '../stores/nowPlaying';
import { useRecentlyPlayed } from '../stores/recentlyPlayed';
import { useSyncRoom } from '../sync/store';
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
      // Autoplay can be turned off mid-refill (this loop awaits a batch of
      // resolves per iteration) — without this check, a disable only took
      // effect once the whole multi-attempt fill finished, still appending
      // tracks in the meantime.
      if (!useAutoplay.getState().enabled) {return false;}
      const { queue, upcoming } = await upcomingCount();
      if (upcoming >= target) {return true;}
      // MAX_QUEUE bounds how far *ahead* the queue grows, not the raw queue
      // length — TrackPlayer doesn't drop already-played entries on its own,
      // so queue.length keeps counting history forever and would stop
      // refilling long before there were actually 40 upcoming tracks.
      if (upcoming >= MAX_QUEUE) {return false;}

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
export async function refillRadio(): Promise<void> {
  // A listening party's queue is driven entirely by room state (src/sync/
  // driver.ts) — injecting local recommendation filler here would add
  // tracks the room (and other members) never agreed to, independent of
  // room state.
  if (useSyncRoom.getState().room) {return;}
  if (refilling || !isRadioMode() || !useAutoplay.getState().enabled) {return;}
  refilling = true;
  try {
    const queue = await TrackPlayer.getQueue();
    const activeIndex = await TrackPlayer.getActiveTrackIndex();
    if (activeIndex == null) {return;}
    const upcoming = queue.length - 1 - activeIndex;
    if (upcoming >= MIN_UPCOMING) {return;}
    if (upcoming >= MAX_QUEUE) {return;}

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
  // Shares `refilling` with refillRadio() — both call fillQueueTo against the
  // same TrackPlayer queue, and without a shared mutex they can run
  // concurrently (the queue running low right as the last track ends fires
  // both PlaybackActiveTrackChanged and PlaybackQueueEnded close together),
  // double-adding tracks or overshooting MAX_QUEUE since neither loop sees
  // the other's in-flight adds.
  if (useSyncRoom.getState().room) {return;} // room state decides what plays next, not local radio
  if (refilling) {return;}
  refilling = true;
  try {
    if (!useAutoplay.getState().enabled) {return;}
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
  } finally {
    refilling = false;
  }
}

// A track's stream URL can fail to load (dead/expired link, upstream 403,
// network blip) — without this, the player just sits frozen at 0:00 forever
// with no feedback. Retry a couple of times first (handles a transient blip
// or a slow connection that just needs more time), re-resolving a fresh URL
// on each attempt rather than reloading the exact one that just failed — a
// dead/expired CDN url (the common real-world cause once a track's been
// cached a while, not just a network blip) would otherwise fail identically
// every time no matter how many attempts are left. Only drop the track and
// move on once retries are exhausted.
const MAX_RETRIES_PER_TRACK = 2;
const RETRY_BACKOFF_MS = 800;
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
        // Back off a little before retrying (longer each attempt) — smooths
        // over a slow/flaky connection instead of hammering it immediately.
        await new Promise((r) => setTimeout(r, RETRY_BACKOFF_MS * (attempts + 1)));

        const model = recall(id) ?? (active ? modelFromRntp(active) : undefined);
        if (model) {
          try {
            const refreshed = await refreshStreamCandidate(model);
            // The backoff + resolve above can take a couple of seconds — the
            // user may have since tapped a different track (or the queue
            // shifted for some other reason) while this was in flight.
            // Re-check right before mutating rather than trusting the index/
            // id captured at the top, otherwise this silently swaps out
            // whatever the user picked next for the track that just failed.
            const nowActive = await TrackPlayer.getActiveTrack();
            const nowId = nowActive?.id != null ? String(nowActive.id) : undefined;
            const nowIndex = await TrackPlayer.getActiveTrackIndex();
            if (nowId !== id || nowIndex == null) {return;}
            const rntp = toRNTPTrack(refreshed);
            if (rntp) {
              await TrackPlayer.remove(nowIndex);
              await TrackPlayer.add(rntp, nowIndex);
              const meta = { ...refreshed };
              delete meta.streamCandidates;
              remember([meta]);
              await TrackPlayer.skip(nowIndex);
              await TrackPlayer.play();
              return;
            }
          } catch {
            // re-resolution itself failed (e.g. no network at all right
            // now) — fall through to a plain retry of the existing entry.
          }
        }
        // Same staleness concern applies to the plain retry fallback below.
        const stillActive = await TrackPlayer.getActiveTrack();
        if (stillActive?.id != null && String(stillActive.id) === id) {
          await TrackPlayer.retry();
        }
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
  TrackPlayer.addEventListener(Event.PlaybackError, onPlaybackError);
  // In an active listening party, playback is driven by room state — lock-
  // screen/headset controls have to go through the room (same as the local
  // play/pause/skip buttons in usePlayback.ts) so every member's player
  // reacts, instead of this one device quietly diverging from what the room
  // thinks is happening.
  TrackPlayer.addEventListener(Event.RemotePlay, () => {
    const room = useSyncRoom.getState().room;
    if (room) {useSyncRoom.getState().play(); return;}
    TrackPlayer.play();
  });
  TrackPlayer.addEventListener(Event.RemotePause, () => {
    const room = useSyncRoom.getState().room;
    if (room) {useSyncRoom.getState().pause(); return;}
    TrackPlayer.pause();
  });
  TrackPlayer.addEventListener(Event.RemoteStop, () => TrackPlayer.stop());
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
