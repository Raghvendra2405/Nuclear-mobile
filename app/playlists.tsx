import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { FlatList, Pressable, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { EmptyState } from '../src/components/EmptyState';
import { ScreenHeader } from '../src/components/ScreenHeader';
import { usePlaylists } from '../src/stores/playlists';
import { colors } from '../src/theme';

export default function PlaylistsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const playlists = usePlaylists((s) => s.playlists);
  const create = usePlaylists((s) => s.create);
  const [name, setName] = useState('');

  const onCreate = () => {
    if (!name.trim()) return;
    create(name);
    setName('');
  };

  return (
    <View className="flex-1 bg-background">
      <ScreenHeader title="Playlists" />
      <View className="px-5 pb-2">
        <View className="flex-row items-center gap-2 rounded-2xl bg-surface px-4 py-2">
          <TextInput
            value={name}
            onChangeText={setName}
            placeholder="New playlist name"
            placeholderTextColor={colors.muted}
            className="flex-1 text-base text-foreground"
            returnKeyType="done"
            onSubmitEditing={onCreate}
          />
          <Pressable hitSlop={10} onPress={onCreate}>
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
            onPress={() =>
              router.push({ pathname: '/playlist/[id]', params: { id: item.id } })
            }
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
            <Ionicons name="chevron-forward" size={18} color={colors.muted} />
          </Pressable>
        )}
        ListEmptyComponent={
          <EmptyState
            icon="list-outline"
            title="No playlists"
            subtitle="Create one above, then add tracks from the player"
          />
        }
      />
    </View>
  );
}
