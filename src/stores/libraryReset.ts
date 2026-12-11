import * as FileSystem from 'expo-file-system/legacy';
import TrackPlayer from 'react-native-track-player';

import { useDownloads } from './downloads';
import { useFavorites } from './favorites';
import { useNowPlaying } from './nowPlaying';
import { DOWNLOADS_DIR } from './persist';
import { usePlaylists } from './playlists';
import { useRecentlyPlayed } from './recentlyPlayed';
import { useSearchHistory } from './searchHistory';

// Playlists/favorites/downloads/history/search history are all plain
// on-device storage with no account scoping of their own — a second person
// signing into the same device would otherwise inherit whatever the previous
// account left behind, and playback would keep going right through the
// logout. Called once on every logout so each sign-in starts from a clean
// slate.
export async function clearLocalLibrary(): Promise<void> {
  await TrackPlayer.reset().catch(() => {});
  useNowPlaying.getState().set(null);
  useNowPlaying.getState().setLoading(false);

  useRecentlyPlayed.getState().clear();
  useFavorites.setState({ tracks: [] });
  usePlaylists.setState({ playlists: [] });
  useSearchHistory.getState().clear();
  useDownloads.setState({ items: {} });

  // The stores above only hold metadata/pointers — the downloaded audio
  // files themselves live on disk under DOWNLOADS_DIR and need deleting
  // separately. Recreated on demand by the next download.
  await FileSystem.deleteAsync(DOWNLOADS_DIR, { idempotent: true }).catch(() => {});
}
