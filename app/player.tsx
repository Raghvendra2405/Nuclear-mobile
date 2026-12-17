import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  GestureResponderEvent,
  LayoutChangeEvent,
  Pressable,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import TrackPlayer, {
  RepeatMode,
  State,
  useActiveTrack,
  useIsPlaying,
  usePlaybackState,
  useProgress,
} from 'react-native-track-player';

import { DownloadButton } from '../src/components/DownloadButton';
import { trackId } from '../src/playback/mapTrack';
import { refillRadio } from '../src/playback/service';
import { setupPlayer } from '../src/playback/setup';
import { usePlayback } from '../src/playback/usePlayback';
import { useAutoplay } from '../src/stores/autoplay';
import { useFavorites } from '../src/stores/favorites';
import { useNowPlaying } from '../src/stores/nowPlaying';
import { showToast } from '../src/stores/toast';
import { colors } from '../src/theme';

const formatTime = (seconds: number): string => {
  if (!Number.isFinite(seconds) || seconds < 0) {
    return '0:00';
  }
  const total = Math.floor(seconds);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
};

export default function PlayerScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const track = useActiveTrack();
  const { playing } = useIsPlaying();
  const { position, duration } = useProgress(250);
  const { togglePlay, next, previous, seekTo, cycleRepeat, shuffle } =
    usePlayback();
  const [repeatMode, setRepeatMode] = useState(RepeatMode.Off);
  useEffect(() => {
    let mounted = true;
    setupPlayer().then(() => TrackPlayer.getRepeatMode()).then((mode) => {
      if (mounted) setRepeatMode(mode);
    }).catch(() => {});
    return () => { mounted = false; };
  }, []);
  const playbackState = usePlaybackState();

  const nowPlayingTrack = useNowPlaying((s) => s.track);
  const npLoading = useNowPlaying((s) => s.loading);
  const busy =
    npLoading ||
    playbackState.state === State.Buffering ||
    playbackState.state === State.Loading;
  const autoplayEnabled = useAutoplay((s) => s.enabled);
  const toggleAutoplay = useAutoplay((s) => s.toggle);
  const favorites = useFavorites((s) => s.tracks);
  const toggleFavorite = useFavorites((s) => s.toggle);
  const isFavorite =
    !!nowPlayingTrack &&
    favorites.some((t) => trackId(t) === trackId(nowPlayingTrack));

  const [barWidth, setBarWidth] = useState(0);
  const progress = duration > 0 ? Math.min(1, position / duration) : 0;

  const onBarLayout = (e: LayoutChangeEvent) =>
    setBarWidth(e.nativeEvent.layout.width);

  const onSeek = (e: GestureResponderEvent) => {
    if (barWidth <= 0 || duration <= 0) {
      return;
    }
    const fraction = Math.min(1, Math.max(0, e.nativeEvent.locationX / barWidth));
    seekTo(fraction * duration).catch(() => showToast('Couldn’t seek in this song.'));
  };

  return (
    <View
      className="flex-1 bg-background px-6"
      style={{ paddingTop: insets.top + 8, paddingBottom: insets.bottom + 24 }}
    >
      <View className="flex-row items-center justify-between">
        <Pressable hitSlop={12} onPress={() => router.canGoBack() ? router.back() : router.replace('/(tabs)')}>
          <Ionicons name="chevron-down" size={28} color={colors.foreground} />
        </Pressable>
        <Text className="text-xs uppercase tracking-widest text-muted">
          Now playing
        </Text>
        <View className="w-7" />
      </View>

      <View className="mt-8 aspect-square w-full overflow-hidden rounded-3xl bg-surface">
        {track?.artwork ? (
          <Image
            source={{ uri: track.artwork }}
            style={{ width: '100%', height: '100%' }}
            cachePolicy="memory-disk"
            recyclingKey={track.artwork}
          />
        ) : (
          <View className="h-full w-full items-center justify-center bg-surfaceElevated">
            <Ionicons name="musical-notes" size={72} color={colors.primary} />
          </View>
        )}
      </View>

      <View className="mt-8">
        <Text className="text-2xl font-bold text-foreground" numberOfLines={1}>
          {track?.title ?? 'Nothing playing'}
        </Text>
        <Text className="mt-1 text-base text-muted" numberOfLines={1}>
          {track?.artist ?? '—'}
        </Text>
      </View>

      <View className="mt-6 flex-row items-center gap-8">
        <Pressable
          hitSlop={10}
          disabled={!nowPlayingTrack}
          onPress={() => nowPlayingTrack && toggleFavorite(nowPlayingTrack)}
        >
          <Ionicons
            name={isFavorite ? 'heart' : 'heart-outline'}
            size={26}
            color={isFavorite ? colors.accent : colors.foreground}
          />
        </Pressable>
        {nowPlayingTrack && <DownloadButton track={nowPlayingTrack} size={26} />}
        <Pressable
          hitSlop={10}
          disabled={!nowPlayingTrack}
          onPress={() => router.push('/add-to-playlist')}
        >
          <Ionicons name="add-circle-outline" size={26} color={colors.foreground} />
        </Pressable>
        <Pressable
          hitSlop={10}
          disabled={!nowPlayingTrack}
          onPress={() => router.push('/lyrics')}
        >
          <Ionicons name="document-text-outline" size={26} color={colors.foreground} />
        </Pressable>
        <Pressable hitSlop={10} onPress={() => router.push('/queue')}>
          <Ionicons name="list" size={26} color={colors.foreground} />
        </Pressable>
      </View>

      <View className="mt-8">
        <Pressable onPress={onSeek} onLayout={onBarLayout} hitSlop={12}>
          <View className="h-1.5 w-full overflow-hidden rounded-full bg-surfaceElevated">
            <View
              className="h-full rounded-full bg-primary"
              style={{ width: `${progress * 100}%` }}
            />
          </View>
        </Pressable>
        <View className="mt-2 flex-row justify-between">
          <Text className="text-xs text-muted">{formatTime(position)}</Text>
          <Text className="text-xs text-muted">{formatTime(duration)}</Text>
        </View>
      </View>

      <View className="mt-8 flex-row items-center justify-center gap-7">
        <Pressable hitSlop={12} onPress={() => shuffle().catch(() => showToast('Couldn’t shuffle the queue.'))}>
          <Ionicons name="shuffle" size={26} color={colors.foreground} />
        </Pressable>
        <Pressable hitSlop={12} onPress={previous}>
          <Ionicons name="play-skip-back" size={34} color={colors.foreground} />
        </Pressable>
        <Pressable
          hitSlop={12}
          onPress={() => togglePlay().catch(() => showToast('Couldn’t change playback. Try again.'))}
          disabled={busy}
          className="h-20 w-20 items-center justify-center rounded-full bg-primary"
        >
          {busy ? (
            <ActivityIndicator size="large" color={colors.foreground} />
          ) : (
            <Ionicons
              name={playing ? 'pause' : 'play'}
              size={38}
              color={colors.foreground}
            />
          )}
        </Pressable>
        <Pressable hitSlop={12} onPress={next}>
          <Ionicons
            name="play-skip-forward"
            size={34}
            color={colors.foreground}
          />
        </Pressable>
        <Pressable hitSlop={12} onPress={() => cycleRepeat().then(setRepeatMode).catch(() => {})}>
          <Ionicons
            name="repeat"
            size={26}
            color={repeatMode === RepeatMode.Off ? colors.muted : colors.primary}
          />
          {repeatMode === RepeatMode.Track && (
            <View className="absolute -right-1.5 -top-1.5 h-4 w-4 items-center justify-center rounded-full bg-primary">
              <Text className="text-[9px] font-bold text-foreground">1</Text>
            </View>
          )}
        </Pressable>
        <Pressable
          hitSlop={12}
          onPress={() => {
            toggleAutoplay();
            // refillRadio() reads the live store value itself, so this is
            // safe to call unconditionally — it simply no-ops if the toggle
            // just turned autoplay off. Checking the pre-toggle
            // `autoplayEnabled` here instead would use a stale snapshot on a
            // rapid double-tap, occasionally skipping the intended refill.
            void refillRadio();
          }}
        >
          <Ionicons
            name={autoplayEnabled ? 'infinite' : 'infinite-outline'}
            size={26}
            color={autoplayEnabled ? colors.primary : colors.muted}
          />
        </Pressable>
      </View>
    </View>
  );
}
