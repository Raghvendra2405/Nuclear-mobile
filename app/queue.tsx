import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import DraggableFlatList, {
  type RenderItemParams,
  ScaleDecorator,
} from 'react-native-draggable-flatlist';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import TrackPlayer, {
  type Track as RNTPTrack,
  useActiveTrack,
} from 'react-native-track-player';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { EmptyState } from '../src/components/EmptyState';
import { ScreenHeader } from '../src/components/ScreenHeader';
import { colors } from '../src/theme';

const Row = ({
  track,
  active,
  onPress,
  onRemove,
  onDrag,
  isActive,
}: {
  track: RNTPTrack;
  active?: boolean;
  onPress?: () => void;
  onRemove?: () => void;
  onDrag?: () => void;
  isActive?: boolean;
}) => (
  <Pressable
    onPress={onPress}
    className="flex-row items-center gap-4 rounded-2xl px-3 py-3 active:bg-surfaceElevated"
    style={{ opacity: isActive ? 0.7 : 1 }}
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
    {onRemove && (
      <Pressable hitSlop={10} onPress={onRemove}>
        <Ionicons name="close-circle-outline" size={20} color={colors.muted} />
      </Pressable>
    )}
    {onDrag && (
      <Pressable hitSlop={10} onPressIn={onDrag}>
        <Ionicons name="reorder-three-outline" size={22} color={colors.muted} />
      </Pressable>
    )}
  </Pressable>
);

export default function QueueScreen() {
  const insets = useSafeAreaInsets();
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

  // Resolve the *current* index of the row that was actually tapped, rather
  // than trusting either a stale position or a plain id search. The queue
  // allows the same song more than once, so two rows can share an id — a
  // plain `findIndex` by id always lands on the first occurrence, meaning
  // tapping play/remove on a later duplicate silently acted on the earlier
  // one instead. The position captured at render time disambiguates
  // duplicates correctly as long as nothing else moved the queue out from
  // under it in the meantime; falling back to an id search only covers that
  // rarer edge case (e.g. a rapid-fire remove just above it shifted things).
  const resolveTargetIndex = async (
    expectedId: string | undefined,
    renderedAbsoluteIndex: number,
  ): Promise<number> => {
    if (expectedId == null) {return -1;}
    const q = await TrackPlayer.getQueue();
    if (q[renderedAbsoluteIndex]?.id != null && String(q[renderedAbsoluteIndex].id) === expectedId) {
      return renderedAbsoluteIndex;
    }
    return q.findIndex((t) => t.id === expectedId);
  };

  const renderItem = ({ item, getIndex, drag, isActive }: RenderItemParams<RNTPTrack>) => {
    const renderedAbsoluteIndex = activeIndex + 1 + (getIndex() ?? -1);
    return (
      <ScaleDecorator>
        <Row
          track={item}
          onPress={async () => {
            const idx = await resolveTargetIndex(
              item.id != null ? String(item.id) : undefined,
              renderedAbsoluteIndex,
            );
            if (idx === -1) {return;}
            await TrackPlayer.skip(idx);
            await TrackPlayer.play();
          }}
          onRemove={async () => {
            const idx = await resolveTargetIndex(
              item.id != null ? String(item.id) : undefined,
              renderedAbsoluteIndex,
            );
            if (idx === -1) {return;}
            await TrackPlayer.remove(idx);
            await refresh();
          }}
          onDrag={drag}
          isActive={isActive}
        />
      </ScaleDecorator>
    );
  };

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <View className="flex-1 bg-background">
        <ScreenHeader title="Queue" />
        {queue.length === 0 ? (
          <EmptyState
            icon="list-outline"
            title="Queue is empty"
            subtitle="Play something to build your queue"
          />
        ) : (
          <DraggableFlatList
            data={upNext}
            keyExtractor={(track, index) => `${track.id}-${index}`}
            renderItem={renderItem}
            onDragEnd={async ({ from, to }) => {
              if (from === to) {return;}
              await TrackPlayer.move(activeIndex + 1 + from, activeIndex + 1 + to);
              await refresh();
            }}
            contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 32 + insets.bottom }}
            ListHeaderComponent={
              <>
                {current && (
                  <>
                    <Text className="mb-1 px-3 text-xs font-semibold uppercase tracking-widest text-muted">
                      Now playing
                    </Text>
                    <Row track={current} active />
                  </>
                )}
                {upNext.length > 0 && (
                  <Text className="mb-1 mt-6 px-3 text-xs font-semibold uppercase tracking-widest text-muted">
                    Up next
                  </Text>
                )}
              </>
            }
          />
        )}
      </View>
    </GestureHandlerRootView>
  );
}
