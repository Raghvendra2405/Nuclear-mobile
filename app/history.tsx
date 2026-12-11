import { Ionicons } from '@expo/vector-icons';
import { FlatList, Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { EmptyState } from '../src/components/EmptyState';
import { ScreenHeader } from '../src/components/ScreenHeader';
import { TrackRow } from '../src/components/TrackRow';
import { usePlayback } from '../src/playback/usePlayback';
import { useRecentlyPlayed } from '../src/stores/recentlyPlayed';
import { colors } from '../src/theme';

export default function HistoryScreen() {
  const insets = useSafeAreaInsets();
  const { playTrack } = usePlayback();
  const tracks = useRecentlyPlayed((s) => s.tracks);
  const clear = useRecentlyPlayed((s) => s.clear);

  return (
    <View className="flex-1 bg-background">
      <ScreenHeader
        title="History"
        right={
          tracks.length > 0 ? (
            <Pressable hitSlop={10} onPress={clear}>
              <Ionicons name="trash-outline" size={22} color={colors.muted} />
            </Pressable>
          ) : undefined
        }
      />
      <FlatList
        data={tracks}
        keyExtractor={(t) => `${t.source.provider}:${t.source.id}`}
        contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 32 + insets.bottom, flexGrow: 1 }}
        renderItem={({ item, index }) => (
          <TrackRow track={item} index={index} onPress={() => playTrack(item, tracks)} />
        )}
        ListEmptyComponent={
          <EmptyState
            icon="time-outline"
            title="No history yet"
            subtitle="Tracks you play will show up here"
          />
        }
      />
    </View>
  );
}
