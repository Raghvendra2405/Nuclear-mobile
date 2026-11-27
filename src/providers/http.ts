// Small fetch helpers shared by the on-device metadata providers.

// fetch with a hard timeout so a slow/unreachable upstream fails fast instead of
// hanging (keeps search/metadata snappy). Uses AbortController (supported in RN).
export async function fetchT(
  url: string,
  opts: RequestInit = {},
  ms = 5000,
): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { ...opts, signal: ctrl.signal });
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
