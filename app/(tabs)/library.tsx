import { useTranslation } from 'react-i18next';
import { FlatList, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { EmptyState } from '../../src/components/EmptyState';
import { TrackRow } from '../../src/components/TrackRow';
import { usePlayback } from '../../src/playback/usePlayback';
import { useFavorites } from '../../src/stores/favorites';

export default function LibraryScreen() {
  const insets = useSafeAreaInsets();
  const { t } = useTranslation('navigation');
  const { playTrack } = usePlayback();
  const favorites = useFavorites((s) => s.tracks);

  return (
    <View className="flex-1 bg-background">
      <FlatList
        data={favorites}
        keyExtractor={(track) => `${track.source.provider}:${track.source.id}`}
        contentContainerStyle={{
          paddingTop: insets.top + 12,
          paddingHorizontal: 20,
          paddingBottom: 32,
          flexGrow: 1,
        }}
        ListHeaderComponent={
          <Text className="mb-3 text-3xl font-bold text-foreground">
            {t('favoriteTracks')}
          </Text>
        }
        renderItem={({ item, index }) => (
          <TrackRow
            track={item}
            index={index}
            onPress={() => playTrack(item, favorites)}
          />
        )}
        ListEmptyComponent={
          <EmptyState
            icon="heart-outline"
            title="No favorites yet"
            subtitle="Tap the heart on a track to save it here"
          />
        }
      />
    </View>
  );
}
