import { Ionicons } from '@expo/vector-icons';
import { formatArtistNames, type Track } from '@nuclearplayer/model';
import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { FC, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';

import { playbackErrorMessage } from '../data/backend';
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
  onRemoveFromPlaylist?: () => void;
  // Show a spinner (e.g. while resolving a stream) instead of the duration/menu.
  loading?: boolean;
};

export const TrackRow: FC<TrackRowProps> = ({ track, onPress, onRemoveFromPlaylist, loading }) => {
  const art = thumbUrl(track);
  const router = useRouter();
  const { addToQueue } = usePlayback();
  const [menuOpen, setMenuOpen] = useState(false);
  const id = trackId(track);
  const isFav = useFavorites((s) => s.tracks.some((t) => trackId(t) === id));
  const toggleFavorite = useFavorites((s) => s.toggle);

  const handleAddToQueue = () => {
    addToQueue(track)
      .then(() => showToast(`Added "${track.title}" to queue`))
      .catch((err) => showToast(playbackErrorMessage(err, 'Could not add to queue')));
  };

  const handleAddToPlaylist = () => {
    remember([track]);
    router.push({ pathname: '/add-to-playlist', params: { id: trackId(track) } });
  };

  return (
    <View className="flex-row items-center gap-1 pr-3">
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        className="flex-1 flex-row items-center gap-3 rounded-2xl py-3 pl-3 active:bg-surfaceElevated"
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
        {!loading && <Text className="text-sm text-muted">{formatDuration(track.durationMs)}</Text>}
      </Pressable>
      {loading ? (
        <ActivityIndicator size="small" color={colors.primary} />
      ) : (
        <>
          <Pressable
            className="h-11 w-9 items-center justify-center"
            accessibilityRole="button"
            accessibilityLabel={`More actions for ${track.title}`}
            onPress={() => setMenuOpen(true)}
          >
            <Ionicons name="ellipsis-vertical" size={18} color={colors.muted} />
          </Pressable>
          <DownloadButton track={track} size={20} />
        </>
      )}
      {menuOpen && (
        <TrackActionsSheet
          visible
          track={track}
          onClose={() => setMenuOpen(false)}
          onAddToQueue={handleAddToQueue}
          onAddToPlaylist={handleAddToPlaylist}
          onRemoveFromPlaylist={onRemoveFromPlaylist}
          isFavorite={isFav}
          onToggleFavorite={() => toggleFavorite(track)}
        />
      )}
    </View>
  );
};
