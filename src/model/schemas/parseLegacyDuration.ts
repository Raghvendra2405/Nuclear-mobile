const DURATION_RE = /^(?:(\d+):)?(\d+):(\d\d)$|^(\d+(?:\.\d+)?)$/;

// Supports formats used by old Nuclear.
// Examples: 3:15, 03:15, 1:02:03
export const parseLegacyDuration = (value: string): number => {
  const match = DURATION_RE.exec(value);
  if (!match) {
    return NaN;
  }
  const [, hh, mm, ss, plain] = match;
  if (plain !== undefined) {
    return Number(plain);
  }
  // Minutes-within-an-hour must be <60 for H:MM:SS form, but plain MM:SS has
  // no such bound — a 67-minute track can legitimately be written "67:32".
  if (Number(ss) >= 60 || (hh !== undefined && Number(mm) >= 60)) {
    return NaN;
  }
  return (Number(hh) || 0) * 3600 + Number(mm) * 60 + Number(ss);
};
