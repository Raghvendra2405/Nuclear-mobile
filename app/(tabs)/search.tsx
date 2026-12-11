import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import type { AlbumRef, ArtistRef, SearchResults, Track } from '@nuclearplayer/model';
import { Image } from 'expo-image';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { TrackRow } from '../../src/components/TrackRow';
import { searchBackend } from '../../src/data/backend';
import { trackId } from '../../src/playback/mapTrack';
import { usePlayback } from '../../src/playback/usePlayback';
import { useSearchHistory } from '../../src/stores/searchHistory';
import { showToast } from '../../src/stores/toast';
import { colors } from '../../src/theme';

type Status = 'idle' | 'loading' | 'error' | 'done';

// Fetch up to this many results per query; reveal them a page at a time.
const RESULT_LIMIT = 100;
const PAGE_SIZE = 20;

const artworkUrl = (item: { artwork?: { items: { url: string }[] } }) =>
  item.artwork?.items[0]?.url;

// Render the query text with the standalone keyword "by" highlighted, so the
// "song by artist" syntax reads clearly as the user types it.
const highlightBy = (text: string) =>
  text.split(/(\bby\b)/gi).map((part, i) =>
    /^by$/i.test(part) ? (
      <Text key={i} style={{ color: colors.primary, fontWeight: '600' }}>
        {part}
      </Text>
    ) : (
      <Text key={i}>{part}</Text>
    ),
  );

