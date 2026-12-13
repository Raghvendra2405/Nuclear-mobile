import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, ScrollView, Text, View } from 'react-native';
import { useProgress } from 'react-native-track-player';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { EmptyState } from '../src/components/EmptyState';
import { ScreenHeader } from '../src/components/ScreenHeader';
import { getLyrics, type LyricLine, type Lyrics } from '../src/data/backend';
import { useNowPlaying } from '../src/stores/nowPlaying';
import { colors } from '../src/theme';

export default function LyricsScreen() {
  const insets = useSafeAreaInsets();
  const track = useNowPlaying((s) => s.track);
  const [result, setResult] = useState<{ track: typeof track; lyrics?: Lyrics | null }>();
  const current = result?.track === track ? result : undefined;
  const lyrics = current?.lyrics;
  const status = !track ? 'empty' : !current ? 'loading' : lyrics === undefined ? 'error' : lyrics ? 'done' : 'empty';

  useEffect(() => {
    if (!track) return;
    let cancelled = false;
    getLyrics(track)
      .then((lyrics) => {
        if (!cancelled) setResult({ track, lyrics });
      })
      .catch(() => {
        if (!cancelled) setResult({ track });
      });
    return () => {
      cancelled = true;
    };
  }, [track]);

  const synced = lyrics?.synced;

  return (
    <View className="flex-1 bg-background">
      <ScreenHeader title="Lyrics" />

      {status === 'loading' && (
        <View className="mt-16 items-center">
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      )}
      {status === 'error' && (
        <EmptyState icon="cloud-offline-outline" title="Couldn’t load lyrics" />
      )}
      {status === 'empty' && (
        <EmptyState
          icon="musical-note-outline"
          title="No lyrics found"
          subtitle={track ? `${track.title}` : 'Nothing playing'}
        />
      )}

      {status === 'done' && synced && (
        <SyncedLyrics lines={synced} bottomInset={insets.bottom} />
      )}

      {status === 'done' && !synced && lyrics?.plain && (
        <ScrollView contentContainerStyle={{ paddingHorizontal: 24, paddingVertical: 24 }}>
          <Text className="text-lg leading-8 text-foreground">{lyrics.plain}</Text>
        </ScrollView>
      )}
    </View>
  );
}

function SyncedLyrics({ lines, bottomInset }: { lines: LyricLine[]; bottomInset: number }) {
  const { position } = useProgress(400);
  const list = useRef<FlatList<LyricLine>>(null);
  const posMs = position * 1000;
  let low = 0;
  let high = lines.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (lines[middle].timeMs <= posMs) low = middle + 1;
    else high = middle;
  }
  const activeIndex = low - 1;
  useEffect(() => {
    if (activeIndex >= 0) list.current?.scrollToIndex({ index: activeIndex, viewPosition: 0.5, animated: true });
  }, [activeIndex, lines]);

  return (
    <FlatList
      ref={list}
      data={lines}
      keyExtractor={(_, index) => String(index)}
      contentContainerStyle={{ paddingHorizontal: 24, paddingTop: 24, paddingBottom: 24 + bottomInset }}
      showsVerticalScrollIndicator={false}
      onScrollToIndexFailed={({ averageItemLength, index }) => {
        list.current?.scrollToOffset({ offset: averageItemLength * index, animated: true });
      }}
      renderItem={({ item, index }) => (
        <Text className={`py-2 text-xl ${index === activeIndex ? 'font-bold text-foreground' : 'font-medium text-muted'}`}>
          {item.text || '♪'}
        </Text>
      )}
    />
  );
}
