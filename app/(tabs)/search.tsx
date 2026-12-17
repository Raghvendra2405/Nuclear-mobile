import { Ionicons } from '@expo/vector-icons';
import type { AlbumRef, ArtistRef, SearchResults, Track } from '@nuclearplayer/model';
import { Image } from 'expo-image';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, FlatList, Pressable, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { TrackRow } from '../../src/components/TrackRow';
import { playbackErrorMessage, searchBackend, type SearchType } from '../../src/data/backend';
import { trackId } from '../../src/playback/mapTrack';
import { usePlayback } from '../../src/playback/usePlayback';
import { useSearchHistory } from '../../src/stores/searchHistory';
import { showToast } from '../../src/stores/toast';
import { colors } from '../../src/theme';

type Category = SearchType | 'lyrics';
type SearchResponse = { term: string; category: Category; results: SearchResults | null };
type SearchRow = { type: 'tracks'; item: Track } |
  { type: 'artists'; item: ArtistRef } | { type: 'albums'; item: AlbumRef };

const categories: Category[] = ['tracks', 'artists', 'albums', 'lyrics'];
const RESULT_LIMIT = 100;
const DEBOUNCE_MS = 550;

export default function SearchScreen() {
  const { q, category } = useLocalSearchParams<{ q?: string; category?: Category }>();
  return <SearchContent key={`${category}:${q}`} initialQuery={q ?? ''} initialCategory={category} />;
}