export default function SearchScreen() {
  const insets = useSafeAreaInsets();
  const { t } = useTranslation('search');
  const { playTrack, prefetch } = usePlayback();
  const router = useRouter();
  const params = useLocalSearchParams<{ q?: string }>();
  const recentQueries = useSearchHistory((s) => s.queries);
  const addToHistory = useSearchHistory((s) => s.add);
  const removeFromHistory = useSearchHistory((s) => s.remove);
  const clearHistory = useSearchHistory((s) => s.clear);

  const [query, setQuery] = useState(params.q ?? '');

  // Pre-fill when navigated here with a query (e.g. from Favorite Artists).
  useEffect(() => {
    if (params.q) setQuery(params.q);
  }, [params.q]);
  const [status, setStatus] = useState<Status>('idle');
  const [results, setResults] = useState<SearchResults | null>(null);
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  // How many rows are currently revealed per section (grows via "Load more").
  const [visibleTracks, setVisibleTracks] = useState(PAGE_SIZE);
  const [visibleArtists, setVisibleArtists] = useState(PAGE_SIZE);
  const [visibleAlbums, setVisibleAlbums] = useState(PAGE_SIZE);

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setResults(null);
      setStatus('idle');
      return;
    }

    setStatus('loading');
    // reset pagination for a new query
    setVisibleTracks(PAGE_SIZE);
    setVisibleArtists(PAGE_SIZE);
    setVisibleAlbums(PAGE_SIZE);
    // searchBackend has no way to actually cancel an in-flight request (no
    // provider call is wired to an AbortSignal) — an AbortController here
    // would be a no-op. Guard against a stale response landing late instead:
    // without this, a slow earlier query's results could overwrite a faster
    // later query's, showing results for the wrong search text.
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const r = await searchBackend(q, { limit: RESULT_LIMIT });
        if (cancelled) {return;}
        setResults(r);
        setStatus('done');
        addToHistory(q);
        // Warm the resolve cache for the top few tracks so tapping one plays
        // near-instantly instead of waiting on a cold resolve.
        if (r.tracks?.length) prefetch(r.tracks);
      } catch {
        if (!cancelled) {setStatus('error');}
      }
    }, 500);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query]);

  const onPlay = async (track: Track) => {
    const id = trackId(track);
    setResolvingId(id);
    try {
      await playTrack(track);
    } catch {
      // Resolution/playback failed — leave the row and let the user retry,
      // but say so rather than failing silently with no feedback at all.
      showToast("Couldn't play this track");
    } finally {
      setResolvingId(null);
    }
  };

  const hasResults =
    !!results &&
    ((results.tracks?.length ?? 0) > 0 ||
      (results.artists?.length ?? 0) > 0 ||
      (results.albums?.length ?? 0) > 0);

  return (
    <View
      className="flex-1 bg-background px-5"
      style={{ paddingTop: insets.top + 12 }}
    >
      <Text className="text-3xl font-bold text-foreground">{t('title')}</Text>

      <View className="mt-5 flex-row items-center gap-3 rounded-2xl bg-surface px-4 py-3">
        <Ionicons name="search" size={20} color={colors.muted} />
        <TextInput
          onChangeText={setQuery}
          placeholder={t('placeholder')}
          placeholderTextColor={colors.muted}
          autoCorrect={false}
          returnKeyType="search"
          className="flex-1 text-base"
          style={{ color: colors.foreground }}
        >
          {/* Children (not `value`) render the text so "by" can be highlighted;
              RN forbids passing both `value` and children. */}
          {query.length > 0 ? highlightBy(query) : null}
        </TextInput>
        {query.length > 0 && (
          <Pressable onPress={() => setQuery('')} hitSlop={8}>
            <Ionicons name="close-circle" size={20} color={colors.muted} />
          </Pressable>
        )}
      </View>

      {status === 'idle' && recentQueries.length === 0 && (
        <View className="mt-16 items-center">
          <Ionicons name="search-outline" size={48} color={colors.border} />
          <Text className="mt-3 text-center text-base text-muted">
            {t('recentSearches')}
          </Text>
        </View>
      )}

      {status === 'idle' && recentQueries.length > 0 && (
        <ScrollView
          className="mt-4"
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingBottom: 32 }}
          showsVerticalScrollIndicator={false}
        >
          <View className="mb-1 flex-row items-center justify-between px-1">
            <Text className="text-xs font-semibold uppercase tracking-widest text-muted">
              {t('recentSearches')}
            </Text>
            <Pressable onPress={clearHistory} hitSlop={8}>
              <Text className="text-xs font-semibold text-primary">
                {t('clearRecentSearches')}
              </Text>
            </Pressable>
          </View>
          {recentQueries.map((q) => (
            <Pressable
              key={q}
              onPress={() => setQuery(q)}
              className="flex-row items-center gap-3 rounded-2xl px-1 py-3 active:bg-surfaceElevated"
            >
              <Ionicons name="time-outline" size={18} color={colors.muted} />
              <Text className="flex-1 text-base text-foreground" numberOfLines={1}>
                {q}
              </Text>
              <Pressable hitSlop={10} onPress={() => removeFromHistory(q)}>
                <Ionicons name="close" size={18} color={colors.muted} />
              </Pressable>
            </Pressable>
          ))}
        </ScrollView>
      )}

      {status === 'loading' && (
        <View className="mt-16 items-center">
          <ActivityIndicator size="large" color={colors.primary} />
          <Text className="mt-3 text-base text-muted">{t('searching')}</Text>
        </View>
      )}

      {status === 'error' && (
        <View className="mt-16 items-center">
          <Ionicons name="cloud-offline-outline" size={48} color={colors.border} />
          <Text className="mt-3 text-center text-base text-muted">
            {t('failedToLoad')}
          </Text>
        </View>
      )}

      {status === 'done' && !hasResults && (
        <View className="mt-16 items-center">
          <Text className="text-base text-muted">{t('noResults')}</Text>
        </View>
      )}

      {status === 'done' && hasResults && (
        <ScrollView
          className="mt-4 -mx-2"
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingBottom: 32 }}
          showsVerticalScrollIndicator={false}
        >
          {!!results?.tracks?.length && (
            <View className="mb-6">
              <Text className="mb-1 px-3 text-xs font-semibold uppercase tracking-widest text-muted">
                {t('results.tracks')}
              </Text>
              {results.tracks.slice(0, visibleTracks).map((track, i) => (
                <TrackRow
                  key={trackId(track)}
                  track={track}
                  index={i}
                  loading={resolvingId === trackId(track)}
                  onPress={() => onPlay(track)}
                />
              ))}
              {results.tracks.length > visibleTracks && (
                <LoadMore
                  remaining={results.tracks.length - visibleTracks}
                  onPress={() =>
                    setVisibleTracks((n) =>
                      Math.min(n + PAGE_SIZE, results.tracks!.length),
                    )
                  }
                />
              )}
            </View>
          )}

          {!!results?.artists?.length && (
            <View className="mb-6">
              <Text className="mb-1 px-3 text-xs font-semibold uppercase tracking-widest text-muted">
                {t('results.artists')}
              </Text>
              {results.artists.slice(0, visibleArtists).map((artist: ArtistRef) => (
                <Pressable
                  key={`${artist.source.provider}:${artist.source.id}`}
                  onPress={() =>
                    router.push({ pathname: '/artist/[id]', params: { id: artist.source.id } })
                  }
                  className="flex-row items-center gap-4 rounded-2xl px-3 py-2.5 active:bg-surfaceElevated"
                >
                  <Avatar url={artworkUrl(artist)} round icon="person" />
                  <Text className="flex-1 text-base font-medium text-foreground" numberOfLines={1}>
                    {artist.name}
                  </Text>
                  <Ionicons name="chevron-forward" size={18} color={colors.muted} />
                </Pressable>
              ))}
              {results.artists.length > visibleArtists && (
                <LoadMore
                  remaining={results.artists.length - visibleArtists}
                  onPress={() =>
                    setVisibleArtists((n) =>
                      Math.min(n + PAGE_SIZE, results.artists!.length),
                    )
                  }
                />
              )}
            </View>
          )}

          {!!results?.albums?.length && (
            <View className="mb-6">
              <Text className="mb-1 px-3 text-xs font-semibold uppercase tracking-widest text-muted">
                {t('results.albums')}
              </Text>
              {results.albums.slice(0, visibleAlbums).map((album: AlbumRef) => (
                <Pressable
                  key={`${album.source.provider}:${album.source.id}`}
                  onPress={() =>
                    router.push({ pathname: '/album/[id]', params: { id: album.source.id } })
                  }
                  className="flex-row items-center gap-4 rounded-2xl px-3 py-2.5 active:bg-surfaceElevated"
                >
                  <Avatar url={artworkUrl(album)} icon="disc" />
                  <View className="flex-1">
                    <Text className="text-base font-medium text-foreground" numberOfLines={1}>
                      {album.title}
                    </Text>
                    {!!album.artists?.length && (
                      <Text className="text-sm text-muted" numberOfLines={1}>
                        {album.artists[0].name}
                      </Text>
                    )}
                  </View>
                  <Ionicons name="chevron-forward" size={18} color={colors.muted} />
                </Pressable>
              ))}
              {results.albums.length > visibleAlbums && (
                <LoadMore
                  remaining={results.albums.length - visibleAlbums}
                  onPress={() =>
                    setVisibleAlbums((n) =>
                      Math.min(n + PAGE_SIZE, results.albums!.length),
                    )
                  }
                />
              )}
            </View>
          )}
        </ScrollView>
      )}
    </View>
  );
}

const LoadMore = ({
  remaining,
  onPress,
}: {
  remaining: number;
  onPress: () => void;
}) => (
  <Pressable
    onPress={onPress}
    className="mx-3 mt-2 items-center rounded-2xl bg-surface py-3 active:opacity-80"
  >
    <Text className="text-sm font-semibold text-primary">
      Load more ({remaining} more)
    </Text>
  </Pressable>
);

const Avatar = ({
  url,
  icon,
  round,
}: {
  url?: string;
  icon: keyof typeof Ionicons.glyphMap;
  round?: boolean;
}) => {
  const shape = round ? 'rounded-full' : 'rounded-xl';
  const [failed, setFailed] = useState(false);
  if (url && !failed) {
    return (
      <Image
        source={{ uri: url }}
        onError={() => setFailed(true)}
        cachePolicy="memory-disk"
        recyclingKey={url}
        style={{
          width: 48,
          height: 48,
          borderRadius: round ? 9999 : 12,
          backgroundColor: colors.surfaceElevated,
        }}
      />
    );
  }
  return (
    <View className={`h-12 w-12 items-center justify-center ${shape} bg-surfaceElevated`}>
      <Ionicons name={icon} size={20} color={colors.muted} />
    </View>
  );
};
