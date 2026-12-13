import type { Track } from '@nuclearplayer/model';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Pressable, View } from 'react-native';
import DraggableFlatList, {
  type RenderItemParams,
  ScaleDecorator,
} from 'react-native-draggable-flatlist';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { CollectionPlaybackActions } from '../../src/components/CollectionPlaybackActions';
import { EmptyState } from '../../src/components/EmptyState';
import { PlaylistDownloadButton } from '../../src/components/PlaylistDownloadButton';
import { ScreenHeader } from '../../src/components/ScreenHeader';
import { TrackRow } from '../../src/components/TrackRow';
import { trackId } from '../../src/playback/mapTrack';
import { usePlayback } from '../../src/playback/usePlayback';
import { usePlaylists } from '../../src/stores/playlists';
import { showToast } from '../../src/stores/toast';
import { colors } from '../../src/theme';

export default function PlaylistDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { playList } = usePlayback();
  const playlist = usePlaylists((s) => s.playlists.find((p) => p.id === id));
  const removePlaylist = usePlaylists((s) => s.remove);
  const removeTrack = usePlaylists((s) => s.removeTrack);
  const reorderTracks = usePlaylists((s) => s.reorderTracks);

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
            accessibilityRole="button"
            accessibilityLabel="Delete playlist"
            onPress={() => {
              removePlaylist(playlist.id);
              router.back();
            }}
          >
            <Ionicons name="trash-outline" size={22} color={colors.muted} />
          </Pressable>
        }
      />
      <GestureHandlerRootView style={{ flex: 1 }}>
        <DraggableFlatList
          data={playlist.tracks}
          keyExtractor={(t) => trackId(t)}
          contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 32 + insets.bottom, flexGrow: 1 }}
          onDragEnd={({ data }) => reorderTracks(playlist.id, data)}
          ListHeaderComponent={
            playlist.tracks.length > 0 ? (
              <View className="mb-3 gap-2">
                <CollectionPlaybackActions tracks={playlist.tracks} errorMessage="Couldn't play this playlist" />
                <PlaylistDownloadButton tracks={playlist.tracks} />
              </View>
            ) : undefined
          }
          renderItem={({ item, getIndex, drag, isActive }: RenderItemParams<Track>) => (
            <ScaleDecorator>
              <View
                className="flex-row items-center"
                style={{ opacity: isActive ? 0.7 : 1 }}
              >
                <View className="flex-1">
                  <TrackRow
                    track={item}
                    index={getIndex() ?? 0}
                    onRemoveFromPlaylist={() => {
                      removeTrack(playlist.id, item);
                      showToast('Removed from playlist');
                    }}
                    onPress={() =>
                      playList(playlist.tracks, getIndex() ?? 0).catch(() =>
                        showToast("Couldn't play this track"),
                      )
                    }
                  />
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Reorder ${item.title}`}
                  onLongPress={drag}
                  className="h-11 w-9 items-center justify-center"
                >
                  <Ionicons name="reorder-three-outline" size={22} color={colors.muted} />
                </Pressable>
              </View>
            </ScaleDecorator>
          )}
          ListEmptyComponent={
            <EmptyState
              icon="musical-notes-outline"
              title="Empty playlist"
              subtitle="Add tracks from the player"
            />
          }
        />
      </GestureHandlerRootView>
    </View>
  );
}
