import { Ionicons } from '@expo/vector-icons';
import { ComponentProps, FC } from 'react';
import { Text, View } from 'react-native';

import { colors } from '../theme';

type EmptyStateProps = {
  icon: ComponentProps<typeof Ionicons>['name'];
  title: string;
  subtitle?: string;
};

export const EmptyState: FC<EmptyStateProps> = ({ icon, title, subtitle }) => (
  <View className="items-center px-8 py-16">
    <Ionicons name={icon} size={48} color={colors.border} />
    <Text className="mt-4 text-center text-base font-medium text-foreground">
      {title}
    </Text>
    {!!subtitle && (
      <Text className="mt-1 text-center text-sm text-muted">{subtitle}</Text>
    )}
  </View>
);
