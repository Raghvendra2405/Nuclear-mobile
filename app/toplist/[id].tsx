import { Ionicons } from '@expo/vector-icons';
import type { ArtworkSet } from '@nuclearplayer/model';
import { useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Image } from 'expo-image';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { EmptyState } from '../../src/components/EmptyState';
import { ScreenHeader } from '../../src/components/ScreenHeader';
import { TrackRow } from '../../src/components/TrackRow';
import { getPlaylistDetail, type PlaylistDetail } from '../../src/data/backend';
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
  const [playlist, setPlaylist] = useState<PlaylistDetail | null>(null);
  const [status, setStatus] = useState<'loading' | 'error' | 'done'>('loading');

  useEffect(() => {
    let cancelled = false;
    setStatus('loading');
    getPlaylistDetail(id)
      .then((p) => {
        if (!cancelled) {
          setPlaylist(p);
          setStatus('done');
        }
      })
      .catch(() => {
        if (!cancelled) setStatus('error');
      });
    return () => {
      cancelled = true;
    };
  }, [id]);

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
        <ScrollView
          contentContainerStyle={{ paddingBottom: 32 + insets.bottom }}
          showsVerticalScrollIndicator={false}
        >
          <View className="items-center px-5 pb-2">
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
              <Pressable
                onPress={() => playList(tracks, 0).catch(() => showToast("Couldn't play this playlist"))}
                className="mt-4 flex-row items-center justify-center gap-2 self-stretch rounded-2xl bg-primary py-3 active:opacity-80"
              >
                <Ionicons name="play" size={20} color={colors.background} />
                <Text className="text-base font-semibold" style={{ color: colors.background }}>
                  Play
                </Text>
              </Pressable>
            )}
          </View>

          <View className="mt-4 px-5">
            {tracks.map((track, i) => (
              <TrackRow
                key={`${track.source.provider}:${track.source.id}`}
                track={track}
                index={i}
                onPress={() => playList(tracks, i).catch(() => showToast("Couldn't play this track"))}
              />
            ))}
          </View>
        </ScrollView>
      )}
    </View>
  );
}
