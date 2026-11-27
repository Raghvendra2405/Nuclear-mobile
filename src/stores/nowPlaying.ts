import type { Track } from '@nuclearplayer/model';
import { create } from 'zustand';

// The shared @nuclearplayer/model Track currently loaded for playback.
// react-native-track-player's useActiveTrack only exposes the RNTP track shape;
// this keeps the richer model Track around (for artwork, artists, favoriting).
// `loading` is true from the moment a track is tapped until playback starts, so
// the UI (mini player) can show it immediately instead of feeling frozen while
// the stream resolves.
type NowPlayingState = {
  track: Track | null;
  loading: boolean;
  set: (track: Track | null) => void;
  setLoading: (loading: boolean) => void;
};

export const useNowPlaying = create<NowPlayingState>((set) => ({
  track: null,
  loading: false,
  set: (track) => set({ track }),
  setLoading: (loading) => set({ loading }),
}));
