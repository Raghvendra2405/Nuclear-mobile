import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { FlatList, Pressable, Text, View } from 'react-native';

import { EmptyState } from '../../src/components/EmptyState';
import { ScreenHeader } from '../../src/components/ScreenHeader';
import { TrackRow } from '../../src/components/TrackRow';
import { trackId } from '../../src/playback/mapTrack';
import { usePlayback } from '../../src/playback/usePlayback';
import { usePlaylists } from '../../src/stores/playlists';
import { colors } from '../../src/theme';

export default function PlaylistDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { playList } = usePlayback();
  const playlist = usePlaylists((s) => s.playlists.find((p) => p.id === id));
  const removePlaylist = usePlaylists((s) => s.remove);

  if (!playlist) {
    return (
      <View className="flex-1 bg-background">
        <ScreenHeader title="Playlist" />
        <EmptyState icon="alert-circle-outline" title="Playlist not found" />
      </View>
    );
  }

  return (
    <View className="flex-1 bg-background">
      <ScreenHeader
        title={playlist.name}
        right={
          <Pressable
            hitSlop={10}
            onPress={() => {
              removePlaylist(playlist.id);
              router.back();
            }}
          >
            <Ionicons name="trash-outline" size={22} color={colors.muted} />
          </Pressable>
        }
      />
      <FlatList
        data={playlist.tracks}
        keyExtractor={(t) => trackId(t)}
        contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 32, flexGrow: 1 }}
        ListHeaderComponent={
          playlist.tracks.length > 0 ? (
            <Pressable
              onPress={() => playList(playlist.tracks, 0)}
              className="mb-3 flex-row items-center justify-center gap-2 rounded-2xl bg-primary py-3 active:opacity-80"
            >
              <Ionicons name="play" size={20} color={colors.background} />
              <Text className="text-base font-semibold" style={{ color: colors.background }}>
                Play
              </Text>
            </Pressable>
          ) : undefined
        }
        renderItem={({ item, index }) => (
          <TrackRow
            track={item}
            index={index}
            onPress={() => playList(playlist.tracks, index)}
          />
        )}
        ListEmptyComponent={
          <EmptyState
            icon="musical-notes-outline"
            title="Empty playlist"
            subtitle="Add tracks from the player"
          />
        }
      />
    </View>
  );
}
