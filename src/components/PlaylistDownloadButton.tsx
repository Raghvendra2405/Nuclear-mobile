import { Ionicons } from '@expo/vector-icons';
import type { Track } from '@nuclearplayer/model';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';

import { trackId } from '../playback/mapTrack';
import { isDownloadBusy, isDownloaded, useDownloads } from '../stores/downloads';
import { showToast } from '../stores/toast';
import { colors } from '../theme';

export function PlaylistDownloadButton({ tracks }: { tracks: Track[] }) {
  const items = useDownloads((state) => state.items);
  const download = useDownloads((state) => state.download);
  const pause = useDownloads((state) => state.pause);
  const stop = useDownloads((state) => state.stop);
  if (!tracks.length) return null;

  const entries = tracks.map((track) => items[trackId(track)]);
  const ready = entries.filter(isDownloaded).length;
  const busy = entries.some(isDownloadBusy);
  const paused = tracks.filter((_, index) => entries[index]?.status === 'paused');
  const complete = ready === tracks.length;
  const label = complete ? 'Available offline' : 'Download playlist';

  async function downloadPlaylist(batch: Track[]) {
    await Promise.all(batch.map(download));
    const current = useDownloads.getState().items;
    const errors = batch.map((track) => current[trackId(track)]?.error).filter(Boolean);
    const failed = errors.length;
    if (failed) {
      showToast(`${failed} ${failed === 1 ? 'song failed' : 'songs failed'}. ${errors[0]}`);
    } else if (tracks.every((track) => isDownloaded(current[trackId(track)]))) {
      showToast('Playlist available offline');
    }
  }

  if (busy || paused.length > 0) return (
    <View className="flex-row flex-wrap items-center gap-3 rounded-2xl bg-surface px-4 py-3">
      {busy && <ActivityIndicator size="small" color={colors.primary} />}
      <Text accessibilityLiveRegion="polite" className="flex-1 font-semibold text-foreground">
        {busy ? 'Downloaded' : 'Paused ·'} {ready} of {tracks.length}
      </Text>
      <Pressable accessibilityRole="button" onPress={busy ? () => pause(tracks) : () => downloadPlaylist(paused)}>
        <Text className="font-semibold text-primary">{busy ? 'Pause' : 'Resume'}</Text>
      </Pressable>
      <Pressable accessibilityRole="button" onPress={() => stop(tracks)}>
        <Text className="font-semibold text-muted">Stop</Text>
      </Pressable>
    </View>
  );

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: complete }}
      disabled={complete}
      onPress={() => downloadPlaylist(tracks)}
      className="flex-row items-center justify-center gap-2 rounded-2xl bg-surface py-3 active:opacity-80"
    >
      <Ionicons name={complete ? 'checkmark-circle' : 'arrow-down-circle-outline'} size={20} color={colors.primary} />
      <Text className="text-base font-semibold text-foreground">{label}</Text>
    </Pressable>
  );
}
