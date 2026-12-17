import type { AlbumRef, ArtworkSet } from '@nuclearplayer/model';
import { Image } from 'expo-image';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { CollectionPlaybackActions } from '../../src/components/CollectionPlaybackActions';
import { EmptyState } from '../../src/components/EmptyState';
import { ScreenHeader } from '../../src/components/ScreenHeader';
import { SectionHeader } from '../../src/components/SectionHeader';
import { TrackRow } from '../../src/components/TrackRow';
import { type ArtistDetails, getArtist, playbackErrorMessage } from '../../src/data/backend';
import { usePlayback } from '../../src/playback/usePlayback';
import { useCardSize, useHeroArtSize } from '../../src/responsive';
import { showToast } from '../../src/stores/toast';
import { colors } from '../../src/theme';

const bestArt = (set?: ArtworkSet): string | undefined =>
  set?.items?.[set.items.length - 1]?.url;

export default function ArtistScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const cardSize = useCardSize();
  const heroSize = useHeroArtSize();
  const { playTrack } = usePlayback();
  const [response, setResponse] = useState<{ id: string; data: ArtistDetails | null }>();
  const current = response?.id === id ? response : undefined;
  const artist = current?.data;
  const status = !current ? 'loading' : artist ? 'done' : 'error';

  useEffect(() => {
    let cancelled = false;
    getArtist(id)
      .then((data) => {
        if (!cancelled) setResponse({ id, data });
      })
      .catch(() => {
        if (!cancelled) setResponse({ id, data: null });
      });
    return () => {
      cancelled = true;
    };
  }, [id]);

  return (
    <View className="flex-1 bg-background">
      <ScreenHeader title={artist?.name ?? 'Artist'} />

      {status === 'loading' && (
        <View className="mt-16 items-center">
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      )}
      {status === 'error' && (
        <EmptyState icon="cloud-offline-outline" title="Couldn’t load artist" />
      )}

      {status === 'done' && artist && (
        <ScrollView
          contentContainerStyle={{ paddingBottom: 32 + insets.bottom }}
          showsVerticalScrollIndicator={false}
        >
          <View className="items-center px-5 pb-2">
            <View
              className="overflow-hidden rounded-full bg-surfaceElevated"
              style={{ width: heroSize, height: heroSize }}
            >
              {bestArt(artist.artwork) ? (
                <Image
                  source={{ uri: bestArt(artist.artwork) }}
                  style={{ width: '100%', height: '100%' }}
                  cachePolicy="memory-disk"
                  recyclingKey={bestArt(artist.artwork)}
                />
              ) : null}
            </View>
            <Text className="mt-4 text-2xl font-bold text-foreground" numberOfLines={1}>
              {artist.name}
            </Text>
            {!!artist.genres?.length && (
              <Text className="mt-1 text-sm text-muted">{artist.genres.join(' · ')}</Text>
            )}
          </View>

          {artist.topTracks.length > 0 && (
            <View className="mt-4 px-5">
              <SectionHeader title="Top tracks" />
              <View className="mb-2">
                <CollectionPlaybackActions tracks={artist.topTracks} />
              </View>
              {artist.topTracks.map((track, i) => (
                <TrackRow
                  key={`${track.source.provider}:${track.source.id}`}
                  track={track}
                  index={i}
                  onPress={() => playTrack(track, artist.topTracks).catch((err) => showToast(playbackErrorMessage(err, "Couldn't play this track")))}
                />
              ))}
            </View>
          )}

          {artist.albums.length > 0 && (
            <View className="mt-6">
              <View className="px-5">
                <SectionHeader title="Albums" />
              </View>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ paddingHorizontal: 20, gap: 14 }}
              >
                {artist.albums.map((album: AlbumRef) => (
                  <Pressable
                    key={`${album.source.provider}:${album.source.id}`}
                    onPress={() =>
                      router.push({ pathname: '/album/[id]', params: { id: album.source.id } })
                    }
                    className="active:opacity-80"
                    style={{ width: cardSize }}
                  >
                    <View
                      className="overflow-hidden rounded-2xl bg-surfaceElevated"
                      style={{ width: cardSize, height: cardSize }}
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
                    <Text className="mt-2 text-sm font-medium text-foreground" numberOfLines={2}>
                      {album.title}
                    </Text>
                  </Pressable>
                ))}
              </ScrollView>
            </View>
          )}
        </ScrollView>
      )}
    </View>
  );
}
