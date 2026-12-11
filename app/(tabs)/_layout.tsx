import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { Tabs } from 'expo-router';
import type { BottomTabBarProps } from 'expo-router/tabs';
import { ComponentProps, FC } from 'react';
import { Pressable, Text, View } from 'react-native';

import { MiniPlayer } from '../../src/components/MiniPlayer';
import { colors } from '../../src/theme';

type IoniconName = ComponentProps<typeof Ionicons>['name'];

// Self-built tab bar driven only by the plain props expo-router's Tabs
// passes in. Its shape here is expo-router's own (state/descriptors/emitter/
// navigateToTab/insets), not react-navigation's public BottomTabBar, which
// expects a context (theme, linking, ...) this render-prop path doesn't
// actually carry, throwing at runtime.
const CustomTabBar: FC<BottomTabBarProps> = ({ state, descriptors, emitter, navigateToTab, insets }) => {
  return (
    <View
      style={{
        flexDirection: 'row',
        backgroundColor: colors.surface,
        borderTopWidth: 1,
        borderTopColor: colors.border,
        paddingBottom: insets.bottom,
      }}
    >
      {state.routes.map((route, index) => {
        const { options } = descriptors[route.key];
        const focused = state.index === index;
        const color = focused ? colors.primary : colors.muted;
        const label = options.title ?? route.name;

        const onPress = () => {
          const event = emitter.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
          if (!focused && !event.defaultPrevented) {
            navigateToTab(route.key);
          }
        };

        return (
          <Pressable
            key={route.key}
            onPress={onPress}
            style={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 8, gap: 2 }}
          >
            {options.tabBarIcon?.({ focused, color, size: 22 })}
            <Text style={{ color, fontSize: 11 }}>{label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
};

export default function TabsLayout() {
  const { t } = useTranslation('navigation');

  // Props typed loosely: React Navigation's internal ColorValue type (string |
  // number | OpaqueColorValue, version-dependent) isn't worth chasing exactly
  // here — Ionicons accepts the same broad color type Navigation passes in.
  const icon = (name: IoniconName) => {
    const TabIcon = ({ color, size }: { focused: boolean; color: unknown; size: number }) => (
      <Ionicons name={name} color={color as string} size={size} />
    );
    TabIcon.displayName = `TabIcon(${name})`;
    return TabIcon;
  };

  return (
    <Tabs
      tabBar={(props) => (
        <View>
          <MiniPlayer />
          <CustomTabBar {...props} />
        </View>
      )}
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.muted,
        tabBarStyle: {
          backgroundColor: colors.surface,
          borderTopColor: colors.border,
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{ title: t('dashboard'), tabBarIcon: icon('home') }}
      />
      <Tabs.Screen
        name="search"
        options={{ title: t('explore'), tabBarIcon: icon('search') }}
      />
      <Tabs.Screen
        name="library"
        options={{ title: t('collection'), tabBarIcon: icon('library') }}
      />
      <Tabs.Screen
        name="settings"
        options={{ title: t('sources'), tabBarIcon: icon('settings') }}
      />
    </Tabs>
  );
}
