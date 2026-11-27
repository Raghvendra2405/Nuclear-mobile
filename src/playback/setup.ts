import TrackPlayer, {
  AppKilledPlaybackBehavior,
  Capability,
  IOSCategory,
  IOSCategoryMode,
} from 'react-native-track-player';

// setupPlayer() must be called exactly once before any other TrackPlayer API.
// React re-renders and Fast Refresh can call this multiple times, so we guard
// with a module-level promise and swallow the "already initialized" error.
let setupPromise: Promise<void> | null = null;

const CAPABILITIES = [
  Capability.Play,
  Capability.Pause,
  Capability.SkipToNext,
  Capability.SkipToPrevious,
  Capability.SeekTo,
  Capability.Stop,
];

async function doSetup(): Promise<void> {
  try {
    await TrackPlayer.setupPlayer({
      autoHandleInterruptions: true,
      iosCategory: IOSCategory.Playback,
      iosCategoryMode: IOSCategoryMode.Default,
    });
  } catch (err) {
    // "player already initialized" is expected on remount — anything else rethrows.
    const message = err instanceof Error ? err.message : String(err);
    if (!message.toLowerCase().includes('already been initialized')) {
      throw err;
    }
  }

  await TrackPlayer.updateOptions({
    android: {
      appKilledPlaybackBehavior:
        AppKilledPlaybackBehavior.StopPlaybackAndRemoveNotification,
    },
    capabilities: CAPABILITIES,
    compactCapabilities: [
      Capability.Play,
      Capability.Pause,
      Capability.SkipToNext,
      Capability.SkipToPrevious,
    ],
    progressUpdateEventInterval: 1,
  });
}

export function setupPlayer(): Promise<void> {
  if (!setupPromise) {
    setupPromise = doSetup().catch((err) => {
      // Allow a later retry if setup genuinely failed.
      setupPromise = null;
      throw err;
    });
  }
  return setupPromise;
}
