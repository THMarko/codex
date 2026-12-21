import { compareText, dayNumber, utcTime } from './dates';

export type Wellbeing = 'USUAL' | 'TIRED' | 'VERY_FATIGUED' | 'PAIN' | 'ILLNESS';

export type WellnessObservation = {
  day: string;
  knownAt: string;
  measuredAt: string;
  selfReport?: Wellbeing;
  sleepMinutes?: number;
  restingHeartRate?: { bpm: number; method: string };
  unusualConditions?: boolean;
};

export type GuardInput = {
  localToday: string;
  cutoff: string;
  observations?: readonly WellnessObservation[];
  activeRestrictions?: readonly string[];
  sleepTargetMinutes?: number;
  coverageComplete: boolean;
};

export type GuardResult = {
  state: 'STOP_REVIEW' | 'CAUTION' | 'LIMITED_DATA' | 'NO_EXTRA_CAUTION';
  reasons: string[];
  currentSignals: string[];
};

function median(values: number[]): number {
  values.sort((a, b) => a - b);
  const middle = Math.floor(values.length / 2);
  return values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2;
}

export function evaluateRecovery(input: GuardInput): GuardResult {
  const today = dayNumber(input.localToday);
  const cutoff = utcTime(input.cutoff);
  const observed = (input.observations ?? []).map(value => ({
    value, day: dayNumber(value.day), known: utcTime(value.knownAt), measured: utcTime(value.measuredAt),
  })).filter(item => item.day <= today && item.known >= item.measured && item.known <= cutoff);
  const current = observed.filter(item => cutoff - item.measured <= 48 * 60 * 60 * 1000);

  const currentSignals: string[] = [];
  const reasons: string[] = [];
  if (input.activeRestrictions?.length) reasons.push('ACTIVE_RESTRICTION');
  if (current.some(({ value }) => value.selfReport === 'PAIN' || value.selfReport === 'ILLNESS')) reasons.push('PAIN_OR_ILLNESS');
  if (reasons.length) return { state: 'STOP_REVIEW', reasons, currentSignals };

  if (current.some(({ value }) => value.selfReport !== undefined)) currentSignals.push('SELF_REPORT');
  if (current.some(({ value }) => value.selfReport === 'TIRED' || value.selfReport === 'VERY_FATIGUED')) reasons.push('REPORTED_FATIGUE');
  if (current.some(({ value }) => value.unusualConditions === true)) reasons.push('UNUSUAL_CONDITIONS');

  const sleepByDate = new Map<number, number>();
  for (const { day, value } of observed) {
    const minutes = value.sleepMinutes;
    if (minutes === undefined || !Number.isFinite(minutes) || minutes <= 0 || minutes > 1440) continue;
    sleepByDate.set(day, Math.min(minutes, sleepByDate.get(day) ?? minutes));
  }
  if (current.some(({ day, value }) => value.sleepMinutes !== undefined && sleepByDate.get(day) === value.sleepMinutes)) {
    currentSignals.push('SLEEP');
  }
  const target = input.sleepTargetMinutes;
  if (target !== undefined && Number.isFinite(target) && target > 0 && target <= 1440) {
    const shortNights = [...sleepByDate].filter(([day, minutes]) => day >= today - 3 && day < today && target - minutes >= 60);
    if (shortNights.length >= 2) reasons.push('SLEEP_SHORTFALL');
  }

  const hrByMethod = new Map<string, Map<number, number>>();
  for (const { day, value } of observed) {
    const reading = value.restingHeartRate;
    if (!reading?.method || !Number.isFinite(reading.bpm) || reading.bpm <= 0) continue;
    const group = hrByMethod.get(reading.method) ?? new Map<number, number>();
    group.set(day, Math.max(reading.bpm, group.get(day) ?? reading.bpm));
    hrByMethod.set(reading.method, group);
  }
  for (const [method, group] of [...hrByMethod].sort(([a], [b]) => compareText(a, b))) {
    const baseline = [...group].filter(([day]) => day >= today - 30 && day < today - 2).map(([, bpm]) => bpm);
    if (baseline.length < 14) continue;
    const center = median(baseline);
    const limit = center + Math.max(5, 2.5 * median(baseline.map(value => Math.abs(value - center))));
    const fresh = current.filter(({ value }) => value.restingHeartRate?.method === method && Number.isFinite(value.restingHeartRate.bpm) && value.restingHeartRate.bpm > 0);
    if (!fresh.length) continue;
    if (!currentSignals.includes('RESTING_HEART_RATE')) currentSignals.push('RESTING_HEART_RATE');
    if (!reasons.includes('ELEVATED_RESTING_HEART_RATE') && fresh.some(({ value }) => value.restingHeartRate!.bpm > limit)) {
      reasons.push('ELEVATED_RESTING_HEART_RATE');
    }
  }

  if (reasons.length) return { state: 'CAUTION', reasons, currentSignals };
  if (!input.coverageComplete) reasons.push('INCOMPLETE_HISTORY');
  if (currentSignals.length < 2) reasons.push('INSUFFICIENT_CURRENT_SIGNALS');
  return { state: reasons.length ? 'LIMITED_DATA' : 'NO_EXTRA_CAUTION', reasons, currentSignals };
}
