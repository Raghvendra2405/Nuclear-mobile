import * as SecureStore from 'expo-secure-store';
import { create } from 'zustand';

import { fetchMe, login as apiLogin, NetworkError, type AuthUser } from './api';

const TOKEN_KEY = 'nuclear_auth_token';
const USER_KEY = 'nuclear_auth_user'; // cached alongside the token so a
// network failure on restore can still show "logged in as X" offline,
// instead of either blocking the whole app or showing a blank username.

type AuthStatus = 'checking' | 'authed' | 'guest';

type AuthState = {
  status: AuthStatus;
  user: AuthUser | null;
  token: string | null;
  // Called once at app start: restore + validate a stored session token.
  restore: () => Promise<void>;
  setSession: (token: string, user: AuthUser) => Promise<void>;
  loginWithPassword: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
};

async function persistSession(token: string, user: AuthUser): Promise<void> {
  await SecureStore.setItemAsync(TOKEN_KEY, token);
  await SecureStore.setItemAsync(USER_KEY, JSON.stringify(user));
}

async function clearSession(): Promise<void> {
  await SecureStore.deleteItemAsync(TOKEN_KEY);
  await SecureStore.deleteItemAsync(USER_KEY);
}

function safeParseUser(json: string): AuthUser | null {
  try {
    return JSON.parse(json) as AuthUser;
  } catch {
    return null;
  }
}

export const useAuth = create<AuthState>()((set) => ({
  status: 'checking',
  user: null,
  token: null,

  restore: async () => {
    try {
      const token = await SecureStore.getItemAsync(TOKEN_KEY);
      if (!token) {
        set({ status: 'guest' });
        return;
      }
      const cachedUser = await SecureStore.getItemAsync(USER_KEY).catch(() => null);
      try {
        const user = await fetchMe(token);
        await SecureStore.setItemAsync(USER_KEY, JSON.stringify(user)).catch(() => {});
        set({ status: 'authed', token, user });
      } catch (err) {
        if (err instanceof NetworkError) {
          // Server unreachable, not a rejected session — stay logged in with
          // the last-known profile rather than bouncing the user to login,
          // but only if we actually have one: 'authed' with a null user
          // breaks every other path's "authed implies a real user" invariant.
          const user = cachedUser ? safeParseUser(cachedUser) : null;
          if (!user) {
            set({ status: 'guest', token: null, user: null });
            return;
          }
          set({ status: 'authed', token, user });
          return;
        }
        // An actual 401/expired-session response — this one really is logged out.
        await clearSession().catch(() => {});
        set({ status: 'guest', token: null, user: null });
      }
    } catch {
      // SecureStore itself failed (e.g. Keychain briefly inaccessible right
      // after a device restart) — fail safe to guest instead of leaving
      // status stuck at 'checking' forever (the root layout blocks the
      // entire app on an unresolved 'checking' status).
      set({ status: 'guest', token: null, user: null });
    }
  },

  setSession: async (token, user) => {
    await persistSession(token, user);
    set({ status: 'authed', token, user });
  },

  loginWithPassword: async (email, password) => {
    const { token, user } = await apiLogin(email, password);
    await persistSession(token, user);
    set({ status: 'authed', token, user });
  },

  logout: async () => {
    await clearSession();
    set({ status: 'guest', token: null, user: null });
  },
}));
