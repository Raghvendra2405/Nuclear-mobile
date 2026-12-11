import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  Share,
  Text,
  TextInput,
  View,
} from 'react-native';
import DraggableFlatList, {
  type RenderItemParams,
  ScaleDecorator,
} from 'react-native-draggable-flatlist';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { EmptyState } from '../src/components/EmptyState';
import { ScreenHeader } from '../src/components/ScreenHeader';
import { showToast } from '../src/stores/toast';
import { colors } from '../src/theme';
import type { QueueItem } from '../src/sync/protocol';
import { useSyncRoom } from '../src/sync/store';

function JoinOrCreate() {
  const [code, setCode] = useState('');
  const createRoom = useSyncRoom((s) => s.createRoom);
  const joinRoom = useSyncRoom((s) => s.joinRoom);
  const status = useSyncRoom((s) => s.status);
  const error = useSyncRoom((s) => s.error);

  return (
    <View className="flex-1 items-center justify-center px-6">
      <Ionicons name="people-circle-outline" size={64} color={colors.primary} />
      <Text className="mt-4 text-center text-2xl font-bold text-foreground">
        Listening Party
      </Text>
      <Text className="mt-2 text-center text-base text-muted">
        Share one queue and stay in sync with friends — everyone still streams
        on their own phone, so nothing here uses your data twice.
      </Text>

      <Pressable
        onPress={() => createRoom()}
        disabled={status === 'connecting'}
        className="mt-8 w-full items-center rounded-2xl bg-primary py-4 active:opacity-80"
      >
        <Text className="text-base font-bold" style={{ color: colors.background }}>
          Start a Party
        </Text>
      </Pressable>

      <Text className="mt-8 mb-2 text-sm font-medium text-muted">OR JOIN WITH A CODE</Text>
      <View className="w-full flex-row gap-2">
        <TextInput
          value={code}
          onChangeText={(v) => setCode(v.toUpperCase())}
          placeholder="ROOM CODE"
          placeholderTextColor={colors.muted}
          autoCapitalize="characters"
          maxLength={5}
          className="flex-1 rounded-2xl bg-surface px-4 py-3.5 text-center text-base tracking-widest text-foreground"
        />
        <Pressable
          onPress={() => code.trim() && joinRoom(code.trim())}
          disabled={status === 'connecting'}
          className="items-center justify-center rounded-2xl bg-surfaceElevated px-5"
        >
          <Text className="font-semibold text-foreground">Join</Text>
        </Pressable>
      </View>

      {error && <Text className="mt-4 text-sm text-accent">{error}</Text>}
    </View>
  );
}

