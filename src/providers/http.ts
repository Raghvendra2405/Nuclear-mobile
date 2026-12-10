// Small fetch helpers shared by the on-device metadata providers.

// 5s was tuned for a good connection and killed requests that would have
// succeeded in 6-8s on a slow/congested one (2G, weak signal, crowded wifi) —
// "low internet" shouldn't mean "fails outright," just "takes longer."
const DEFAULT_TIMEOUT_MS = 12_000;
const RETRY_DELAY_MS = 500;

// fetch with a hard timeout so a genuinely unreachable upstream still fails
// eventually instead of hanging forever, plus one retry on a transient
// failure (dropped packet, brief signal loss) — common on a weak connection,
// where the same request often just succeeds on a second attempt.
export async function fetchT(
  url: string,
  opts: RequestInit = {},
  ms = DEFAULT_TIMEOUT_MS,
  retries = 1,
): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { ...opts, signal: ctrl.signal });
  } catch (err) {
    if (retries > 0) {
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
      return fetchT(url, opts, ms, retries - 1);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

// Build a query string manually (RN/Hermes lacks a reliable URLSearchParams).
export const qs = (
  params: Record<string, string | number | boolean | undefined>,
): string =>
  Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join('&');
