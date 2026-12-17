import { Ionicons } from '@expo/vector-icons';
import { formatArtistNames } from '@nuclearplayer/model';
import { Image } from 'expo-image';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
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
import { artworkUrl, trackId } from '../src/playback/mapTrack';
import { currentQueueSession, notifyQueueChanged, usePlaybackQueue } from '../src/playback/queueRegistry';
import { playbackErrorMessage } from '../src/data/backend';
import { refillRadio } from '../src/playback/service';
import { usePlayback } from '../src/playback/usePlayback';
import { useAutoplay } from '../src/stores/autoplay';
import { showToast } from '../src/stores/toast';
import { useSyncRoom } from '../src/sync/store';
import { colors } from '../src/theme';

const Row = ({
  track,
  active,
  onPress,
  onRemove,
  onDrag,
  isActive,
}: {
  track: Pick<RNTPTrack, 'artist' | 'artwork' | 'title'>;
  active?: boolean;
  onPress?: () => void;
  onRemove?: () => void;
  onDrag?: () => void;
  isActive?: boolean;
}) => (
  <Pressable
    onPress={onPress}
    accessibilityRole={onPress ? 'button' : undefined}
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
      <Pressable hitSlop={10} onLongPress={onDrag}>
        <Ionicons name="reorder-three-outline" size={22} color={colors.muted} />
      </Pressable>
    )}
  </Pressable>
);

export default function QueueScreen() {
  const insets = useSafeAreaInsets();
  const active = useActiveTrack();
  const activeId = active?.id;
  const revision = usePlaybackQueue((state) => state.revision);
  const suggestions = usePlaybackQueue((state) => state.autoplaySuggestions);
  const autoplayEnabled = useAutoplay((state) => state.enabled);
  const inParty = useSyncRoom((state) => Boolean(state.room));
  const { playTrack } = usePlayback();
  const mutations = useRef(Promise.resolve());
  const [{ queue, activeIndex }, setSnapshot] = useState({ queue: [] as RNTPTrack[], activeIndex: -1 });

  useFocusEffect(useCallback(() => {
    if (activeId && autoplayEnabled && !inParty) void refillRadio(true);
  }, [activeId, autoplayEnabled, inParty]));

  useEffect(() => {
    let live = true;
    Promise.all([TrackPlayer.getQueue(), TrackPlayer.getActiveTrackIndex()]).then(([queue, index]) => {
      if (live) setSnapshot({ queue, activeIndex: index ?? -1 });
    }).catch(() => {});
    return () => { live = false; };
  }, [active, revision]);

  const current = queue[activeIndex];
  const upNext = queue.slice(activeIndex + 1);

  const withCurrentTargets = (items: RNTPTrack[], action: (indexes: number[]) => Promise<void>) => {
    const session = currentQueueSession();
    mutations.current = mutations.current.then(async () => {
      if (session !== currentQueueSession() || useSyncRoom.getState().room) return;
      const [currentQueue, index] = await Promise.all([TrackPlayer.getQueue(), TrackPlayer.getActiveTrackIndex()]);
      if (session !== currentQueueSession()) return;
      const targets = items.map((item) => currentQueue.findIndex((entry, i) =>
        i > (index ?? -1) && (item.queueEntryId ? entry.queueEntryId === item.queueEntryId : entry.id === item.id),
      ));
      if (targets.some((target) => target < 0)) return;
      await action(targets);
      notifyQueueChanged();
    }).catch(() => {
      showToast("Couldn't update the queue");
    });
  };

  const renderItem = ({ item, drag, isActive }: RenderItemParams<RNTPTrack>) => {
    return (
      <ScaleDecorator>
        <Row
          track={item}
          onPress={() => withCurrentTargets([item], async ([index]) => {
            await TrackPlayer.skip(index);
            await TrackPlayer.play();
          })}
          onRemove={() => withCurrentTargets([item], ([index]) => TrackPlayer.remove(index))}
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
            keyExtractor={(track, index) => track.queueEntryId ?? `${track.id}-${index}`}
            renderItem={renderItem}
            onDragEnd={({ from, to }) => {
              if (from === to || !upNext[from] || !upNext[to]) return;
              void withCurrentTargets([upNext[from], upNext[to]], ([origin, target]) => TrackPlayer.move(origin, target));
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
            ListFooterComponent={autoplayEnabled && !inParty && activeId ? (
              <View>
                <Text className="mb-1 mt-6 px-3 text-xs font-semibold uppercase tracking-widest text-muted">
                  Last.fm recommendations
                </Text>
                {suggestions.length === 0 && <Text className="px-3 py-2 text-muted">No recommendations to show right now.</Text>}
                {suggestions.map((song) => (
                  <Row
                    key={trackId(song)}
                    track={{ title: song.title, artist: formatArtistNames(song.artists), artwork: artworkUrl(song) }}
                    onPress={() => playTrack(song).catch((err) => showToast(playbackErrorMessage(err, "Couldn't play this track")))}
                  />
                ))}
              </View>
            ) : undefined}
          />
        )}
      </View>
    </GestureHandlerRootView>
  );
}
