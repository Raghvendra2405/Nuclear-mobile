// Custom entry point. react-native-track-player's headless playback service
// must be registered before the root component is registered with AppRegistry,
// so we register it here and then hand off to expo-router's entry via require()
// (require executes after the static imports + the registration statement,
// guaranteeing correct ordering — a static `import` would be hoisted and run
// too early).
import 'react-native-gesture-handler';
import TrackPlayer from 'react-native-track-player';

import { PlaybackService } from './src/playback/service';

TrackPlayer.registerPlaybackService(() => PlaybackService);

require('expo-router/entry');
