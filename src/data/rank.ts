// Candidate ranking — ported as-is from the backend's ytdlp.ts scoreCandidate,
// so a video matching the search query by title/channel/duration wins over
// just "whatever NewPipeExtractor ranked first", same logic that was already
// tuned and tested server-side.
import type { FlatCandidate } from './ytExtractor';

const norm = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

const JUNK = [
  'live',
  'cover',
  'remix',
  'reaction',
  'sped up',
  'slowed',
  'karaoke',
  'instrumental',
  '8d',
  'nightcore',
  'mashup',
];

const scoreCandidate = (e: FlatCandidate, query: string, durationSec?: number): number => {
  let score = 0;
  const channel = (e.channel ?? '').toLowerCase();
  if (channel.endsWith('- topic')) score += 50; // auto-generated clean audio
  if (channel.includes('vevo') || channel.includes('official')) score += 20;

  const title = norm(e.title ?? '');
  const q = norm(query);
  const words = q.split(' ').filter(Boolean);
  const overlap = words.filter((w) => title.includes(w)).length / Math.max(1, words.length);
  score += overlap * 30;

  for (const bad of JUNK) {
    if (title.includes(bad) && !q.includes(bad)) score -= 25;
  }

  if (durationSec && e.durationSec) {
    const diff = Math.abs(e.durationSec - durationSec);
    if (diff <= 3) score += 40;
    else if (diff <= 8) score += 20;
    else score -= Math.min(30, diff);
  }
  return score;
};

export const pickBestCandidate = (
  candidates: FlatCandidate[],
  query: string,
  durationSec?: number,
): FlatCandidate | undefined =>
  candidates.length
    ? candidates.reduce((best, c) =>
        scoreCandidate(c, query, durationSec) > scoreCandidate(best, query, durationSec) ? c : best,
      )
    : undefined;