function ActiveRoom() {
  const insets = useSafeAreaInsets();
  const room = useSyncRoom((s) => s.room)!;
  const status = useSyncRoom((s) => s.status);
  const isHost = useSyncRoom((s) => s.isHost);
  const leaveRoom = useSyncRoom((s) => s.leaveRoom);
  const removeFromQueue = useSyncRoom((s) => s.removeFromQueue);
  const reorderQueue = useSyncRoom((s) => s.reorderQueue);
  const play = useSyncRoom((s) => s.play);
  const pause = useSyncRoom((s) => s.pause);
  const skipTo = useSyncRoom((s) => s.skipTo);
  const setMode = useSyncRoom((s) => s.setMode);

  const current = room.queue[room.currentIndex];
  const upNext = room.queue
    .slice(room.currentIndex + 1)
    .map((item, i) => ({ item, index: room.currentIndex + 1 + i }));

  const shareCode = () => {
    Share.share({ message: `Join my Nuclear listening party — room code: ${room.code}` }).catch(() => {});
  };

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <View className="flex-1">
        {status !== 'connected' && (
          // Queue/play/pause/seek actions are silently dropped while the
          // socket isn't open (see src/sync/store.ts's send()) — without
          // this, a reconnect (brief network blip, screen lock) gave no
          // indication anything was wrong while it was happening.
          <View className="mx-5 mt-2 flex-row items-center gap-2 rounded-2xl bg-surface px-4 py-2.5">
            <ActivityIndicator size="small" color={colors.primary} />
            <Text className="text-xs text-muted">
              {status === 'connecting' ? 'Reconnecting…' : 'Disconnected — trying to reconnect…'}
            </Text>
          </View>
        )}
        <Pressable
          onPress={shareCode}
          className="mx-5 mt-2 flex-row items-center justify-between rounded-2xl bg-surface px-4 py-3 active:opacity-80"
        >
          <View>
            <Text className="text-xs uppercase tracking-widest text-muted">Room code</Text>
            <Text className="text-xl font-bold tracking-widest text-foreground">{room.code}</Text>
          </View>
          <Ionicons name="share-social-outline" size={22} color={colors.primary} />
        </Pressable>

        <Text className="mx-5 mt-4 text-xs font-semibold uppercase tracking-widest text-muted">
          {room.members.length} listening
        </Text>
        <Text className="mx-5 mb-4 text-sm text-muted" numberOfLines={1}>
          {room.members.map((m) => m.name).join(', ')}
        </Text>

        {isHost ? (
          <View className="mx-5 mb-4 flex-row rounded-2xl bg-surface p-1">
            {(
              [
                { mode: 'all' as const, label: 'Play from All' },
                { mode: 'host-only' as const, label: 'Play from Main' },
              ]
            ).map(({ mode, label }) => (
              <Pressable
                key={mode}
                onPress={() => setMode(mode)}
                className="flex-1 items-center rounded-xl py-2.5"
                style={{ backgroundColor: room.mode === mode ? colors.primary : 'transparent' }}
              >
                <Text
                  className="text-xs font-semibold"
                  style={{ color: room.mode === mode ? colors.background : colors.muted }}
                >
                  {label}
                </Text>
              </Pressable>
            ))}
          </View>
        ) : room.mode === 'host-only' ? (
          <View className="mx-5 mb-4 flex-row items-center gap-2 rounded-2xl bg-surface px-4 py-2.5">
            <Ionicons name="volume-mute-outline" size={16} color={colors.muted} />
            <Text className="text-xs text-muted">Audio plays on the host&apos;s device only</Text>
          </View>
        ) : null}

        {current ? (
          <View className="mx-5 mb-4 flex-row items-center gap-3 rounded-2xl bg-surface p-3">
            {current.track.artwork ? (
              <Image
                source={{ uri: current.track.artwork }}
                style={{ width: 48, height: 48, borderRadius: 10 }}
                cachePolicy="memory-disk"
              />
            ) : (
              <View className="h-12 w-12 items-center justify-center rounded-xl bg-surfaceElevated">
                <Ionicons name="musical-note" size={20} color={colors.muted} />
              </View>
            )}
            <View className="flex-1">
              <Text className="text-base font-semibold text-foreground" numberOfLines={1}>
                {current.track.title}
              </Text>
              <Text className="text-sm text-muted" numberOfLines={1}>
                {current.track.artist}
              </Text>
            </View>
            <Pressable hitSlop={10} onPress={() => (room.isPlaying ? pause() : play())}>
              <Ionicons
                name={room.isPlaying ? 'pause-circle' : 'play-circle'}
                size={36}
                color={colors.primary}
              />
            </Pressable>
          </View>
        ) : (
          <View className="mx-5 mb-4">
            <EmptyState icon="musical-notes-outline" title="Nothing queued yet" />
          </View>
        )}

        <DraggableFlatList
          data={upNext}
          keyExtractor={({ item }) => item.track.id}
          contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 32 + insets.bottom }}
          ListHeaderComponent={
            upNext.length > 0 ? (
              <Text className="mb-1 px-1 text-xs font-semibold uppercase tracking-widest text-muted">
                Up next
              </Text>
            ) : undefined
          }
          renderItem={({ item: { item, index }, drag, isActive }: RenderItemParams<{
            item: QueueItem;
            index: number;
          }>) => (
            <ScaleDecorator>
              <Pressable
                onPress={() => skipTo(index)}
                className="flex-row items-center gap-3 rounded-2xl px-2 py-2.5 active:bg-surfaceElevated"
                style={{ opacity: isActive ? 0.7 : 1 }}
              >
                <View className="flex-1">
                  <Text className="text-base font-medium text-foreground" numberOfLines={1}>
                    {item.track.title}
                  </Text>
                  <Text className="text-sm text-muted" numberOfLines={1}>
                    {item.track.artist}
                  </Text>
                </View>
                <Pressable hitSlop={10} onPress={() => removeFromQueue(index)}>
                  <Ionicons name="close-circle-outline" size={20} color={colors.muted} />
                </Pressable>
                <Pressable hitSlop={10} onPressIn={drag}>
                  <Ionicons name="reorder-three-outline" size={22} color={colors.muted} />
                </Pressable>
              </Pressable>
            </ScaleDecorator>
          )}
          onDragEnd={({ from, to }) => {
            if (from === to) {return;}
            // from/to are indices within the up-next sub-list — map back to
            // absolute positions in the full room queue the server expects.
            const fromAbsolute = upNext[from]?.index;
            const toAbsolute = upNext[to]?.index;
            if (fromAbsolute !== undefined && toAbsolute !== undefined) {
              reorderQueue(fromAbsolute, toAbsolute);
            }
          }}
        />

        <Pressable
          onPress={() => {
            leaveRoom();
            showToast('Left the listening party');
          }}
          className="mx-5 mb-4 items-center rounded-2xl bg-surface py-3.5 active:opacity-80"
        >
          <Text className="font-semibold text-accent">Leave Party</Text>
        </Pressable>
      </View>
    </GestureHandlerRootView>
  );
}

export default function SyncRoomScreen() {
  const room = useSyncRoom((s) => s.room);

  return (
    <View className="flex-1 bg-background">
      <ScreenHeader title="Listening Party" />
      {room ? <ActiveRoom /> : <JoinOrCreate />}
    </View>
  );
}
