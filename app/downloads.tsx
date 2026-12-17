import { Ionicons } from '@expo/vector-icons';
import { formatArtistNames, type Track } from '@nuclearplayer/model';
import { useState } from 'react';
import { Image } from 'expo-image';
import { Alert, FlatList, Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { CollectionPlaybackActions } from '../src/components/CollectionPlaybackActions';
import { EmptyState } from '../src/components/EmptyState';
import { DownloadButton } from '../src/components/DownloadButton';
import { ScreenHeader } from '../src/components/ScreenHeader';
import { playbackErrorMessage } from '../src/data/backend';
import { playableLocalFile } from '../src/data/rank';
import { trackId } from '../src/playback/mapTrack';
import { usePlayback } from '../src/playback/usePlayback';
import { downloadedTracks, isDownloadBusy, useDownloads } from '../src/stores/downloads';
import { showToast } from '../src/stores/toast';
import { colors } from '../src/theme';

const artOf = (t: Track) => t.artwork?.items?.[0]?.url;

export default function DownloadsScreen() {
  const insets = useSafeAreaInsets();
  const { playTrack } = usePlayback();
  const items = useDownloads((s) => s.items);
  const remove = useDownloads((s) => s.remove);
  const tracks = downloadedTracks(items);
  const offlineTracks = tracks.filter((track) => playableLocalFile(track)?.fileUri);
  const activity = Object.values(items).filter((item) =>
    isDownloadBusy(item) || item.status === 'paused' || item.status === 'failed');

  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const exitSelection = () => {
    setSelecting(false);
    setSelected(new Set());
  };

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const confirmDeleteOne = (track: Track) => {
    Alert.alert('Delete download', `Remove “${track.title}” from downloads?`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => remove(track) },
    ]);
  };

  const confirmDeleteSelected = () => {
    const chosen = tracks.filter((t) => selected.has(trackId(t)));
    if (chosen.length === 0) return;
    Alert.alert(
      'Delete downloads',
      `Remove ${chosen.length} downloaded track${chosen.length === 1 ? '' : 's'}? This frees up their storage.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            await Promise.all(chosen.map((t) => remove(t)));
            exitSelection();
          },
        },
      ],
    );
  };

  const headerRight =
    tracks.length === 0 ? undefined : selecting ? (
      <View className="flex-row items-center gap-5">
        <Pressable hitSlop={10} onPress={confirmDeleteSelected} disabled={selected.size === 0}>
          <Ionicons
            name="trash"
            size={22}
            color={selected.size === 0 ? colors.border : colors.accent}
          />
        </Pressable>
        <Pressable hitSlop={10} onPress={exitSelection}>
          <Text className="text-base text-primary">Cancel</Text>
        </Pressable>
      </View>
    ) : (
      <Pressable hitSlop={10} onPress={() => setSelecting(true)}>
        <Text className="text-base text-primary">Select</Text>
      </Pressable>
    );

  return (
    <View className="flex-1 bg-background">
      <ScreenHeader
        title={selecting ? `${selected.size} selected` : 'Downloads'}
        right={headerRight}
      />
      <FlatList
        data={selecting ? tracks : [...activity.map((item) => item.track), ...tracks]}
        keyExtractor={(t) => trackId(t)}
        ListHeaderComponent={!selecting && offlineTracks.length > 0 ? (
          <View className="mb-3">
            <CollectionPlaybackActions tracks={offlineTracks} playLabel="Play all" errorMessage="Couldn't play your downloads" />
          </View>
        ) : undefined}
        contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 32 + insets.bottom, flexGrow: 1 }}
        renderItem={({ item }) => {
          const id = trackId(item);
          const download = items[id];
          if (download?.status !== 'done') {
            return (
              <View className="mb-2 flex-row items-center gap-3 rounded-2xl bg-surface px-4 py-3">
                <View className="flex-1">
                  <Text className="font-semibold text-foreground" numberOfLines={1}>{item.title}</Text>
                  <Text className="text-sm text-muted">
                    {download?.error ?? (download?.status === 'paused' ? 'Paused' : download?.status === 'queued' ? 'Waiting to download' : 'Downloading')}
                  </Text>
                </View>
                <DownloadButton track={item} size={20} />
              </View>
            );
          }
          const isSelected = selected.has(id);
          return (
            <Pressable
              onPress={() => selecting ? toggle(id) :
                playTrack(item, tracks).catch((err) => showToast(playbackErrorMessage(err, "Couldn't play this track")))}
              onLongPress={() => {
                if (!selecting) {
                  setSelecting(true);
                  toggle(id);
                }
              }}
              className="flex-row items-center gap-4 rounded-2xl px-3 py-3 active:bg-surfaceElevated"
            >
              {selecting && (
                <Ionicons
                  name={isSelected ? 'checkmark-circle' : 'ellipse-outline'}
                  size={24}
                  color={isSelected ? colors.primary : colors.muted}
                />
              )}
              <View className="h-12 w-12 items-center justify-center overflow-hidden rounded-xl bg-surfaceElevated">
                {artOf(item) ? (
                  <Image
                    source={{ uri: artOf(item) }}
                    style={{ width: 48, height: 48 }}
                    cachePolicy="memory-disk"
                    recyclingKey={artOf(item)}
                  />
                ) : (
                  <Ionicons name="musical-note" size={20} color={colors.muted} />
                )}
              </View>
              <View className="flex-1">
                <Text className="text-base font-semibold text-foreground" numberOfLines={1}>
                  {item.title}
                </Text>
                <Text className="text-sm text-muted" numberOfLines={1}>
                  {formatArtistNames(item.artists)}
                </Text>
                {!playableLocalFile(item) && (
                  <Text className="text-xs text-muted">Download again for offline playback</Text>
                )}
              </View>
              {!selecting && !playableLocalFile(item) && <DownloadButton track={item} size={20} />}
              {!selecting && (
                <Pressable hitSlop={10} onPress={() => confirmDeleteOne(item)}>
                  <Ionicons name="trash-outline" size={20} color={colors.muted} />
                </Pressable>
              )}
            </Pressable>
          );
        }}
        ListEmptyComponent={
          <EmptyState
            icon="cloud-offline-outline"
            title="No downloads"
            subtitle="Download tracks to play them offline"
          />
        }
      />
    </View>
  );
}
