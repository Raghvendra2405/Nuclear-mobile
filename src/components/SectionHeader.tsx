import { FC, ReactNode } from 'react';
import { Text, View } from 'react-native';

type SectionHeaderProps = {
  title: string;
  action?: ReactNode;
};

export const SectionHeader: FC<SectionHeaderProps> = ({ title, action }) => (
  <View className="mb-2 flex-row items-center justify-between">
    <Text className="text-xl font-bold text-foreground">{title}</Text>
    {action}
  </View>
);
