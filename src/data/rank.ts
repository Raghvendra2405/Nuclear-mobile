import type { Track } from '@nuclearplayer/model';

import type { FlatCandidate } from './ytExtractor';

export const normalizeName = (value: string): string =>
  value.normalize('NFKC').toLowerCase().replace(/['’]/gu, '')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();

export const containsPhrase = (text: string, phrase: string): boolean =>
  Boolean(phrase) && ` ${text} `.includes(` ${phrase} `);

const artistNames = (track: Track): string[] => track.artists.flatMap(({ name }) =>
  [name, ...name.split(/\s+(?:&|and|feat\.?|ft\.?)\s+|[,·]/iu)].map(normalizeName),
).filter(Boolean);

const VERSION_MARKERS = [
  'live', 'cover', 'remix', 'mix', 'reaction', 'sped up', 'slowed', 'karaoke',
  'instrumental', 'acoustic', 'reprise', '8d', 'nightcore', 'mashup', 'lofi', 'lo fi',
  'reverb', 'medley', 'extended', 'edit', 'tribute', 'shorts', 'teaser',
];

// Album and video lengths can differ by a short intro or outro.
export function matchesDuration(expectedMs?: number, actualMs?: number): boolean {
  if (!expectedMs || !actualMs) return true;
  const tolerance = Math.max(10_000, Math.min(20_000, expectedMs * 0.08));
  return Math.abs(expectedMs - actualMs) <= tolerance;
}

export function rankCandidates(track: Track, candidates: FlatCandidate[]): FlatCandidate[] {
  const title = normalizeName(track.title);
  const artists = artistNames(track);
  const ranked = candidates.flatMap((candidate) => {
    const candidateTitle = normalizeName(candidate.title);
    const channel = normalizeName(candidate.channel);
    if (!containsPhrase(candidateTitle, title)) return [];
    if (!matchesDuration(track.durationMs, candidate.durationSec * 1000)) return [];
    if (VERSION_MARKERS.some((marker) =>
      containsPhrase(candidateTitle, marker) && !containsPhrase(title, marker),
    )) return [];

    const channelArtist = artists.some((name) => containsPhrase(channel, name));
    // Only check the portion outside the song title. An artist name that
    // happens to be part of the title is no evidence of who recorded it.
    const titleCredit = ` ${candidateTitle} `.replace(` ${title} `, ' ');
    const creditedArtist = artists.some((name) => containsPhrase(titleCredit, name));
    if (artists.length && !channelArtist && !creditedArtist) return [];
    const exactTitle = candidateTitle === title;
    if (!artists.length && (!exactTitle || !track.durationMs || !candidate.durationSec)) return [];

    const difference = track.durationMs && candidate.durationSec
      ? Math.abs(track.durationMs / 1000 - candidate.durationSec) : 10;
    const score = Number(exactTitle) * 40 + Number(channelArtist) * 25 +
      Number(creditedArtist) * 10 + Number(channel.endsWith(' topic')) * 10 - difference;
    return [{ candidate, score }];
  });
  return ranked.sort((a, b) => b.score - a.score).map(({ candidate }) => candidate);
}

// Saregama's catalog recording, verified against the original artist credits
// and release length. Also used to identify legacy offline copies to replace.
export function knownRecording(track: Track): FlatCandidate | undefined {
  if (normalizeName(track.title) !== 'dabya ni karde') return undefined;
  const artists = artistNames(track);
  if (!artists.includes('bintu pabra') && !artists.includes('ndee kundu')) return undefined;
  if (!matchesDuration(220_000, track.durationMs)) return undefined;
  return { id: 'KBhwuAWYd8E', title: 'Dabya Ni Karde', channel: 'Bintu Pabra & Ndee Kundu', durationSec: 220 };
}

export function playableLocalFile(track: Track): Track['localFile'] {
  const originalId = track.source.provider === 'youtube' ? track.source.id : knownRecording(track)?.id;
  const file = track.localFile;
  if (originalId && (file?.mediaSource?.provider !== 'youtube' || file.mediaSource.id !== originalId)) {
    return undefined;
  }
  return file;
}
