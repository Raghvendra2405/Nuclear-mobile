import type { ArtworkSet } from '@nuclearplayer/model';
import { useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Image } from 'expo-image';
import { ActivityIndicator, FlatList, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { CollectionPlaybackActions } from '../../src/components/CollectionPlaybackActions';
import { EmptyState } from '../../src/components/EmptyState';
import { PlaylistDownloadButton } from '../../src/components/PlaylistDownloadButton';
import { ScreenHeader } from '../../src/components/ScreenHeader';
import { TrackRow } from '../../src/components/TrackRow';
import { getPlaylistDetail, playbackErrorMessage, type PlaylistDetail } from '../../src/data/backend';
import { usePlayback } from '../../src/playback/usePlayback';
import { useHeroArtSize } from '../../src/responsive';
import { showToast } from '../../src/stores/toast';
import { colors } from '../../src/theme';

const bestArt = (set?: ArtworkSet): string | undefined =>
  set?.items?.[set.items.length - 1]?.url;

export default function TopPlaylistScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const insets = useSafeAreaInsets();
  const heroSize = useHeroArtSize();
  const { playList } = usePlayback();
  const [response, setResponse] = useState<{ id: string; playlist: PlaylistDetail | null }>();

  useEffect(() => {
    let cancelled = false;
    getPlaylistDetail(id)
      .then((p) => {
        if (!cancelled) setResponse({ id, playlist: p });
      })
      .catch(() => {
        if (!cancelled) setResponse({ id, playlist: null });
      });
    return () => {
      cancelled = true;
    };
  }, [id]);

  const current = response?.id === id ? response : undefined;
  const playlist = current?.playlist;
  const status = !current ? 'loading' : playlist ? 'done' : 'error';
  const tracks = playlist?.tracks ?? [];

  return (
    <View className="flex-1 bg-background">
      <ScreenHeader title={playlist?.name ?? 'Playlist'} />

      {status === 'loading' && (
        <View className="mt-16 items-center">
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      )}
      {status === 'error' && (
        <EmptyState icon="cloud-offline-outline" title="Couldn’t load playlist" />
      )}

      {status === 'done' && playlist && (
        <FlatList
          data={tracks}
          keyExtractor={(track, index) => `${track.source.provider}:${track.source.id}:${index}`}
          contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 32 + insets.bottom }}
          showsVerticalScrollIndicator={false}
          ListHeaderComponent={
          <View className="items-center pb-4">
            <View
              className="overflow-hidden rounded-2xl bg-surfaceElevated"
              style={{ width: heroSize, height: heroSize }}
            >
              {bestArt(playlist.artwork) ? (
                <Image
                  source={{ uri: bestArt(playlist.artwork) }}
                  style={{ width: '100%', height: '100%' }}
                  cachePolicy="memory-disk"
                  recyclingKey={bestArt(playlist.artwork)}
                />
              ) : null}
            </View>
            <Text className="mt-4 text-center text-xl font-bold text-foreground" numberOfLines={2}>
              {playlist.name}
            </Text>
            <Text className="mt-1 text-sm text-muted">{tracks.length} tracks</Text>
            {tracks.length > 0 && (
              <View className="mt-4 gap-2 self-stretch">
                <CollectionPlaybackActions
                  tracks={tracks}
                  errorMessage="Couldn't play this playlist"
                  onShuffle={(order) => setResponse((state) => state?.id === id && state.playlist
                    ? { ...state, playlist: { ...state.playlist, tracks: order } }
                    : state)}
                />
                <PlaylistDownloadButton tracks={tracks} />
              </View>
            )}
          </View>
          }
          renderItem={({ item, index }) => (
            <TrackRow
              track={item}
              index={index}
              onPress={() => playList(tracks, index).catch((err) => showToast(playbackErrorMessage(err, "Couldn't play this track")))}
            />
          )}
        />
      )}
    </View>
  );
}
