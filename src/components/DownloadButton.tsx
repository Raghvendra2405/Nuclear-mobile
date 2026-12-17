import { Ionicons } from '@expo/vector-icons';
import type { Track } from '@nuclearplayer/model';
import { FC } from 'react';
import { Pressable, View } from 'react-native';

import { trackId } from '../playback/mapTrack';
import { isDownloadBusy, isDownloaded, useDownloads } from '../stores/downloads';
import { showToast } from '../stores/toast';
import { colors } from '../theme';

// Controls an active download and removes the offline copy once it is saved.
export const DownloadButton: FC<{ track: Track; size?: number }> = ({
  track,
  size = 22,
}) => {
  const id = trackId(track);
  const item = useDownloads((s) => s.items[id]);
  const download = useDownloads((s) => s.download);
  const remove = useDownloads((s) => s.remove);
  const pause = useDownloads((s) => s.pause);
  const stop = useDownloads((s) => s.stop);

  const start = async () => {
    if (await download(track)) return;
    const error = useDownloads.getState().items[id]?.error;
    if (error) showToast(error);
  };

  if (isDownloadBusy(item) || item?.status === 'paused') {
    const paused = item?.status === 'paused';
    return (
      <View className="flex-row items-center gap-3">
        <Pressable hitSlop={5} accessibilityRole="button" accessibilityLabel={`${paused ? 'Resume' : 'Pause'} download for ${track.title}`}
          onPress={paused ? start : () => pause([track])}>
          <Ionicons name={paused ? 'play-outline' : 'pause-outline'} size={size} color={colors.primary} />
        </Pressable>
        <Pressable hitSlop={5} accessibilityRole="button" accessibilityLabel={`Stop download for ${track.title}`}
          onPress={() => stop([track])}>
          <Ionicons name="stop-outline" size={size} color={colors.muted} />
        </Pressable>
      </View>
    );
  }

  const done = isDownloaded(item);
  return (
    <Pressable
      hitSlop={10}
      accessibilityRole="button"
      accessibilityLabel={done ? `Remove download for ${track.title}` : `Download ${track.title}`}
      onPress={async () => {
        if (done) {
          await remove(track);
        } else {
          await start();
        }
      }}
    >
      <Ionicons
        name={done ? 'checkmark-circle' : 'arrow-down-circle-outline'}
        size={size}
        color={done ? colors.primary : colors.muted}
      />
    </Pressable>
  );
};
