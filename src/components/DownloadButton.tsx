import { Ionicons } from '@expo/vector-icons';
import type { Track } from '@nuclearplayer/model';
import { FC } from 'react';
import { ActivityIndicator, Pressable } from 'react-native';

import { trackId } from '../playback/mapTrack';
import { useDownloads } from '../stores/downloads';
import { colors } from '../theme';

// Toggles offline download for a track. Shows a spinner while downloading and a
// filled checkmark once available offline (tap again to remove).
export const DownloadButton: FC<{ track: Track; size?: number }> = ({
  track,
  size = 22,
}) => {
  const id = trackId(track);
  const item = useDownloads((s) => s.items[id]);
  const download = useDownloads((s) => s.download);
  const remove = useDownloads((s) => s.remove);

  if (item?.status === 'downloading') {
    return <ActivityIndicator size="small" color={colors.primary} />;
  }

  const done = item?.status === 'done';
  return (
    <Pressable hitSlop={10} onPress={() => (done ? remove(track) : download(track))}>
      <Ionicons
        name={done ? 'checkmark-circle' : 'arrow-down-circle-outline'}
        size={size}
        color={done ? colors.primary : colors.muted}
      />
    </Pressable>
  );
};
