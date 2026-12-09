import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import { fileStorage } from './persist';

// Master "Autoplay" preference, user-visible (see the toggle on the player
// screen). When off, the endless-radio queue refill (service.ts) never runs,
// regardless of what context-based radio mode (queueRegistry.ts) is doing
// internally — this is a hard override, not a replacement for that logic.
type AutoplayState = {
  enabled: boolean;
  toggle: () => void;
};

export const useAutoplay = create<AutoplayState>()(
  persist(
    (set) => ({
      enabled: true,
      toggle: () => set((state) => ({ enabled: !state.enabled })),
    }),
    { name: 'autoplay', storage: createJSONStorage(() => fileStorage) },
  ),
);
