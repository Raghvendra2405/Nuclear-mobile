import { useWindowDimensions } from 'react-native';

// Horizontal card grids (dashboard sections, artist albums) used one fixed
// size (144px) regardless of device — tiny and wasteful on a tablet-width
// screen, borderline cramped on the smallest phones. Scaling to a fraction
// of the screen width instead keeps a similar number of cards "in view" on
// any device, clamped so it never gets absurdly large on a big tablet or
// uncomfortably small on a tiny phone.
const CARD_FRACTION = 0.34;
const MIN_CARD = 120;
const MAX_CARD = 170;

export function useCardSize(): number {
  const { width } = useWindowDimensions();
  return Math.round(Math.min(MAX_CARD, Math.max(MIN_CARD, width * CARD_FRACTION)));
}

// Hero artwork (album/playlist cover, artist avatar) — a fixed size looks
// disproportionately small centered on a tablet-width screen. Scales with
// width, capped so it doesn't dominate the screen on very large devices.
const HERO_FRACTION = 0.42;
const MIN_HERO = 160;
const MAX_HERO = 280;

export function useHeroArtSize(): number {
  const { width } = useWindowDimensions();
  return Math.round(Math.min(MAX_HERO, Math.max(MIN_HERO, width * HERO_FRACTION)));
}
