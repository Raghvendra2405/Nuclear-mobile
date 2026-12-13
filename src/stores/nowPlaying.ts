import type { Track } from '@nuclearplayer/model';
import { create } from 'zustand';

// The shared @nuclearplayer/model Track currently loaded for playback.
// react-native-track-player's useActiveTrack only exposes the RNTP track shape;
// this keeps the richer model Track around (for artwork, artists, favoriting).
// `loading` tracks a pending play request while `track` describes the active audio.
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
