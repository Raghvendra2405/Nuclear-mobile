import { Ionicons } from '@expo/vector-icons';
import type { Track } from '@nuclearplayer/model';
import { formatArtistNames } from '@nuclearplayer/model';
import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useActiveTrack, useIsPlaying } from 'react-native-track-player';

import { EmptyState } from '../../src/components/EmptyState';
import { SectionHeader } from '../../src/components/SectionHeader';
import { TrackRow } from '../../src/components/TrackRow';
import {
  type DashboardSection,
  getDashboard,
  getRecommendations,
  getTopPlaylists,
  type PlaylistSummary,
} from '../../src/data/backend';
import { greeting } from '../../src/format';
import { usePlayback } from '../../src/playback/usePlayback';
import { useCardSize } from '../../src/responsive';
import { useRecentlyPlayed } from '../../src/stores/recentlyPlayed';
import { colors } from '../../src/theme';

const trackKey = (t: Track) => `${t.source.provider}:${t.source.id}`;
const cardArt = (t: Track) => t.artwork?.items?.[t.artwork.items.length - 1]?.url;

// Module-level (not per-render state) so it survives remounts and is shared
// across every mount of this screen — a plain per-render timestamp would
// reset on each mount and not actually bound anything.
let lastRecommendationFetchAt = 0;
const RECOMMENDATION_THROTTLE_MS = 2 * 60_000;

