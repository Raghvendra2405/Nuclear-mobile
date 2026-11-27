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

export const useAuth = create<AuthState>()((set) => ({
  status: 'checking',
  user: null,
  token: null,

  restore: async () => {
    const token = await SecureStore.getItemAsync(TOKEN_KEY);
    if (!token) {
      set({ status: 'guest' });
      return;
    }
    const cachedUser = await SecureStore.getItemAsync(USER_KEY);
    try {
      const user = await fetchMe(token);
      await SecureStore.setItemAsync(USER_KEY, JSON.stringify(user));
      set({ status: 'authed', token, user });
    } catch (err) {
      if (err instanceof NetworkError) {
        // Server unreachable, not a rejected session — stay logged in with
        // the last-known profile rather than bouncing the user to login.
        set({
          status: 'authed',
          token,
          user: cachedUser ? (JSON.parse(cachedUser) as AuthUser) : null,
        });
        return;
      }
      // An actual 401/expired-session response — this one really is logged out.
      await clearSession();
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
