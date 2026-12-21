const dayMs = 86_400_000;

export function dayNumber(date: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < '0001-01-01') throw new RangeError('Invalid calendar date');
  const time = Date.parse(`${date}T00:00:00Z`);
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== date) throw new RangeError('Invalid calendar date');
  return time / dayMs;
}

export function localDate(day: number): string {
  const date = new Date(day * dayMs).toISOString().slice(0, 10);
  dayNumber(date);
  return date;
}

export function isoWeekday(day: number): number {
  return ((day + 3) % 7 + 7) % 7 + 1;
}

export function utcTime(value: string): number {
  if (!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?Z$/.test(value)) {
    throw new RangeError('Expected a UTC timestamp');
  }
  dayNumber(value.slice(0, 10));
  return Date.parse(value);
}

export function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}
