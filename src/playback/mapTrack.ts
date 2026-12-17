import { formatArtistNames, type Track } from '@nuclearplayer/model';
import type { Track as RNTPTrack } from 'react-native-track-player';

import { streamProxyUrl } from '../data/backend';

let queueEntrySequence = 0;

// A stable id for an RNTP queue entry, derived from the model's ProviderRef.
export const trackId = (track: Track): string =>
  `${track.source.provider}:${track.source.id}`;

const playableStreamCandidate = (track: Track) =>
  track.streamCandidates?.find((candidate) => !candidate.failed && candidate.stream?.url);

// First playable URL on a model Track, if any. A downloaded local file wins so
// playback works offline; otherwise fall back to a resolved stream candidate.
export const streamUrl = (track: Track): string | undefined =>
  track.localFile?.fileUri ?? playableStreamCandidate(track)?.stream?.url;

// Smallest artwork (for list thumbnails).
export const thumbUrl = (track: Track): string | undefined =>
  track.artwork?.items[0]?.url;

// Largest artwork (for the Now Playing card / lock screen — avoids blur).
export const artworkUrl = (track: Track): string | undefined => {
  const items = track.artwork?.items;
  return items?.[items.length - 1]?.url;
};

// Map a shared @nuclearplayer/model Track to a react-native-track-player Track.
// Returns null when the track has no resolvable stream (nothing to play).
export const toRNTPTrack = (track: Track): RNTPTrack | null => {
  const url = streamUrl(track);
  if (!url) {
    return null;
  }
  return {
    id: trackId(track),
    queueEntryId: String(++queueEntrySequence),
    streamRecordingId: track.localFile?.fileUri ? track.localFile.mediaSource?.id : playableStreamCandidate(track)?.id,
    url: streamProxyUrl(url),
    title: track.title,
    artist: formatArtistNames(track.artists),
    album: track.album?.title,
    artwork: artworkUrl(track),
    duration: track.durationMs ? track.durationMs / 1000 : undefined,
  };
};
