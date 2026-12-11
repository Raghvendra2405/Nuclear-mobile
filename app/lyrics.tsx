import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, ScrollView, Text, View } from 'react-native';
import { useProgress } from 'react-native-track-player';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { EmptyState } from '../src/components/EmptyState';
import { ScreenHeader } from '../src/components/ScreenHeader';
import { getLyrics, type Lyrics } from '../src/data/backend';
import { useNowPlaying } from '../src/stores/nowPlaying';
import { colors } from '../src/theme';

export default function LyricsScreen() {
  const insets = useSafeAreaInsets();
  const track = useNowPlaying((s) => s.track);
  const { position } = useProgress(400);
  const [lyrics, setLyrics] = useState<Lyrics | null>(null);
  const [status, setStatus] = useState<'loading' | 'error' | 'empty' | 'done'>('loading');
  const listRef = useRef<FlatList>(null);

  useEffect(() => {
    if (!track) {
      setStatus('empty');
      return;
    }
    let cancelled = false;
    setStatus('loading');
    getLyrics(track)
      .then((l) => {
        if (cancelled) return;
        if (!l) {
          setStatus('empty');
        } else {
          setLyrics(l);
          setStatus('done');
        }
      })
      .catch(() => {
        if (!cancelled) setStatus('error');
      });
    return () => {
      cancelled = true;
    };
  }, [track]);

  const synced = lyrics?.synced;
  const posMs = position * 1000;

  // Active synced line = last line whose timestamp has passed.
  let activeIndex = -1;
  if (synced) {
    for (let i = 0; i < synced.length; i++) {
      if (synced[i].timeMs <= posMs) activeIndex = i;
      else break;
    }
  }

  useEffect(() => {
    if (activeIndex >= 0 && synced) {
      listRef.current?.scrollToIndex({
        index: activeIndex,
        viewPosition: 0.5,
        animated: true,
      });
    }
  }, [activeIndex, synced]);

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
        <FlatList
          ref={listRef}
          data={synced}
          keyExtractor={(_, i) => String(i)}
          contentContainerStyle={{ paddingHorizontal: 24, paddingTop: 24, paddingBottom: 24 + insets.bottom }}
          showsVerticalScrollIndicator={false}
          onScrollToIndexFailed={() => {}}
          renderItem={({ item, index }) => (
            <Text
              className={`py-2 text-xl ${
                index === activeIndex
                  ? 'font-bold text-foreground'
                  : 'font-medium text-muted'
              }`}
            >
              {item.text || '♪'}
            </Text>
          )}
        />
      )}

      {status === 'done' && !synced && lyrics?.plain && (
        <ScrollView contentContainerStyle={{ paddingHorizontal: 24, paddingVertical: 24 }}>
          <Text className="text-lg leading-8 text-foreground">{lyrics.plain}</Text>
        </ScrollView>
      )}
    </View>
  );
}
