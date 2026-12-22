const dayMs = 86_400_000;
export const maxHistoryDays = 366;

// Inclusive through the selected day, exclusive of its previous anniversary.
export function historyStart(through: string): string {
  const end = new Date(through + 'T00:00:00Z');
  const start = new Date(end);
  start.setUTCFullYear(end.getUTCFullYear() - 1);
  if (start.getUTCMonth() !== end.getUTCMonth()) start.setUTCDate(0);
  return new Date(start.getTime() + dayMs).toISOString().slice(0, 10);
}

export function workoutCountdown(today: string, upcoming: string): string {
  const days = (Date.parse(upcoming) - Date.parse(today)) / dayMs;
  return days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : `In ${days} days`;
}
