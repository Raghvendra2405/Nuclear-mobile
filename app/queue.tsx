import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import TrackPlayer, {
  type Track as RNTPTrack,
  useActiveTrack,
} from 'react-native-track-player';

import { EmptyState } from '../src/components/EmptyState';
import { ScreenHeader } from '../src/components/ScreenHeader';
import { colors } from '../src/theme';

const Row = ({
  track,
  active,
  onPress,
}: {
  track: RNTPTrack;
  active?: boolean;
  onPress?: () => void;
}) => (
  <Pressable
    onPress={onPress}
    className="flex-row items-center gap-4 rounded-2xl px-3 py-3 active:bg-surfaceElevated"
  >
    <View className="h-12 w-12 items-center justify-center overflow-hidden rounded-xl bg-surfaceElevated">
      {track.artwork ? (
        <Image
          source={{ uri: String(track.artwork) }}
          style={{ width: 48, height: 48 }}
          cachePolicy="memory-disk"
          recyclingKey={String(track.artwork)}
        />
      ) : (
        <Ionicons name="musical-note" size={20} color={colors.muted} />
      )}
    </View>
    <View className="flex-1">
      <Text
        className={`text-base font-semibold ${active ? 'text-primary' : 'text-foreground'}`}
        numberOfLines={1}
      >
        {track.title ?? 'Unknown'}
      </Text>
      <Text className="text-sm text-muted" numberOfLines={1}>
        {track.artist ?? 'Unknown artist'}
      </Text>
    </View>
    {active && <Ionicons name="volume-high" size={18} color={colors.primary} />}
  </Pressable>
);

export default function QueueScreen() {
  const active = useActiveTrack();
  const [queue, setQueue] = useState<RNTPTrack[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);

  const refresh = async () => {
    try {
      const q = await TrackPlayer.getQueue();
      const idx = (await TrackPlayer.getActiveTrackIndex()) ?? 0;
      setQueue(q);
      setActiveIndex(idx);
    } catch {
      // player not ready
    }
  };

  // Refresh on active-track change and periodically (Up Next fills in the
  // background as recommendations resolve).
  useEffect(() => {
    refresh();
  }, [active?.id]);
  useEffect(() => {
    const timer = setInterval(refresh, 1500);
    return () => clearInterval(timer);
  }, []);

  const current = queue[activeIndex];
  const upNext = queue.slice(activeIndex + 1);

  return (
    <View className="flex-1 bg-background">
      <ScreenHeader title="Queue" />
      {queue.length === 0 ? (
        <EmptyState
          icon="list-outline"
          title="Queue is empty"
          subtitle="Play something to build your queue"
        />
      ) : (
        <ScrollView
          contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 32 }}
          showsVerticalScrollIndicator={false}
        >
          {current && (
            <>
              <Text className="mb-1 px-3 text-xs font-semibold uppercase tracking-widest text-muted">
                Now playing
              </Text>
              <Row track={current} active />
            </>
          )}
          {upNext.length > 0 && (
            <>
              <Text className="mb-1 mt-6 px-3 text-xs font-semibold uppercase tracking-widest text-muted">
                Up next
              </Text>
              {upNext.map((track, i) => (
                <Row
                  key={`${track.id}-${i}`}
                  track={track}
                  onPress={async () => {
                    await TrackPlayer.skip(activeIndex + 1 + i);
                    await TrackPlayer.play();
                  }}
                />
              ))}
            </>
          )}
        </ScrollView>
      )}
    </View>
  );
}