function SearchContent({ initialQuery, initialCategory }: { initialQuery: string; initialCategory?: Category }) {
  const insets = useSafeAreaInsets();
  const { t } = useTranslation('search');
  const { playTrack } = usePlayback();
  const router = useRouter();
  const recentQueries = useSearchHistory((s) => s.queries);
  const addToHistory = useSearchHistory((s) => s.add);
  const removeFromHistory = useSearchHistory((s) => s.remove);
  const clearHistory = useSearchHistory((s) => s.clear);
  const [query, setQuery] = useState(initialQuery);
  const [category, setCategory] = useState<Category>(
    initialCategory && categories.includes(initialCategory) ? initialCategory : 'tracks',
  );
  const [response, setResponse] = useState<SearchResponse | null>(null);
  const [retry, setRetry] = useState(0);
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const playAttempt = useRef(0);
  const updateQuery = (value: string) => {
    setQuery(value);
    setRetry(0);
  };

  const term = query.trim().replace(/\s+/gu, ' ');
  const current = response?.term === term && response.category === category ? response : null;
  const results = current?.results;
  const idle = term.length < 2;
  const rows = useMemo<SearchRow[]>(() => {
    if (!results) return [];
    if (category === 'artists') return (results.artists ?? []).map((item) => ({ type: 'artists', item }));
    if (category === 'albums') return (results.albums ?? []).map((item) => ({ type: 'albums', item }));
    return (results.tracks ?? []).map((item) => ({ type: 'tracks', item }));
  }, [category, results]);

  useFocusEffect(useCallback(() => {
    if (term.length < 2) return;
    const request = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const options = category === 'lyrics' ? { lyrics: true } : { types: [category] };
        const results = await searchBackend(term, { ...options, limit: RESULT_LIMIT, signal: request.signal });
        if (request.signal.aborted) return;
        setResponse({ term, category, results });
        if (results.tracks?.length || results.albums?.length || results.artists?.length) addToHistory(term);
      } catch {
        if (!request.signal.aborted) setResponse({ term, category, results: null });
      }
    }, retry ? 0 : DEBOUNCE_MS);
    return () => {
      request.abort();
      clearTimeout(timer);
    };
  }, [term, category, retry, addToHistory]));

  const onPlay = async (track: Track) => {
    const attempt = ++playAttempt.current;
    setResolvingId(trackId(track));
    try {
      await playTrack(track);
    } catch (err) {
      if (playAttempt.current === attempt) showToast(playbackErrorMessage(err, "Couldn't play this track"));
    } finally {
      if (playAttempt.current === attempt) setResolvingId(null);
    }
  };

  return (
    <View className="flex-1 bg-background px-5" style={{ paddingTop: insets.top + 12 }}>
      <Text className="text-3xl font-bold text-foreground">{t('title')}</Text>
      <View className="mt-5 flex-row items-center gap-3 rounded-2xl bg-surface px-4 py-3">
        <Ionicons name="search" size={20} color={colors.muted} />
        <TextInput
          value={query}
          onChangeText={updateQuery}
          onSubmitEditing={() => {
            if (term.length >= 2 && !results) setRetry((attempt) => attempt + 1);
          }}
          placeholder={t(category === 'lyrics' ? 'lyricsPlaceholder' : 'placeholder')}
          placeholderTextColor={colors.muted}
          autoCorrect={false}
          returnKeyType="search"
          className="flex-1 text-base"
          style={{ color: colors.foreground }}
        />
        {query.length > 0 && (
          <Pressable accessibilityRole="button" accessibilityLabel={t('clearQuery')} onPress={() => updateQuery('')} hitSlop={8}>
            <Ionicons name="close-circle" size={20} color={colors.muted} />
          </Pressable>
        )}
      </View>
      <View className="mt-3 flex-row flex-wrap gap-2">
        {categories.map((type) => {
          const selected = type === category;
          return (
            <Pressable
              key={type}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              onPress={() => {
                setCategory(type);
                setRetry(0);
              }}
              className={`rounded-full px-3 py-2 ${selected ? 'bg-primary' : 'bg-surface'}`}
            >
              <Text className="text-sm font-semibold" style={{ color: selected ? colors.background : colors.foreground }}>
                {t(`category.${type}`)}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {idle && (
        <FlatList
          className="mt-4"
          data={recentQueries}
          keyExtractor={(item) => item}
          keyboardShouldPersistTaps="handled"
          ListHeaderComponent={
            <View className="flex-row items-center justify-between px-1">
              <Text className="text-xs font-semibold uppercase tracking-widest text-muted">{t('recentSearches')}</Text>
              {recentQueries.length > 0 && (
                <Pressable accessibilityRole="button" onPress={clearHistory} hitSlop={8}>
                  <Text className="text-xs font-semibold text-primary">{t('clearRecentSearches')}</Text>
                </Pressable>
              )}
            </View>
          }
          renderItem={({ item }) => (
            <View className="flex-row items-center">
              <Pressable onPress={() => updateQuery(item)} className="flex-1 flex-row items-center gap-3 rounded-2xl px-1 py-3 active:bg-surfaceElevated">
                <Ionicons name="time-outline" size={18} color={colors.muted} />
                <Text className="flex-1 text-base text-foreground" numberOfLines={1}>{item}</Text>
              </Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel={t('removeRecentQuery', { query: item })} hitSlop={10} onPress={() => removeFromHistory(item)}>
                <Ionicons name="close" size={18} color={colors.muted} />
              </Pressable>
            </View>
          )}
        />
      )}

      {!idle && !current && (
        <View className="mt-16 items-center">
          <ActivityIndicator size="large" color={colors.primary} />
          <Text className="mt-3 text-base text-muted">{t('searching')}</Text>
        </View>
      )}

      {!idle && current && results === null && (
        <View className="mt-16 items-center gap-3">
          <Ionicons name="cloud-offline-outline" size={48} color={colors.border} />
          <Text className="text-base text-muted">{t('failedToLoad')}</Text>
          <Pressable accessibilityRole="button" className="rounded-2xl bg-surface px-6 py-3" onPress={() => {
            setResponse(null);
            setRetry((attempt) => attempt + 1);
          }}>
            <Text className="font-semibold text-primary">{t('retry')}</Text>
          </Pressable>
        </View>
      )}

      {!idle && results && (
        <FlatList
          key={`${category}:${term}`}
          className="mt-4 -mx-2"
          data={rows}
          keyExtractor={({ item }) => `${item.source.provider}:${item.source.id}`}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingBottom: 32 }}
          ListEmptyComponent={<Text className="mt-12 text-center text-base text-muted">{t('noResults')}</Text>}
          renderItem={({ item: row, index }) => {
            const { item } = row;
            if (row.type === 'tracks') {
              return <TrackRow track={row.item} index={index} loading={resolvingId === trackId(row.item)} onPress={() => onPlay(row.item)} />;
            }
            const isArtist = row.type === 'artists';
            const art = item.artwork?.items[0]?.url;
            return (
              <Pressable
                accessibilityRole="button"
                onPress={() => router.push(isArtist
                  ? { pathname: '/artist/[id]', params: { id: item.source.id } }
                  : { pathname: '/album/[id]', params: { id: item.source.id } })}
                className="flex-row items-center gap-4 rounded-2xl px-3 py-2.5 active:bg-surfaceElevated"
              >
                <View className={`h-12 w-12 items-center justify-center overflow-hidden bg-surfaceElevated ${isArtist ? 'rounded-full' : 'rounded-xl'}`}>
                  {art ? (
                    <Image source={{ uri: art }} recyclingKey={art} cachePolicy="memory-disk" style={{ width: 48, height: 48 }} />
                  ) : (
                    <Ionicons name={isArtist ? 'person' : 'disc'} size={20} color={colors.muted} />
                  )}
                </View>
                <View className="flex-1">
                  <Text className="text-base font-medium text-foreground" numberOfLines={1}>
                    {row.type === 'artists' ? row.item.name : row.item.title}
                  </Text>
                  {row.type === 'albums' && row.item.artists?.length ? (
                    <Text className="text-sm text-muted" numberOfLines={1}>{row.item.artists[0].name}</Text>
                  ) : null}
                </View>
                <Ionicons name="chevron-forward" size={18} color={colors.muted} />
              </Pressable>
            );
          }}
        />
      )}
    </View>
  );
}
