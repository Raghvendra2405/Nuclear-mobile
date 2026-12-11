import { Ionicons } from '@expo/vector-icons';
import type { ArtworkSet } from '@nuclearplayer/model';
import { formatArtistNames } from '@nuclearplayer/model';
import { useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Image } from 'expo-image';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { EmptyState } from '../../src/components/EmptyState';
import { ScreenHeader } from '../../src/components/ScreenHeader';
import { TrackRow } from '../../src/components/TrackRow';
import { type AlbumDetails, getAlbum } from '../../src/data/backend';
import { usePlayback } from '../../src/playback/usePlayback';
import { useHeroArtSize } from '../../src/responsive';
import { showToast } from '../../src/stores/toast';
import { colors } from '../../src/theme';

const bestArt = (set?: ArtworkSet): string | undefined =>
  set?.items?.[set.items.length - 1]?.url;

export default function AlbumScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const insets = useSafeAreaInsets();
  const heroSize = useHeroArtSize();
  const { playTrack, playList } = usePlayback();
  const [album, setAlbum] = useState<AlbumDetails | null>(null);
  const [status, setStatus] = useState<'loading' | 'error' | 'done'>('loading');

  useEffect(() => {
    let cancelled = false;
    setStatus('loading');
    getAlbum(id)
      .then((a) => {
        if (!cancelled) {
          setAlbum(a);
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

  const tracks = album?.tracks ?? [];
  const year = album?.releaseDate?.dateIso?.slice(0, 4);

  return (
    <View className="flex-1 bg-background">
      <ScreenHeader title={album?.title ?? 'Album'} />

      {status === 'loading' && (
        <View className="mt-16 items-center">
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      )}
      {status === 'error' && (
        <EmptyState icon="cloud-offline-outline" title="Couldn’t load album" />
      )}

      {status === 'done' && album && (
        <ScrollView
          contentContainerStyle={{ paddingBottom: 32 + insets.bottom }}
          showsVerticalScrollIndicator={false}
        >
          <View className="items-center px-5 pb-2">
            <View
              className="overflow-hidden rounded-2xl bg-surfaceElevated"
              style={{ width: heroSize, height: heroSize }}
            >
              {bestArt(album.artwork) ? (
                <Image
                  source={{ uri: bestArt(album.artwork) }}
                  style={{ width: '100%', height: '100%' }}
                  cachePolicy="memory-disk"
                  recyclingKey={bestArt(album.artwork)}
                />
              ) : null}
            </View>
            <Text className="mt-4 text-center text-xl font-bold text-foreground" numberOfLines={2}>
              {album.title}
            </Text>
            <Text className="mt-1 text-sm text-muted" numberOfLines={1}>
              {formatArtistNames(album.artists)}
              {year ? ` · ${year}` : ''}
            </Text>
            {tracks.length > 0 && (
              <Pressable
                onPress={() => playList(tracks).catch(() => showToast("Couldn't play this album"))}
                className="mt-4 flex-row items-center gap-2 rounded-full bg-primary px-6 py-3 active:opacity-80"
              >
                <Ionicons name="play" size={18} color={colors.foreground} />
                <Text className="text-base font-bold text-foreground">Play</Text>
              </Pressable>
            )}
          </View>

          <View className="mt-4 px-5">
            {tracks.map((track, i) => (
              <TrackRow
                key={`${track.source.provider}:${track.source.id}`}
                track={track}
                index={i}
                onPress={() => playTrack(track, tracks)}
              />
            ))}
          </View>
        </ScrollView>
      )}
    </View>
  );
}
