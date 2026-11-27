import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { type Href, useRouter } from 'expo-router';
import { ComponentProps } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useAuth } from '../../src/auth/store';
import { colors } from '../../src/theme';

type Row = {
  icon: ComponentProps<typeof Ionicons>['name'];
  label: string;
  href: Href;
};

export default function SettingsScreen() {
  const insets = useSafeAreaInsets();
  const { t } = useTranslation('navigation');
  const router = useRouter();
  const user = useAuth((s) => s.user);
  const logout = useAuth((s) => s.logout);

  const rows: Row[] = [
    { icon: 'server-outline', label: t('sources'), href: '/sources' },
    { icon: 'heart-outline', label: t('favoriteArtists'), href: '/favorite-artists' },
    { icon: 'list-outline', label: t('playlists'), href: '/playlists' },
    { icon: 'download-outline', label: 'Downloads', href: '/downloads' },
    { icon: 'time-outline', label: t('history'), href: '/history' },
    { icon: 'people-outline', label: 'Listening Party', href: '/sync-room' },
  ];

  return (
    <View
      className="flex-1 bg-background px-5"
      style={{ paddingTop: insets.top + 12 }}
    >
      <Text className="mb-4 text-3xl font-bold text-foreground">
        {t('sources')}
      </Text>
      <ScrollView showsVerticalScrollIndicator={false}>
        <View className="overflow-hidden rounded-2xl bg-surface">
          {rows.map((row, index) => (
            <Pressable
              key={row.label}
              onPress={() => router.push(row.href)}
              className={`flex-row items-center gap-4 px-4 py-4 active:bg-surfaceElevated ${
                index < rows.length - 1 ? 'border-b border-border' : ''
              }`}
            >
              <Ionicons name={row.icon} size={22} color={colors.primary} />
              <Text className="flex-1 text-base text-foreground">{row.label}</Text>
              <Ionicons name="chevron-forward" size={18} color={colors.muted} />
            </Pressable>
          ))}
        </View>

        <View className="mt-6 overflow-hidden rounded-2xl bg-surface">
          <Pressable
            onPress={logout}
            className="flex-row items-center gap-4 px-4 py-4 active:bg-surfaceElevated"
          >
            <Ionicons name="log-out-outline" size={22} color={colors.accent} />
            <Text className="flex-1 text-base text-foreground">
              Log out{user ? ` (${user.username})` : ''}
            </Text>
          </Pressable>
        </View>
      </ScrollView>
    </View>
  );
}
