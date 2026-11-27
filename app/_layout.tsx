import 'react-native-gesture-handler';
import '../global.css';
import '../src/i18n';

import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { AuthFlow } from '../src/auth/AuthFlow';
import { useAuth } from '../src/auth/store';
import { setupPlayer } from '../src/playback/setup';
import { startSyncDriver } from '../src/sync/driver';
import { colors } from '../src/theme';

export default function RootLayout() {
  const status = useAuth((s) => s.status);

  useEffect(() => {
    // Initialize the playback engine once, as early as the UI mounts.
    setupPlayer().catch(() => {});
    // Cheap no-op subscription until a listening-party room is actually
    // joined — started unconditionally here so it's ready the moment one is.
    startSyncDriver();
    useAuth.getState().restore();
  }, []);

  // Every feature in this app requires a verified account. Gated at the
  // root, not per-screen: while unauthenticated, AuthFlow is the *entire*
  // rendered tree below — a plain state machine, not expo-router screens
  // (see AuthFlow's own comment), so there's no route to slip around it.
  if (status === 'checking') {
    return (
      <View className="flex-1 items-center justify-center bg-background">
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }

  if (status === 'guest') {
    return (
      <SafeAreaProvider>
        <StatusBar style="light" />
        <AuthFlow />
      </SafeAreaProvider>
    );
  }

  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: colors.background },
        }}
      >
        <Stack.Screen name="(tabs)" />
        <Stack.Screen
          name="player"
          options={{ presentation: 'modal', animation: 'slide_from_bottom' }}
        />
        <Stack.Screen
          name="add-to-playlist"
          options={{ presentation: 'modal', animation: 'slide_from_bottom' }}
        />
        <Stack.Screen
          name="lyrics"
          options={{ presentation: 'modal', animation: 'slide_from_bottom' }}
        />
        <Stack.Screen
          name="queue"
          options={{ presentation: 'modal', animation: 'slide_from_bottom' }}
        />
        <Stack.Screen
          name="sync-room"
          options={{ presentation: 'modal', animation: 'slide_from_bottom' }}
        />
      </Stack>
    </SafeAreaProvider>
  );
}
