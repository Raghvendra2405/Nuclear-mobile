import { Ionicons } from '@expo/vector-icons';
import { formatArtistNames, type Track } from '@nuclearplayer/model';
import { Image } from 'expo-image';
import { FC } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';

import { formatDuration } from '../format';
import { thumbUrl } from '../playback/mapTrack';
import { colors } from '../theme';
import { DownloadButton } from './DownloadButton';

type TrackRowProps = {
  track: Track;
  index: number;
  onPress?: () => void;
  // Show a spinner (e.g. while resolving a stream) instead of the duration/menu.
  loading?: boolean;
};

export const TrackRow: FC<TrackRowProps> = ({ track, index, onPress, loading }) => {
  const art = thumbUrl(track);
  return (
  <Pressable
    onPress={onPress}
    className="flex-row items-center gap-4 rounded-2xl px-3 py-3 active:bg-surfaceElevated"
  >
    <View className="h-12 w-12 items-center justify-center overflow-hidden rounded-xl bg-surfaceElevated">
      {art ? (
        <Image
          source={{ uri: art }}
          style={{ width: 48, height: 48 }}
          cachePolicy="memory-disk"
          recyclingKey={art}
        />
      ) : (
        <Ionicons name="musical-note" size={20} color={colors.muted} />
      )}
    </View>
    <View className="flex-1">
      <Text className="text-base font-semibold text-foreground" numberOfLines={1}>
        {track.title}
      </Text>
      <Text className="text-sm text-muted" numberOfLines={1}>
        {formatArtistNames(track.artists)}
      </Text>
    </View>
    {loading ? (
      <ActivityIndicator size="small" color={colors.primary} />
    ) : (
      <>
        <Text className="text-sm text-muted">{formatDuration(track.durationMs)}</Text>
        <DownloadButton track={track} size={20} />
      </>
    )}
  </Pressable>
  );
};
