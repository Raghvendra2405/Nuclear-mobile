import { z } from 'zod';

// HTTP client for the auth endpoints on nuclear-sync-server. Shares the same
// host/port as the WebSocket sync connection (see src/sync/store.ts) — just
// http(s):// instead of ws(s)://.
const WS_URL = process.env.EXPO_PUBLIC_SYNC_SERVER_URL ?? 'ws://localhost:8787';
// `^ws` alone also matches the "ws" prefix of "wss://", turning it into the
// malformed "httpss://" instead of "https://" — matters once the server
// moves off plaintext ws:// and this needs to upgrade to https:// too.
export const HTTP_BASE = WS_URL.replace(/^ws(s?):\/\//, 'http$1://');

const TIMEOUT_MS = 10_000;

const userSchema = z.object({ id: z.string(), username: z.string(), email: z.string() });
const otpSchema = z.object({ otpToken: z.string().min(1) });
const resetRequestSchema = z.object({ otpToken: z.string().min(1).nullable().optional() });
const sessionSchema = z.object({ token: z.string().min(1), user: userSchema });
const errorSchema = z.object({ error: z.string().optional(), code: z.string().optional() });
export type AuthUser = z.infer<typeof userSchema>;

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

function connectionError(err: unknown): NetworkError {
  return new NetworkError(err instanceof Error && err.name === 'AbortError'
    ? 'The request timed out. Try again.' : 'Couldn’t reach the server. Check your connection and try again.');
}

async function post<T>(path: string, body: unknown, schema: z.ZodType<T>, action: string): Promise<T> {
  let res: Response;
  try {
    res = await fetchWithTimeout(`${HTTP_BASE}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch (err) {
    throw connectionError(err);
  }
  const data: unknown = await res.json().catch(() => undefined);
  if (!res.ok) {
    const details = errorSchema.safeParse(data).data;
    if (path === '/auth/forgot-password' &&
      (details?.code === 'ACCOUNT_NOT_FOUND' || (res.status === 404 &&
        /(?:account|user|email).*(?:not found|does not exist|not registered)|no (?:account|user)/i.test(details?.error ?? '')))) {
      return schema.parse({});
    }
    if (res.status === 429) throw new NetworkError('Too many attempts. Wait a moment before trying again.');
    if (res.status >= 500) throw new NetworkError(`Couldn’t ${action} right now. Try again in a moment.`);
    if (res.status === 404) throw new Error(`This server doesn’t support this request. Couldn’t ${action}.`);
    if (path === '/auth/login' && res.status === 401) throw new Error('Email or password is incorrect.');
    throw new Error(details?.error || `Couldn’t ${action}. Check your details and try again.`);
  }
  const payload = schema.safeParse(data);
  if (!payload.success) throw new NetworkError(`Received an unexpected response while trying to ${action}. Try again.`);
  return payload.data;
}

export const register = (username: string, email: string, password: string) =>
  post('/auth/register', { username, email, password }, otpSchema, 'send the verification email');

export const resendOtp = (otpToken: string) =>
  post('/auth/resend-otp', { otpToken }, otpSchema, 'resend the verification code');

export const verifyOtp = (otpToken: string, code: string) =>
  post('/auth/verify-otp', { otpToken, code }, sessionSchema, 'verify the code');

export const login = (email: string, password: string) =>
  post('/auth/login', { email, password }, sessionSchema, 'sign in');

export const forgotPassword = (email: string) =>
  post('/auth/forgot-password', { email }, resetRequestSchema, 'request a password reset');

export const resetPassword = (otpToken: string, code: string, newPassword: string) =>
  post('/auth/reset-password', { otpToken, code, newPassword }, sessionSchema, 'reset your password');

export async function fetchMe(token: string): Promise<AuthUser> {
  let res: Response;
  try {
    res = await fetchWithTimeout(`${HTTP_BASE}/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
  } catch (err) {
    throw connectionError(err);
  }
  if (res.status === 401 || res.status === 403) throw new Error('Your session expired. Sign in again.');
  if (!res.ok) throw new NetworkError('Couldn’t verify your session right now.');
  const payload = z.object({ user: userSchema }).safeParse(await res.json().catch(() => undefined));
  if (!payload.success) throw new NetworkError('Couldn’t read the session response.');
  return payload.data.user;
}
