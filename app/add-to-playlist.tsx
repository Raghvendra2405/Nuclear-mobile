import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { FlatList, Pressable, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { EmptyState } from '../src/components/EmptyState';
import { ScreenHeader } from '../src/components/ScreenHeader';
import { recall } from '../src/playback/queueRegistry';
import { useNowPlaying } from '../src/stores/nowPlaying';
import { usePlaylists } from '../src/stores/playlists';
import { colors } from '../src/theme';

export default function AddToPlaylistScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const nowPlaying = useNowPlaying((s) => s.track);
  // A specific track (e.g. from a TrackRow's "add to playlist" action) takes
  // priority; only falls back to whatever's currently playing when no id was
  // passed at all (the player screen's own "add to playlist" button doesn't
  // pass one). An id that *was* passed but misses the in-memory registry
  // (e.g. a restored/deep-linked route after the app restarted, or the
  // registry's 200-entry cap evicted it) must NOT silently fall back —
  // that would add whatever happens to be playing to the playlist instead
  // of the track the user actually tapped.
  const recalled = id ? recall(id) : undefined;
  const track = id ? recalled : nowPlaying;
  const playlists = usePlaylists((s) => s.playlists);
  const addTrack = usePlaylists((s) => s.addTrack);
  const create = usePlaylists((s) => s.create);
  const [name, setName] = useState('');

  if (id && !recalled) {
    return (
      <View className="flex-1 bg-background">
        <ScreenHeader title="Add to playlist" />
        <EmptyState
          icon="alert-circle-outline"
          title="Couldn't find that track"
          subtitle="It may have scrolled out of recent history — try again from the song itself"
        />
      </View>
    );
  }

  if (!track) {
    return (
      <View className="flex-1 bg-background">
        <ScreenHeader title="Add to playlist" />
        <EmptyState icon="musical-note-outline" title="Nothing playing" />
      </View>
    );
  }

  const addTo = (id: string) => {
    addTrack(id, track);
    router.back();
  };

  const createAndAdd = () => {
    if (!name.trim()) return;
    const id = create(name);
    addTrack(id, track);
    router.back();
  };

  return (
    <View className="flex-1 bg-background">
      <ScreenHeader title="Add to playlist" />
      <View className="px-5 pb-2">
        <View className="flex-row items-center gap-2 rounded-2xl bg-surface px-4 py-2">
          <TextInput
            value={name}
            onChangeText={setName}
            placeholder="New playlist name"
            placeholderTextColor={colors.muted}
            className="flex-1 text-base text-foreground"
            returnKeyType="done"
            onSubmitEditing={createAndAdd}
          />
          <Pressable hitSlop={10} onPress={createAndAdd}>
            <Ionicons name="add-circle" size={28} color={colors.primary} />
          </Pressable>
        </View>
      </View>
      <FlatList
        data={playlists}
        keyExtractor={(p) => p.id}
        contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 32 + insets.bottom, flexGrow: 1 }}
        renderItem={({ item }) => (
          <Pressable
            onPress={() => addTo(item.id)}
            className="flex-row items-center gap-4 rounded-2xl px-3 py-3 active:bg-surfaceElevated"
          >
            <View className="h-12 w-12 items-center justify-center rounded-xl bg-surfaceElevated">
              <Ionicons name="musical-notes" size={22} color={colors.primary} />
            </View>
            <View className="flex-1">
              <Text className="text-base font-semibold text-foreground" numberOfLines={1}>
                {item.name}
              </Text>
              <Text className="text-sm text-muted">
                {item.tracks.length} track{item.tracks.length === 1 ? '' : 's'}
              </Text>
            </View>
            <Ionicons name="add" size={24} color={colors.primary} />
          </Pressable>
        )}
        ListEmptyComponent={
          <EmptyState
            icon="list-outline"
            title="No playlists yet"
            subtitle="Create one above to add this track"
          />
        }
      />
    </View>
  );
}
