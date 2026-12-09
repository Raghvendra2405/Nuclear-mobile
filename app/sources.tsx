import { Ionicons } from '@expo/vector-icons';
import { ComponentProps } from 'react';
import { ScrollView, Text, View } from 'react-native';

import { ScreenHeader } from '../src/components/ScreenHeader';
import { colors } from '../src/theme';

type Source = {
  icon: ComponentProps<typeof Ionicons>['name'];
  title: string;
  note: string;
  value: string;
};

const SOURCES: Source[] = [
  { icon: 'search', title: 'Metadata', note: 'Search, artists, albums', value: 'iTunes' },
  {
    icon: 'musical-notes',
    title: 'Streaming',
    note: 'Resolved on-device',
    value: 'YouTube (NewPipeExtractor / youtubei.js)',
  },
];

export default function SourcesScreen() {
  return (
    <View className="flex-1 bg-background">
      <ScreenHeader title="Sources" />
      <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 32 }}>
        <Text className="mb-4 text-sm text-muted">
          Browsing and streaming both happen on this device — nothing routes
          through a Nuclear backend server. Choosing between providers per
          region is coming soon.
        </Text>
        <View className="overflow-hidden rounded-2xl bg-surface">
          {SOURCES.map((s, i) => (
            <View
              key={s.title}
              className={`flex-row items-center gap-4 px-4 py-4 ${
                i < SOURCES.length - 1 ? 'border-b border-border' : ''
              }`}
            >
              <Ionicons name={s.icon} size={22} color={colors.primary} />
              <View className="flex-1">
                <Text className="text-base font-semibold text-foreground">
                  {s.title}
                </Text>
                <Text className="text-sm text-muted">{s.note}</Text>
              </View>
              <Text className="text-sm text-foreground">{s.value}</Text>
            </View>
          ))}
        </View>
      </ScrollView>
    </View>
  );
}
