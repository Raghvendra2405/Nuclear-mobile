import { Ionicons } from '@expo/vector-icons';
import type { Track } from '@nuclearplayer/model';
import { Pressable, Text, View } from 'react-native';

import { playbackErrorMessage } from '../data/backend';
import { usePlayback } from '../playback/usePlayback';
import { showToast } from '../stores/toast';
import { colors } from '../theme';

type Props = {
  tracks: Track[];
  playLabel?: string;
  errorMessage?: string;
  onShuffle?: (order: Track[]) => void;
};

export function CollectionPlaybackActions({
  tracks,
  playLabel = 'Play',
  errorMessage = "Couldn't play these tracks",
  onShuffle,
}: Props) {
  const { playList, shuffleList } = usePlayback();
  if (!tracks.length) return null;

  return (
    <View className="flex-row gap-2">
      <Pressable
        accessibilityRole="button"
        onPress={() => playList(tracks).catch((err) => showToast(playbackErrorMessage(err, errorMessage)))}
        className="min-h-12 flex-1 flex-row items-center justify-center gap-2 rounded-2xl bg-primary px-3 py-3 active:opacity-80"
      >
        <Ionicons name="play" size={20} color={colors.background} />
        <Text className="text-base font-semibold" style={{ color: colors.background }}>{playLabel}</Text>
      </Pressable>
      {tracks.length > 1 && (
        <Pressable
          accessibilityRole="button"
          onPress={() => shuffleList(tracks, onShuffle).catch((err) => showToast(playbackErrorMessage(err, errorMessage)))}
          className="min-h-12 flex-1 flex-row items-center justify-center gap-2 rounded-2xl bg-surfaceElevated px-3 py-3 active:opacity-80"
        >
          <Ionicons name="shuffle" size={20} color={colors.primary} />
          <Text className="text-base font-semibold text-foreground">Shuffle</Text>
        </Pressable>
      )}
    </View>
  );
}
