import { create } from 'zustand';

// ToastAndroid.show() is a silent no-op on iOS — every call site using it
// (queue/room action feedback, the "leave the party to play something else"
// notice) was invisible on iOS. This is a minimal cross-platform
// replacement: a single current message plus a token to distinguish repeat
// calls with the same text, consumed by <ToastHost/> (mounted once at the
// app root).
type ToastState = {
  message: string | null;
  token: number;
  show: (message: string) => void;
};

export const useToast = create<ToastState>((set) => ({
  message: null,
  token: 0,
  show: (message) => set((s) => ({ message, token: s.token + 1 })),
}));

export const showToast = (message: string): void => useToast.getState().show(message);
