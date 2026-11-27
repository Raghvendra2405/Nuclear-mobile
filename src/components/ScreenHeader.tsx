import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { FC, ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { colors } from '../theme';

// Consistent header for pushed (non-tab) screens: back button + title + optional
// trailing action.
export const ScreenHeader: FC<{ title: string; right?: ReactNode }> = ({
  title,
  right,
}) => {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  return (
    <View
      style={{ paddingTop: insets.top + 8 }}
      className="flex-row items-center gap-3 px-5 pb-3"
    >
      <Pressable hitSlop={12} onPress={() => router.back()}>
        <Ionicons name="chevron-back" size={26} color={colors.foreground} />
      </Pressable>
      <Text className="flex-1 text-2xl font-bold text-foreground" numberOfLines={1}>
        {title}
      </Text>
      {right}
    </View>
  );
};
