import { useEffect, useState } from 'react';
import { Animated, Platform, StyleSheet, Text, ToastAndroid } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useToast } from '../stores/toast';
import { colors } from '../theme';

const DURATION_MS = 2000;
const FADE_MS = 150;

// Mount once at the app root. Android still gets the native ToastAndroid
// (matches platform convention); iOS gets this small fading pill instead of
// silently nothing.
export function ToastHost() {
  const message = useToast((s) => s.message);
  const token = useToast((s) => s.token);
  const insets = useSafeAreaInsets();
  const [opacity] = useState(() => new Animated.Value(0));
  const [visibleMessage, setVisibleMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!message) {return;}

    if (Platform.OS === 'android') {
      ToastAndroid.show(message, ToastAndroid.SHORT);
      return;
    }

    setVisibleMessage(message);
    Animated.timing(opacity, { toValue: 1, duration: FADE_MS, useNativeDriver: true }).start();
    const timer = setTimeout(() => {
      Animated.timing(opacity, { toValue: 0, duration: FADE_MS, useNativeDriver: true }).start(
        () => setVisibleMessage(null),
      );
    }, DURATION_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  if (Platform.OS === 'android' || !visibleMessage) {return null;}

  return (
    <Animated.View
      pointerEvents="none"
      style={[styles.container, { bottom: insets.bottom + 24, opacity }]}
    >
      <Text style={styles.text} numberOfLines={2}>
        {visibleMessage}
      </Text>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    left: 24,
    right: 24,
    alignItems: 'center',
  },
  text: {
    backgroundColor: colors.surfaceElevated,
    color: colors.foreground,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 12,
    fontSize: 14,
    overflow: 'hidden',
  },
});