export default function HomeScreen() {
  const insets = useSafeAreaInsets();
  const cardSize = useCardSize();
  const router = useRouter();
  const { playTrack, togglePlay } = usePlayback();
  const activeTrack = useActiveTrack();
  const { playing } = useIsPlaying();
  const recent = useRecentlyPlayed((s) => s.tracks);
  const [sections, setSections] = useState<DashboardSection[]>([]);
  const [playlists, setPlaylists] = useState<PlaylistSummary[]>([]);
  const [recommended, setRecommended] = useState<Track[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    getDashboard()
      .then((s) => !cancelled && setSections(s))
      .catch(() => {})
      .finally(() => !cancelled && setLoading(false));
    getTopPlaylists()
      .then((p) => !cancelled && setPlaylists(p))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  // "You might like" — blended from several recent plays, not just the
  // latest, so switching songs doesn't wipe out the whole list. Deduped by
  // artist (back-to-back plays from the same artist would otherwise spend
  // multiple requests recommending around it) and interleaved so one seed's
  // results don't dominate the front of the list.
  const RECOMMENDATION_SEED_COUNT = 5;
  const seeds = recent.slice(0, RECOMMENDATION_SEED_COUNT);
  const seedsKey = seeds.map(trackKey).join(',');
  // Expo Router tab screens stay mounted when you switch tabs — without a
  // bound here, every track change while radio/autoplay is running re-fires
  // this blend (up to 5 Last.fm + iTunes-enrichment calls), even while
  // you're not looking at the dashboard, and rapid-fire track changes would
  // queue up a fetch per change. Throttled to at most once per window,
  // always eventually resolving for whichever seed set is current when the
  // window clears rather than silently dropping the latest one.
  useEffect(() => {
    if (seeds.length === 0) {
      setRecommended([]);
      return;
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const run = () => {
      lastRecommendationFetchAt = Date.now();
      const seenArtists = new Set<string>();
      const uniqueSeeds = seeds.filter((t) => {
        const artist = (t.artists[0]?.name ?? '').toLowerCase();
        if (!artist || seenArtists.has(artist)) {return false;}
        seenArtists.add(artist);
        return true;
      });

      Promise.all(
        uniqueSeeds.map((t) => getRecommendations(t.artists[0]?.name ?? '', t.title).catch(() => [])),
      ).then((results) => {
        if (cancelled) {return;}
        const seen = new Set<string>();
        const merged: Track[] = [];
        const maxLen = Math.max(0, ...results.map((r) => r.length));
        for (let i = 0; i < maxLen; i++) {
          for (const result of results) {
            const t = result[i];
            if (!t) {continue;}
            const key = trackKey(t);
            if (seen.has(key)) {continue;}
            seen.add(key);
            merged.push(t);
          }
        }
        setRecommended(merged.slice(0, 30));
      });
    };

    const elapsed = Date.now() - lastRecommendationFetchAt;
    if (elapsed >= RECOMMENDATION_THROTTLE_MS) {
      run();
    } else {
      timer = setTimeout(run, RECOMMENDATION_THROTTLE_MS - elapsed);
    }

    return () => {
      cancelled = true;
      if (timer) {clearTimeout(timer);}
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seedsKey]);

  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerStyle={{ paddingTop: insets.top + 12, paddingBottom: 32 }}
    >
      <View className="px-5">
        <Image
          source={require('../../assets/wordmark.png')}
          style={{ width: 235, height: 28 }}
          contentFit="contain"
        />
        <Text className="mt-1 text-3xl font-bold text-foreground">
          {greeting()}
        </Text>
      </View>

      {activeTrack ? (
        <Pressable
          onPress={() => router.push('/player')}
          className="mx-5 mt-6 overflow-hidden rounded-3xl bg-surface active:opacity-90"
        >
          <View className="h-44 w-full items-center justify-center bg-surfaceElevated">
            {activeTrack.artwork ? (
              <Image
                source={{ uri: activeTrack.artwork }}
                style={{ width: '100%', height: '100%' }}
                contentFit="cover"
                cachePolicy="memory-disk"
                recyclingKey={activeTrack.artwork}
              />
            ) : (
              <Ionicons name="musical-notes" size={56} color={colors.primary} />
            )}
          </View>
          <View className="flex-row items-center justify-between p-5">
            <View className="flex-1 pr-4">
              <Text className="text-xs uppercase tracking-wide text-muted">
                Now playing
              </Text>
              <Text
                className="mt-1 text-lg font-bold text-foreground"
                numberOfLines={1}
              >
                {activeTrack.title ?? 'Unknown title'}
              </Text>
              <Text className="text-sm text-muted" numberOfLines={1}>
                {activeTrack.artist ?? 'Unknown artist'}
              </Text>
            </View>
            <Pressable
              onPress={togglePlay}
              hitSlop={10}
              className="h-14 w-14 items-center justify-center rounded-full bg-primary active:opacity-80"
            >
              <Ionicons
                name={playing ? 'pause' : 'play'}
                size={26}
                color={colors.foreground}
              />
            </Pressable>
          </View>
        </Pressable>
      ) : (
        <Pressable
          onPress={() => router.push('/search')}
          className="mx-5 mt-6 overflow-hidden rounded-3xl bg-surface active:opacity-90"
        >
          <View className="items-center px-8 py-12">
            <Ionicons name="musical-notes-outline" size={48} color={colors.border} />
            <Text className="mt-4 text-center text-base font-medium text-foreground">
              Nothing playing
            </Text>
            <Text className="mt-1 text-center text-sm text-muted">
              Search for music to start listening
            </Text>
          </View>
        </Pressable>
      )}

      {loading && sections.length === 0 && (
        <View className="mt-10 items-center">
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      )}

      {sections.map((section) => (
        <View key={section.id} className="mt-8">
          <View className="px-5">
            <SectionHeader title={section.title} />
          </View>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ paddingHorizontal: 20, gap: 14 }}
          >
            {section.tracks.map((track) => (
              <Pressable
                key={trackKey(track)}
                onPress={() => playTrack(track, section.tracks)}
                className="active:opacity-80"
                style={{ width: cardSize }}
              >
                <View
                  className="overflow-hidden rounded-2xl bg-surfaceElevated"
                  style={{ width: cardSize, height: cardSize }}
                >
                  {cardArt(track) ? (
                    <Image
                      source={{ uri: cardArt(track) }}
                      style={{ width: '100%', height: '100%' }}
                      cachePolicy="memory-disk"
                      recyclingKey={cardArt(track)}
                    />
                  ) : (
                    <View className="h-full w-full items-center justify-center">
                      <Ionicons name="musical-note" size={28} color={colors.muted} />
                    </View>
                  )}
                </View>
                <Text className="mt-2 text-sm font-medium text-foreground" numberOfLines={1}>
                  {track.title}
                </Text>
                <Text className="text-xs text-muted" numberOfLines={1}>
                  {formatArtistNames(track.artists)}
                </Text>
              </Pressable>
            ))}
          </ScrollView>
        </View>
      ))}

      {recommended.length > 0 && (
        <View className="mt-8">
          <View className="px-5">
            <SectionHeader title="You might like" />
          </View>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ paddingHorizontal: 20, gap: 14 }}
          >
            {recommended.map((track) => (
              <Pressable
                key={trackKey(track)}
                onPress={() => playTrack(track, recommended)}
                className="active:opacity-80"
                style={{ width: cardSize }}
              >
                <View
                  className="overflow-hidden rounded-2xl bg-surfaceElevated"
                  style={{ width: cardSize, height: cardSize }}
                >
                  {cardArt(track) ? (
                    <Image
                      source={{ uri: cardArt(track) }}
                      style={{ width: '100%', height: '100%' }}
                      cachePolicy="memory-disk"
                      recyclingKey={cardArt(track)}
                    />
                  ) : (
                    <View className="h-full w-full items-center justify-center">
                      <Ionicons name="musical-note" size={28} color={colors.muted} />
                    </View>
                  )}
                </View>
                <Text className="mt-2 text-sm font-medium text-foreground" numberOfLines={1}>
                  {track.title}
                </Text>
                <Text className="text-xs text-muted" numberOfLines={1}>
                  {formatArtistNames(track.artists)}
                </Text>
              </Pressable>
            ))}
          </ScrollView>
        </View>
      )}

      {playlists.length > 0 && (
        <View className="mt-8">
          <View className="px-5">
            <SectionHeader title="Top playlists" />
          </View>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ paddingHorizontal: 20, gap: 14 }}
          >
            {playlists.map((pl) => (
              <Pressable
                key={pl.id}
                onPress={() => router.push({ pathname: '/toplist/[id]', params: { id: pl.id } })}
                className="active:opacity-80"
                style={{ width: cardSize }}
              >
                <View
                  className="overflow-hidden rounded-2xl bg-surfaceElevated"
                  style={{ width: cardSize, height: cardSize }}
                >
                  {pl.artwork?.items?.[pl.artwork.items.length - 1]?.url ? (
                    <Image
                      source={{ uri: pl.artwork.items[pl.artwork.items.length - 1].url }}
                      style={{ width: '100%', height: '100%' }}
                      cachePolicy="memory-disk"
                      recyclingKey={pl.artwork.items[pl.artwork.items.length - 1].url}
                    />
                  ) : (
                    <View className="h-full w-full items-center justify-center">
                      <Ionicons name="list" size={28} color={colors.muted} />
                    </View>
                  )}
                </View>
                <Text className="mt-2 text-sm font-medium text-foreground" numberOfLines={2}>
                  {pl.name}
                </Text>
              </Pressable>
            ))}
          </ScrollView>
        </View>
      )}

      <View className="mt-8 px-5">
        <SectionHeader title="Recently played" />
        {recent.length > 0 ? (
          recent.map((track, index) => (
            <TrackRow
              key={`${track.source.provider}:${track.source.id}`}
              track={track}
              index={index}
              onPress={() => playTrack(track, recent)}
            />
          ))
        ) : (
          <EmptyState
            icon="time-outline"
            title="No history yet"
            subtitle="Tracks you play will show up here"
          />
        )}
      </View>
    </ScrollView>
  );
}
