import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { FC } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { useActiveTrack, useIsPlaying } from 'react-native-track-player';

import { thumbUrl } from '../playback/mapTrack';
import { usePlayback } from '../playback/usePlayback';
import { useNowPlaying } from '../stores/nowPlaying';
import { colors } from '../theme';

// Persistent bar shown above the tab bar whenever a track is loaded — or is
// still resolving (so tapping a song shows feedback immediately instead of a
// frozen wait). Tap the bar to open Now Playing; tap the icon to play/pause.
export const MiniPlayer: FC = () => {
  const router = useRouter();
  const active = useActiveTrack();
  const { playing } = useIsPlaying();
  const { togglePlay, next } = usePlayback();
  const { track: npTrack, loading } = useNowPlaying();

  // Show once a track is actually playing, or optimistically while it resolves.
  if (!active && !(loading && npTrack)) {
    return null;
  }

  const title = active?.title ?? npTrack?.title ?? 'Unknown title';
  const artist = active?.artist ?? npTrack?.artists?.[0]?.name ?? 'Unknown artist';
  const artworkUri = active?.artwork ?? (npTrack ? thumbUrl(npTrack) : undefined);

  return (
    <Pressable
      onPress={() => router.push('/player')}
      className="flex-row items-center gap-3 border-t border-border bg-surface px-4 py-2.5"
    >
      <View className="h-11 w-11 items-center justify-center overflow-hidden rounded-lg bg-surfaceElevated">
        {artworkUri ? (
          <Image
            source={{ uri: artworkUri }}
            style={{ width: 44, height: 44 }}
            cachePolicy="memory-disk"
            recyclingKey={artworkUri}
          />
        ) : (
          <Ionicons name="musical-note" size={20} color={colors.muted} />
        )}
      </View>

      <View className="flex-1">
        <Text className="text-sm font-semibold text-foreground" numberOfLines={1}>
          {title}
        </Text>
        <Text className="text-xs text-muted" numberOfLines={1}>
          {loading && !active ? 'Loading…' : artist}
        </Text>
      </View>

      {loading && !active ? (
        <View className="px-1.5">
          <ActivityIndicator size="small" color={colors.foreground} />
        </View>
      ) : (
        <>
          <Pressable hitSlop={10} onPress={togglePlay} className="px-1.5">
            <Ionicons
              name={playing ? 'pause' : 'play'}
              size={26}
              color={colors.foreground}
            />
          </Pressable>
          <Pressable hitSlop={10} onPress={next} className="px-1.5">
            <Ionicons name="play-skip-forward" size={22} color={colors.foreground} />
          </Pressable>
        </>
      )}
    </Pressable>
  );
};
