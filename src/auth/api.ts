// HTTP client for the auth endpoints on nuclear-sync-server. Shares the same
// host/port as the WebSocket sync connection (see src/sync/store.ts) — just
// http(s):// instead of ws(s)://.
const WS_URL = process.env.EXPO_PUBLIC_SYNC_SERVER_URL ?? 'ws://localhost:8787';
export const HTTP_BASE = WS_URL.replace(/^ws/, 'http');

const TIMEOUT_MS = 10_000;

export type AuthUser = { id: string; username: string; email: string };

// Thrown when the server couldn't be reached at all (no response, not even
// an error one) — distinct from the server actively rejecting a request
// (bad password, expired session). Callers use this to tell "offline" apart
// from "actually logged out".
export class NetworkError extends Error {}

// A bare `fetch` with no deadline can hang indefinitely against a slow/stuck
// server — this is on the app's one gating path (auth restore blocks every
// screen), so a hang here means the whole app is stuck.
async function fetchWithTimeout(url: string, opts: RequestInit = {}): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    return await fetch(url, { ...opts, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function post<T>(path: string, body: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetchWithTimeout(`${HTTP_BASE}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    throw new NetworkError('Could not reach the server.');
  }
  // A 5xx is the server's own outage, not a rejection of this request (bad
  // password, invalid input) — treat it like unreachable so callers that
  // distinguish NetworkError from a real rejection (restore()'s "stay logged
  // in offline" path) handle it the same way, instead of e.g. signing the
  // user out because the server happened to be temporarily overloaded.
  if (res.status >= 500) {throw new NetworkError('Server is temporarily unavailable.');}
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
    res = await fetchWithTimeout(`${HTTP_BASE}/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
  } catch {
    throw new NetworkError('Could not reach the server.');
  }
  if (res.status >= 500) {throw new NetworkError('Server is temporarily unavailable.');}
  const data = await res.json();
  if (!res.ok) {throw new Error(data?.error ?? 'Session expired');}
  return data.user as AuthUser;
}
