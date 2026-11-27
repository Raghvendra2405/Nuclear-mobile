// Small formatting helpers shared across screens.

export const formatDuration = (durationMs?: number): string => {
  if (!durationMs) {
    return '--:--';
  }
  const totalSeconds = Math.floor(durationMs / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
};

// Time-of-day greeting for the dashboard header.
export const greeting = (date = new Date()): string => {
  const hour = date.getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
};
