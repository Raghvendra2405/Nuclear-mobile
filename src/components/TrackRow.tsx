import { Ionicons } from '@expo/vector-icons';
import { formatArtistNames, type Track } from '@nuclearplayer/model';
import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { FC, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';

import { formatDuration } from '../format';
import { thumbUrl, trackId } from '../playback/mapTrack';
import { remember } from '../playback/queueRegistry';
import { usePlayback } from '../playback/usePlayback';
import { useFavorites } from '../stores/favorites';
import { showToast } from '../stores/toast';
import { colors } from '../theme';
import { DownloadButton } from './DownloadButton';
import { TrackActionsSheet } from './TrackActionsSheet';

type TrackRowProps = {
  track: Track;
  index: number;
  onPress?: () => void;
  // Show a spinner (e.g. while resolving a stream) instead of the duration/menu.
  loading?: boolean;
};

export const TrackRow: FC<TrackRowProps> = ({ track, index, onPress, loading }) => {
  const art = thumbUrl(track);
  const router = useRouter();
  const { addToQueue } = usePlayback();
  const [menuOpen, setMenuOpen] = useState(false);
  const favorites = useFavorites((s) => s.tracks);
  const toggleFavorite = useFavorites((s) => s.toggle);
  const isFav = favorites.some((t) => trackId(t) === trackId(track));

  const handleAddToQueue = () => {
    addToQueue(track)
      .then(() => showToast(`Added "${track.title}" to queue`))
      .catch(() => showToast('Could not add to queue'));
  };

  const handleAddToPlaylist = () => {
    remember([track]);
    router.push({ pathname: '/add-to-playlist', params: { id: trackId(track) } });
  };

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
        <Pressable hitSlop={10} onPress={() => setMenuOpen(true)}>
          <Ionicons name="ellipsis-vertical" size={18} color={colors.muted} />
        </Pressable>
        <DownloadButton track={track} size={20} />
      </>
    )}
    <TrackActionsSheet
      visible={menuOpen}
      track={track}
      onClose={() => setMenuOpen(false)}
      onAddToQueue={handleAddToQueue}
      onAddToPlaylist={handleAddToPlaylist}
      isFavorite={isFav}
      onToggleFavorite={() => toggleFavorite(track)}
    />
  </Pressable>
  );
};
