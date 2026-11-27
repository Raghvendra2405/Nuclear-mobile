// HTTP client for the auth endpoints on nuclear-sync-server. Shares the same
// host/port as the WebSocket sync connection (see src/sync/store.ts) — just
// http(s):// instead of ws(s)://.
const WS_URL = process.env.EXPO_PUBLIC_SYNC_SERVER_URL ?? 'ws://localhost:8787';
const HTTP_BASE = WS_URL.replace(/^ws/, 'http');

export type AuthUser = { id: string; username: string; email: string };

// Thrown when the server couldn't be reached at all (no response, not even
// an error one) — distinct from the server actively rejecting a request
// (bad password, expired session). Callers use this to tell "offline" apart
// from "actually logged out".
export class NetworkError extends Error {}

async function post<T>(path: string, body: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${HTTP_BASE}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    throw new NetworkError('Could not reach the server.');
  }
  const data = await res.json();
  if (!res.ok) {throw new Error(data?.error ?? 'Something went wrong.');}
  return data as T;
}

export const register = (username: string, email: string, password: string) =>
  post<{ otpToken: string }>('/auth/register', { username, email, password });

export const resendOtp = (otpToken: string) =>
  post<{ otpToken: string }>('/auth/resend-otp', { otpToken });

export const verifyOtp = (otpToken: string, code: string) =>
  post<{ token: string; user: AuthUser }>('/auth/verify-otp', { otpToken, code });

export const login = (email: string, password: string) =>
  post<{ token: string; user: AuthUser }>('/auth/login', { email, password });

export async function fetchMe(token: string): Promise<AuthUser> {
  let res: Response;
  try {
    res = await fetch(`${HTTP_BASE}/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
  } catch {
    throw new NetworkError('Could not reach the server.');
  }
  const data = await res.json();
  if (!res.ok) {throw new Error(data?.error ?? 'Session expired');}
  return data.user as AuthUser;
}
