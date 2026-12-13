import { Ionicons } from '@expo/vector-icons';
import type { Track } from '@nuclearplayer/model';
import { ActivityIndicator, Pressable, Text } from 'react-native';

import { trackId } from '../playback/mapTrack';
import { isDownloaded, useDownloads } from '../stores/downloads';
import { showToast } from '../stores/toast';
import { colors } from '../theme';

export function PlaylistDownloadButton({ tracks }: { tracks: Track[] }) {
  const items = useDownloads((state) => state.items);
  const download = useDownloads((state) => state.download);
  if (!tracks.length) return null;

  const entries = tracks.map((track) => items[trackId(track)]);
  const ready = entries.filter(isDownloaded).length;
  const busy = entries.some((item) => item?.status === 'queued' || item?.status === 'downloading');
  const complete = ready === tracks.length;
  const label = complete ? 'Available offline' : busy ? `Downloaded ${ready} of ${tracks.length}` : 'Download playlist';

  async function downloadPlaylist() {
    const results = await Promise.all(tracks.map(download));
    const failed = results.filter((result) => !result).length;
    if (failed) {
      showToast(`Couldn't download ${failed} of ${tracks.length} tracks. Tap Download playlist to retry.`);
    } else {
      showToast('Playlist available offline');
    }
  }

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: busy || complete, busy }}
      accessibilityLiveRegion="polite"
      disabled={busy || complete}
      onPress={downloadPlaylist}
      className="flex-row items-center justify-center gap-2 rounded-2xl bg-surface py-3 active:opacity-80"
    >
      {busy ? (
        <ActivityIndicator size="small" color={colors.primary} />
      ) : (
        <Ionicons name={complete ? 'checkmark-circle' : 'arrow-down-circle-outline'} size={20} color={colors.primary} />
      )}
      <Text className="text-base font-semibold text-foreground">{label}</Text>
    </Pressable>
  );
}
