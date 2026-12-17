// Cross-platform (iOS + Android) YouTube search/extraction, used as the
// fallback for ytExtractor.ts when the native YtExtractor module (Android
// Kotlin + NewPipeExtractor, see android/) isn't linked — i.e. always on iOS.
//
// Built on youtubei.js (the JS equivalent of NewPipeExtractor — a maintained
// InnerTube client, not a hand-rolled reimplementation of YouTube's protocol).
// Uses the IOS InnerTube client specifically: unlike WEB, its classic
// adaptiveFormats come back with a direct, un-ciphered CDN url (verified
// against live YouTube), so no BotGuard/PoToken challenge or JS evaluator is
// needed for the common case.
import type { Track } from '@nuclearplayer/model';
import { Innertube, YTNodes } from 'youtubei.js/react-native';

import { cached } from '../providers/cache';
import type { ExtractedFormat, FlatCandidate } from './ytExtractor';

const NETWORK_ERROR_CODE = 'E_YT_NETWORK';
const IOS_CLIENT = 'IOS';
// youtubei.js's calls have no built-in timeout — on a stalled connection
// (not dead, just stuck) they can hang far longer than any reasonable UI
// wait, with no error ever surfacing to trigger backend.ts's retry. This
// bounds the wait without actually cancelling the underlying request (no
// AbortSignal plumbed through youtubei.js's public API).
const RESOLVE_TIMEOUT_MS = 20_000;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('YouTube request timeout')), ms);
    promise.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (err) => { clearTimeout(timer); reject(err); },
    );
  });
}

let innertube: Promise<Innertube> | undefined;
let musicSession: Promise<Innertube> | undefined;

function getInnertube(): Promise<Innertube> {
  if (!innertube) {
    innertube = Innertube.create({ retrieve_player: true }).catch((err) => {
      innertube = undefined;
      throw err;
    });
  }
  return innertube;
}

export async function searchMusicTracks(query: string, limit: number): Promise<Track[]> {
  const term = query.trim().replace(/\s+/gu, ' ');
  const tracks = await cached(`youtube-music:${term.toLowerCase()}`, 5 * 60_000, () => loadMusicTracks(term));
  return tracks.slice(0, limit);
}

async function loadMusicTracks(query: string): Promise<Track[]> {
  // Catalog search only needs the session context. Loading the YouTube player
  // is reserved for the separate stream extraction path.
  musicSession ??= Innertube.create({
    generate_session_locally: true,
    retrieve_player: false,
    location: (process.env.EXPO_PUBLIC_NUCLEAR_COUNTRY ?? 'in').toUpperCase(),
  }).catch((err) => {
    musicSession = undefined;
    throw err;
  });
  const session = await withTimeout(musicSession, RESOLVE_TIMEOUT_MS);
  const result = await withTimeout(session.music.search(query, { type: 'song' }), 8000);
  const tracks: Track[] = [];
  const seen = new Set<string>();
  for (const shelf of result.contents?.filterType(YTNodes.MusicShelf) ?? []) {
    for (const item of shelf.contents) {
      const { id, title, artists, duration, thumbnails } = item;
      if (item.item_type !== 'song' || !id || !title || !artists?.length || seen.has(id)) continue;
      seen.add(id);
      tracks.push({
        title,
        artists: artists.map(({ name }) => ({ name, roles: ['main'] })),
        durationMs: duration?.seconds ? duration.seconds * 1000 : undefined,
        artwork: thumbnails.length ? {
          items: [...thumbnails].sort((a, b) => a.width - b.width)
            .map((art) => ({ ...art, purpose: 'cover' })),
        } : undefined,
        source: { provider: 'youtube', id, url: `https://music.youtube.com/watch?v=${id}` },
      });
    }
  }
  return tracks;
}

function rethrowTagged(err: unknown): never {
  if (err instanceof Error && 'code' in err && err.code === 'E_YT_UNAVAILABLE') throw err;
  const message = err instanceof Error ? err.message : String(err);
  const tagged = new Error(message) as Error & { code?: string };
  if (/network|fetch|timeout|ECONNRESET|ENOTFOUND|EAI_AGAIN/i.test(message)) {
    tagged.code = NETWORK_ERROR_CODE;
  }
  throw tagged;
}

export async function search(query: string): Promise<FlatCandidate[]> {
  try {
    const yt = await withTimeout(getInnertube(), RESOLVE_TIMEOUT_MS);
    const results = await withTimeout(yt.search(query, { type: 'video' }), RESOLVE_TIMEOUT_MS);
    const videos = (results.videos ?? results.results ?? []) as {
      id?: string;
      title?: string | { text?: string };
      author?: { name?: string };
      duration?: { seconds?: number };
    }[];
    return videos
      .filter((v) => !!v.id)
      .slice(0, 6)
      .map((v) => ({
        id: v.id as string,
        title: typeof v.title === 'string' ? v.title : v.title?.text ?? '',
        channel: v.author?.name ?? '',
        durationSec: v.duration?.seconds ?? 0,
      }));
  } catch (err) {
    return rethrowTagged(err);
  }
}

const bestByBitrate = <T extends { bitrate?: number }>(formats: T[]): T =>
  formats.reduce((best, f) => ((f.bitrate ?? 0) > (best.bitrate ?? 0) ? f : best));

export async function extract(videoId: string): Promise<ExtractedFormat> {
  try {
    const yt = await withTimeout(getInnertube(), RESOLVE_TIMEOUT_MS);
    const info = await withTimeout(yt.getBasicInfo(videoId, { client: IOS_CLIENT }), RESOLVE_TIMEOUT_MS);

    if (info.playability_status?.status !== 'OK') {
      throw Object.assign(new Error(info.playability_status?.reason || 'Video unavailable'), { code: 'E_YT_UNAVAILABLE' });
    }

    type RawFormat = {
      mime_type?: string;
      bitrate?: number;
      approx_duration_ms?: number;
      has_audio?: boolean;
      decipher: (player: unknown) => Promise<string> | string;
    };
    const adaptive = (info.streaming_data?.adaptive_formats ?? []) as RawFormat[];
    let audioFormats = adaptive.filter((f) => f.mime_type?.startsWith('audio/'));
    if (!audioFormats.length) {
      const progressive = (info.streaming_data?.formats ?? []) as RawFormat[];
      audioFormats = progressive.filter((f) => f.has_audio);
    }
    if (!audioFormats.length) throw new Error('No audio formats available');

    const mp4a = audioFormats.filter((f) => f.mime_type?.includes('mp4a'));
    const best = bestByBitrate(mp4a.length ? mp4a : audioFormats);

    const url = await withTimeout(Promise.resolve(best.decipher(yt.session.player)), RESOLVE_TIMEOUT_MS);
    if (!url || typeof url !== 'string') throw new Error('Could not resolve stream URL');

    const container = best.mime_type?.includes('webm') ? 'webm' : 'm4a';
    const codec = best.mime_type?.match(/codecs="([^"]+)"/)?.[1] ?? 'unknown';

    return {
      url,
      codec,
      container,
      bitrateKbps: Math.round((best.bitrate ?? 0) / 1000),
      durationMs: best.approx_duration_ms ?? 0,
    };
  } catch (err) {
    return rethrowTagged(err);
  }
}
