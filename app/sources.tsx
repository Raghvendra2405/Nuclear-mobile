import { ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ScreenHeader } from '../src/components/ScreenHeader';

export default function SourcesScreen() {
  const insets = useSafeAreaInsets();
  return (
    <View className="flex-1 bg-background">
      <ScreenHeader title="Sources" />
      <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 32 + insets.bottom }}>
        <Text className="mb-4 text-sm text-muted">
          Browsing and streaming both happen on this device — nothing routes
          through a Nuclear backend server. Choosing between providers per
          region is coming soon.
        </Text>
      </ScrollView>
    </View>
  );
}
