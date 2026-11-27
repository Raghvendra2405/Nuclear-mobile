/* eslint-disable @typescript-eslint/no-require-imports -- Metro loads this
   file directly via Node's CommonJS loader, before any transpilation. */
const { getDefaultConfig } = require('expo/metro-config');
const { withNativeWind } = require('nativewind/metro');
const path = require('path');

const config = getDefaultConfig(__dirname);

// @nuclearplayer/model isn't an installed package here — it's a local copy
// of the shared model types under src/model, aliased so files ported from
// the original mobile app don't need every import line rewritten.
config.resolver.extraNodeModules = {
  '@nuclearplayer/model': path.resolve(__dirname, 'src/model'),
};

module.exports = withNativeWind(config, { input: './global.css' });
