import 'react-native-gesture-handler';
import '../global.css';
import '../src/i18n';

import { Stack, type ErrorBoundaryProps } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { startActivityReporting } from '../src/analytics/activity';
import { AuthFlow } from '../src/auth/AuthFlow';
import { useAuth } from '../src/auth/store';
import { ToastHost } from '../src/components/ToastHost';
import { setupPlayer } from '../src/playback/setup';
import { clearLocalLibrary } from '../src/stores/libraryReset';
import { startSyncDriver } from '../src/sync/driver';
import { useSyncRoom } from '../src/sync/store';
import { colors } from '../src/theme';

export const unstable_settings = { initialRouteName: '(tabs)' };

export function ErrorBoundary({ retry }: ErrorBoundaryProps) {
  return (
    <View className="flex-1 items-center justify-center gap-4 bg-background px-6">
      <Text className="text-center text-lg font-semibold text-foreground">This screen couldn’t load.</Text>
      <Pressable accessibilityRole="button" onPress={() => void retry().catch(() => {})}>
        <Text className="font-semibold text-primary">Try again</Text>
      </Pressable>
    </View>
  );
}

export default function RootLayout() {
  const status = useAuth((s) => s.status);

  useEffect(() => {
    // Initialize the playback engine once, as early as the UI mounts.
    setupPlayer().catch(() => {});
    // Cheap no-op subscription until a listening-party room is actually
    // joined — started unconditionally here so it's ready the moment one is.
    startSyncDriver();
    useAuth.getState().restore();

    // Logging out clears the session but previously left the room socket and
    // room state untouched — a subsequent login on the same device could
    // inherit the previous account's active listening-party identity.
    // Handled here rather than inside the auth store itself: sync/store.ts
    // already imports useAuth, so importing useSyncRoom the other way
    // around would be a circular import.
    const unsubAuth = useAuth.subscribe((state, prev) => {
      if (prev.status === 'authed' && state.status === 'guest') {
        useSyncRoom.getState().leaveRoom();
        // Local playlists/favorites/downloads/history/search-history and
        // in-progress playback are account-independent storage — without
        // this, a different person signing in on the same device would see
        // (and keep hearing) whatever the previous account left behind.
        clearLocalLibrary().catch(() => {});
      }
    });

    const stopActivityReporting = startActivityReporting();
    return () => {
      unsubAuth();
      stopActivityReporting();
    };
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
      <ToastHost />
    </SafeAreaProvider>
  );
}
