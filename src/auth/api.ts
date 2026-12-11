// HTTP client for the auth endpoints on nuclear-sync-server. Shares the same
// host/port as the WebSocket sync connection (see src/sync/store.ts) — just
// http(s):// instead of ws(s)://.
const WS_URL = process.env.EXPO_PUBLIC_SYNC_SERVER_URL ?? 'ws://localhost:8787';
// `^ws` alone also matches the "ws" prefix of "wss://", turning it into the
// malformed "httpss://" instead of "https://" — matters once the server
// moves off plaintext ws:// and this needs to upgrade to https:// too.
export const HTTP_BASE = WS_URL.replace(/^ws(s?):\/\//, 'http$1://');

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
  // user out because the server happened to be temporarily overloaded. A 429
  // (rate-limited) is the same story — transient, not a verdict on this
  // session — and without this, restore() hitting a rate limit on /auth/me
  // would wipe a perfectly valid stored session and bounce the user to login.
  if (res.status >= 500 || res.status === 429) {throw new NetworkError('Server is temporarily unavailable.');}
  let data: { error?: string } | undefined;
  try {
    data = await res.json();
  } catch {
    // A non-JSON body (an HTML error page from a reverse proxy, a 404 for a
    // route that isn't actually deployed yet, etc.) previously surfaced as a
    // raw "JSON Parse error: ..." straight to the user instead of a readable
    // message.
    throw new Error('Something went wrong. Try again.');
  }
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

export const forgotPassword = (email: string) =>
  post<{ otpToken: string }>('/auth/forgot-password', { email });

export const resetPassword = (otpToken: string, code: string, newPassword: string) =>
  post<{ token: string; user: AuthUser }>('/auth/reset-password', { otpToken, code, newPassword });

export async function fetchMe(token: string): Promise<AuthUser> {
  let res: Response;
  try {
    res = await fetchWithTimeout(`${HTTP_BASE}/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
  } catch {
    throw new NetworkError('Could not reach the server.');
  }
  if (res.status >= 500 || res.status === 429) {throw new NetworkError('Server is temporarily unavailable.');}
  let data: { user?: AuthUser; error?: string };
  try {
    data = await res.json();
  } catch {
    // Same non-JSON-body concern as post() above — this specifically feeds
    // restore()'s "stay logged in offline" decision, so treat it as
    // unreachable/misbehaving rather than a real session rejection.
    throw new NetworkError('Server is temporarily unavailable.');
  }
  if (!res.ok) {throw new Error(data?.error ?? 'Session expired');}
  return data.user as AuthUser;
}
