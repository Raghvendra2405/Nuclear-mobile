import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { FlatList, Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { EmptyState } from '../src/components/EmptyState';
import { ScreenHeader } from '../src/components/ScreenHeader';
import { useFavorites } from '../src/stores/favorites';
import { colors } from '../src/theme';

export default function FavoriteArtistsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const tracks = useFavorites((s) => s.tracks);

  // Derive unique artists (with a track count) from favorited tracks.
  const counts = new Map<string, number>();
  for (const track of tracks) {
    for (const artist of track.artists) {
      counts.set(artist.name, (counts.get(artist.name) ?? 0) + 1);
    }
  }
  const artists = [...counts.entries()].map(([name, count]) => ({ name, count }));

  return (
    <View className="flex-1 bg-background">
      <ScreenHeader title="Favorite Artists" />
      <FlatList
        data={artists}
        keyExtractor={(a) => a.name}
        contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 32 + insets.bottom, flexGrow: 1 }}
        renderItem={({ item }) => (
          <Pressable
            onPress={() =>
              router.push({ pathname: '/(tabs)/search', params: { q: item.name, category: 'artists' } })
            }
            className="flex-row items-center gap-4 rounded-2xl px-3 py-3 active:bg-surfaceElevated"
          >
            <View className="h-12 w-12 items-center justify-center rounded-full bg-surfaceElevated">
              <Ionicons name="person" size={20} color={colors.muted} />
            </View>
            <View className="flex-1">
              <Text className="text-base font-medium text-foreground" numberOfLines={1}>
                {item.name}
              </Text>
              <Text className="text-sm text-muted">
                {item.count} favorite{item.count === 1 ? '' : 's'}
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={colors.muted} />
          </Pressable>
        )}
        ListEmptyComponent={
          <EmptyState
            icon="heart-outline"
            title="No favorite artists"
            subtitle="Favorite some tracks and their artists appear here"
          />
        }
      />
    </View>
  );
}
