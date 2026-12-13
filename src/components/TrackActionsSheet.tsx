import { Ionicons } from '@expo/vector-icons';
import type { Track } from '@nuclearplayer/model';
import { FC } from 'react';
import { Modal, Pressable, Text, View } from 'react-native';

import { colors } from '../theme';

type Action = {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
};

type Props = {
  visible: boolean;
  track: Track | null;
  onClose: () => void;
  onAddToQueue: () => void;
  onAddToPlaylist: () => void;
  onRemoveFromPlaylist?: () => void;
  isFavorite: boolean;
  onToggleFavorite: () => void;
};

// Themed bottom sheet for per-track actions — RN's built-in Alert renders as
// a plain system dialog that can't be restyled and clashed badly with the
// app's dark/purple theme, so this replaces it.
export const TrackActionsSheet: FC<Props> = ({
  visible,
  track,
  onClose,
  onAddToQueue,
  onAddToPlaylist,
  onRemoveFromPlaylist,
  isFavorite,
  onToggleFavorite,
}) => {
  if (!track) {return null;}

  // Favoriting was previously only reachable from the full Player screen —
  // every other per-track action (queue, playlist, download) is available
  // straight from any list, so favorite belongs here too for the same reason.
  const actions: Action[] = [
    {
      icon: isFavorite ? 'heart' : 'heart-outline',
      label: isFavorite ? 'Remove from Favorites' : 'Add to Favorites',
      onPress: onToggleFavorite,
    },
    { icon: 'add-circle-outline', label: 'Add to Queue', onPress: onAddToQueue },
    { icon: 'list-circle-outline', label: 'Add to Playlist', onPress: onAddToPlaylist },
  ];
  if (onRemoveFromPlaylist) {
    actions.push({
      icon: 'remove-circle-outline',
      label: 'Remove from this playlist',
      onPress: onRemoveFromPlaylist,
    });
  }

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable className="flex-1 justify-end bg-black/60" onPress={onClose}>
        <Pressable className="rounded-t-3xl bg-surface px-5 pb-8 pt-4">
          <View className="mb-3 self-center h-1 w-10 rounded-full bg-border" />
          <Text className="mb-3 text-lg font-bold text-foreground" numberOfLines={1}>
            {track.title}
          </Text>

          {actions.map((action) => (
            <Pressable
              key={action.label}
              accessibilityRole="button"
              onPress={() => {
                onClose();
                action.onPress();
              }}
              className="flex-row items-center gap-3 py-3 active:opacity-70"
            >
              <Ionicons name={action.icon} size={22} color={colors.primary} />
              <Text className="text-base font-medium text-foreground">{action.label}</Text>
            </Pressable>
          ))}

          <Pressable onPress={onClose} className="mt-2 items-center py-3 active:opacity-70">
            <Text className="text-base font-semibold text-muted">Cancel</Text>
          </Pressable>
        </Pressable>
      </Pressable>
    </Modal>
  );
};
