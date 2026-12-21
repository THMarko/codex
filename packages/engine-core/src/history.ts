export type Quality = 'HIGH' | 'MEDIUM' | 'LOW' | 'UNKNOWN';

const sports = ['RUN_OUTDOOR', 'RUN_INDOOR', 'BIKE_INDOOR', 'HIKE', 'WALK', 'POOL_SWIM',
  'STRENGTH', 'MOBILITY', 'FOLK_DANCE', 'OTHER'] as const;
export type Sport = typeof sports[number];

const workoutClasses = ['EASY', 'STEADY', 'LONG', 'TEMPO', 'INTERVAL', 'HILL', 'RACE', 'UNKNOWN'] as const;
type WorkoutClass = typeof workoutClasses[number];
type Terrain = 'ROAD' | 'TRACK' | 'TRAIL' | 'HILLS' | 'UNKNOWN';
type DateCoverageStatus = 'KNOWN_ACTIVITY' | 'CONFIRMED_REST' | 'UNKNOWN' | 'PARTIAL' | 'PROVIDER_RESTRICTED';
type ObservationInput = {
  value: number | null;
  knownAt?: string;
  measuredAt?: string;
  quality?: Quality;
};
type MetricInput = ObservationInput | number | null;
type DurationBasis = 'MOVING' | 'ELAPSED';

export type ObservedNumber = {
  value: number | null;
  source: string;
  sourceKey: string;
  measuredAt: string | null;
  knownAt: string;
  quality: Quality;
  reasonCodes: readonly string[];
};

type ActivityContext = {
  terrain?: Terrain;
  weather?: 'TYPICAL' | 'UNUSUAL' | 'UNKNOWN';
  temperatureC?: number;
  windFlag?: boolean;
  gpsValid?: boolean;
  deviceGroup?: string;
  routeGroup?: string;
  pauseDefinition?: string;
  sessionDefinition?: string;
};

type ReportedFeedback = {
  knownAt: string;
  comfortableSpeech?: 'YES' | 'SOMETIMES' | 'NO';
  sessionRpeCr10?: number | null;
  hasComplaint?: boolean;
  sessionDefinition?: string;
};

type EasyObservation = {
  knownAt: string;
  protocol: 'MAIN_SEGMENT' | 'WHOLE_SESSION';
  version: string;
  durationBasis: DurationBasis;
  quality: Quality;
  distanceM?: MetricInput;
  durationS?: MetricInput;
};

export type ActivitySummaryInput = {
  id?: string;
  userId: string;
  source: string;
  sourceId: string;
  localDate: string;
  knownAt: string;
  sport: Sport;
  dataVersion?: number;
  startedAt?: string | null;
  externalIdentity?: string;
  distanceM?: MetricInput;
  movingS?: MetricInput;
  elapsedS?: MetricInput;
  sessionS?: MetricInput;
  avgHrBpm?: MetricInput;
  ascentM?: MetricInput;
  classification?: WorkoutClass;
  context?: ActivityContext;
  feedback?: ReportedFeedback;
  comparableEasy?: EasyObservation;
};

export type DayCoverageInput = {
  userId: string;
  localDate: string;
  knownAt: string;
  status: DateCoverageStatus;
};

export type HistoryInput = {
  userId: string;
  localToday: string;
  cutoff: string;
  activitySummaries?: readonly ActivitySummaryInput[];
  sourceCoverage?: readonly DayCoverageInput[];
};

type SourceLink = { source: string; sourceId: string; knownAt: string };

export type CanonicalActivity = {
  id: string;
  userId: string;
  localDate: string;
  startedAt: string | null;
  knownAt: string;
  sport: Sport;
  dataVersion: number;
  distanceM: ObservedNumber;
  movingS: ObservedNumber;
  elapsedS: ObservedNumber;
  sessionS: ObservedNumber;
  avgHrBpm: ObservedNumber;
  ascentM: ObservedNumber;
  classification: WorkoutClass;
  sourceLinks: readonly SourceLink[];
  usableForMetrics: boolean;
};

type EasyCalibration = {
  approval: 'PROPOSED';
  quality: 'HIGH';
  speedMps: number;
  paceSPerKm: number;
  protocolKey: string;
  sampleDayCount: number;
  sampleIds: string[];
};

type EasyTrend = {
  status: 'INSUFFICIENT' | 'STABLE_OR_NOISY' | 'CANDIDATE_UP' | 'CANDIDATE_DOWN';
  change: number | null;
  previousDayCount: number;
  recentDayCount: number;
};

export type HistoryResult = {
  activities: CanonicalActivity[];
  duplicatesForReview: { activityIds: string[] }[];
  coverage: { localDate: string; status: DateCoverageStatus; confirmed: boolean }[];
  easyAnchor: EasyCalibration | null;
  easyTrend: EasyTrend;
  load7d: {
    knownSrpeAU: number | null;
    actualCount: number;
    measuredCount: number;
    coverage: number;
    complete: boolean;
  };
};

const DAY_MS = 86_400_000;
const qualityRank: Record<Quality, number> = { HIGH: 3, MEDIUM: 2, LOW: 1, UNKNOWN: 0 };
const metricNames = ['distanceM', 'movingS', 'elapsedS', 'sessionS', 'avgHrBpm', 'ascentM'] as const;
const durationNames = ['elapsedS', 'sessionS', 'movingS'] as const;
const coverageStatuses = ['KNOWN_ACTIVITY', 'CONFIRMED_REST', 'UNKNOWN', 'PARTIAL', 'PROVIDER_RESTRICTED'] as const;

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function present(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function localDayMs(value: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value < '0001-01-01') return NaN;
  const ms = Date.parse(value + 'T00:00:00Z');
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value ? ms : NaN;
}

function offsetDate(dateMs: number, days: number): string {
  return new Date(dateMs + days * DAY_MS).toISOString().slice(0, 10);
}

function instant(value: unknown): number {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)
    || !Number.isFinite(localDayMs(value.slice(0, 10)))) return NaN;
  return Date.parse(value);
}

function availableAt(value: unknown, cutoff: number): value is string {
  return instant(value) <= cutoff;
}

function quality(value: unknown): Quality {
  return value === 'HIGH' || value === 'MEDIUM' || value === 'LOW' ? value : 'UNKNOWN';
}

function observe(input: MetricInput | undefined, record: ActivitySummaryInput, cutoff: number, allowZero: boolean): ObservedNumber {
  const detail = typeof input === 'number' ? { value: input } : input;
  const knownAt = detail?.knownAt ?? record.knownAt;
  const hasKnowledge = availableAt(knownAt, cutoff);
  const measuredAt = availableAt(detail?.measuredAt, cutoff) && instant(detail?.measuredAt) <= instant(knownAt)
    ? new Date(instant(detail?.measuredAt)).toISOString() : null;
  const value = detail?.value;
  const reason = !hasKnowledge ? 'NOT_KNOWN_AT_CUTOFF'
    : detail?.measuredAt != null && measuredAt === null ? 'INVALID_MEASUREMENT_TIME'
    : value == null ? 'MISSING'
    : !Number.isFinite(value) || value < 0 || (!allowZero && value === 0) ? 'INVALID_MEASUREMENT' : null;
  return {
    value: reason ? null : value ?? null,
    source: record.source,
    sourceKey: record.sourceId,
    measuredAt: reason ? null : measuredAt,
    knownAt: new Date(hasKnowledge ? instant(knownAt) : instant(record.knownAt)).toISOString(),
    quality: reason ? 'UNKNOWN' : quality(detail?.quality),
    reasonCodes: reason ? [reason] : [],
  };
}

type EasySample = {
  protocolKey: string;
  localDate: string;
  activityId: string;
  speedMps: number;
  durationS: number;
  temperatureC: number | null;
};

type ActivityRecord = {
  activity: CanonicalActivity;
  externalIdentity: string | null;
  sessionDefinition: string | null;
  feedback: ReportedFeedback | undefined;
  easySample: EasySample | null;
};

function reliable(observation: ObservedNumber): observation is ObservedNumber & { value: number } {
  return observation.value !== null && qualityRank[observation.quality] >= qualityRank.MEDIUM;
}

function qualifyingEasyFeedback(feedback: ReportedFeedback | undefined): boolean {
  const rpe = feedback?.sessionRpeCr10;
  return feedback?.comfortableSpeech === 'YES' && !feedback.hasComplaint
    && (rpe == null || (Number.isFinite(rpe) && rpe >= 2 && rpe <= 4));
}

function easySample(record: ActivitySummaryInput, activity: CanonicalActivity, feedback: ReportedFeedback | undefined, cutoff: number): EasySample | null {
  const { comparableEasy: sample, context } = record;
  if (activity.sport !== 'RUN_OUTDOOR' || activity.classification !== 'EASY' || !sample || sample.quality !== 'HIGH'
    || !availableAt(sample.knownAt, cutoff) || !present(sample.version) || !qualifyingEasyFeedback(feedback)
    || context?.gpsValid !== true || context.weather !== 'TYPICAL' || context.windFlag === true
    || (context.terrain !== 'ROAD' && context.terrain !== 'TRACK') || !present(context.routeGroup)
    || !present(context.deviceGroup) || !present(context.pauseDefinition)
    || (sample.durationBasis !== 'ELAPSED' && sample.durationBasis !== 'MOVING')) return null;

  let distance: ObservedNumber;
  let duration: ObservedNumber;
  if (sample.protocol === 'MAIN_SEGMENT') {
    distance = observe(sample.distanceM, { ...record, knownAt: sample.knownAt }, cutoff, false);
    duration = observe(sample.durationS, { ...record, knownAt: sample.knownAt }, cutoff, false);
  } else if (sample.protocol === 'WHOLE_SESSION') {
    distance = activity.distanceM;
    duration = sample.durationBasis === 'MOVING' ? activity.movingS : activity.elapsedS;
  } else return null;

  if (!reliable(distance) || !reliable(duration) || distance.quality !== 'HIGH' || duration.quality !== 'HIGH'
    || distance.value <= 0 || duration.value < 900) return null;
  const speedMps = distance.value / duration.value;
  if (speedMps <= 0 || !Number.isFinite(1000 / speedMps)) return null;
  return {
    protocolKey: JSON.stringify([sample.protocol, sample.version, sample.durationBasis, context.terrain,
      context.routeGroup, context.deviceGroup, context.pauseDefinition]),
    localDate: activity.localDate,
    activityId: activity.id,
    speedMps,
    durationS: duration.value,
    temperatureC: Number.isFinite(context.temperatureC) ? context.temperatureC ?? null : null,
  };
}

function readRecord(record: ActivitySummaryInput, userId: string, localToday: string, cutoff: number): ActivityRecord | null {
  if (!record || record.userId !== userId || !present(record.source) || !present(record.sourceId)
    || !Number.isFinite(localDayMs(record.localDate)) || record.localDate > localToday || !availableAt(record.knownAt, cutoff)
    || (record.startedAt != null && instant(record.startedAt) > cutoff)) return null;

  const knownAt = new Date(instant(record.knownAt)).toISOString();
  const elapsedS = observe(record.elapsedS, record, cutoff, false);
  let movingS = observe(record.movingS, record, cutoff, false);
  if (movingS.value !== null && elapsedS.value !== null && movingS.value > elapsedS.value) {
    movingS = { ...movingS, value: null, quality: 'UNKNOWN', reasonCodes: ['MOVING_EXCEEDS_ELAPSED'] };
  }
  const externalIdentity = present(record.externalIdentity) ? record.externalIdentity : null;
  const version = record.dataVersion ?? 1;
  const activity: CanonicalActivity = {
    id: externalIdentity !== null ? JSON.stringify(['external', externalIdentity])
      : present(record.id) ? record.id : JSON.stringify([record.source, record.sourceId]),
    userId,
    localDate: record.localDate,
    startedAt: availableAt(record.startedAt, cutoff) ? new Date(instant(record.startedAt)).toISOString() : null,
    knownAt,
    sport: sports.includes(record.sport) ? record.sport : 'OTHER',
    dataVersion: Number.isSafeInteger(version) && version > 0 ? version : 1,
    distanceM: observe(record.distanceM, record, cutoff, true),
    movingS,
    elapsedS,
    sessionS: observe(record.sessionS, record, cutoff, false),
    avgHrBpm: observe(record.avgHrBpm, record, cutoff, false),
    ascentM: observe(record.ascentM, record, cutoff, true),
    classification: record.classification && workoutClasses.includes(record.classification) ? record.classification : 'UNKNOWN',
    sourceLinks: [{ source: record.source, sourceId: record.sourceId, knownAt }],
    usableForMetrics: true,
  };
  const report = record.feedback;
  const feedback = report && availableAt(report.knownAt, cutoff) ? {
    knownAt: new Date(instant(report.knownAt)).toISOString(),
    sessionRpeCr10: report.sessionRpeCr10,
    comfortableSpeech: report.comfortableSpeech,
    hasComplaint: report.hasComplaint,
    sessionDefinition: report.sessionDefinition,
  } : undefined;
  const sessionDefinition = present(record.context?.sessionDefinition) ? record.context.sessionDefinition : null;
  return { activity, feedback, externalIdentity, sessionDefinition, easySample: easySample(record, activity, feedback, cutoff) };
}

function preferRecord(a: ActivityRecord, b: ActivityRecord): number {
  return compareText(b.activity.knownAt, a.activity.knownAt) || b.activity.dataVersion - a.activity.dataVersion
    || compareText(JSON.stringify(a), JSON.stringify(b));
}

function canonicalRecords(input: HistoryInput, cutoff: number): ActivityRecord[] {
  const latestBySource = new Map<string, ActivityRecord>();
  for (const raw of input.activitySummaries ?? []) {
    const record = readRecord(raw, input.userId, input.localToday, cutoff);
    if (!record) continue;
    const key = JSON.stringify([raw.source, raw.sourceId]);
    const latest = latestBySource.get(key);
    if (!latest || record.activity.dataVersion > latest.activity.dataVersion
      || (record.activity.dataVersion === latest.activity.dataVersion && preferRecord(record, latest) < 0)) latestBySource.set(key, record);
  }

  const byIdentity = new Map<string, ActivityRecord[]>();
  for (const [sourceKey, record] of latestBySource) {
    const key = record.externalIdentity === null ? JSON.stringify(['provider', sourceKey]) : JSON.stringify(['external', record.externalIdentity]);
    const group = byIdentity.get(key) ?? [];
    group.push(record);
    byIdentity.set(key, group);
  }

  const records: ActivityRecord[] = [];
  for (const group of byIdentity.values()) {
    group.sort(preferRecord);
    const primary = group[0];
    const compatible = group.filter(record => record.activity.sport === primary.activity.sport && record.activity.localDate === primary.activity.localDate);
    const sourceLinks = group.flatMap(record => record.activity.sourceLinks).sort((a, b) =>
      compareText(a.source, b.source) || compareText(a.sourceId, b.sourceId));
    const activity = { ...primary.activity, sourceLinks };
    const sessionSource = compatible.reduce((best, record) => betterObservation(record.activity.sessionS, best.activity.sessionS) ? record : best, primary);
    for (const name of metricNames) {
      for (const record of compatible) {
        if (betterObservation(record.activity[name], activity[name])) activity[name] = record.activity[name];
      }
    }
    if (activity.movingS.value !== null && activity.elapsedS.value !== null && activity.movingS.value > activity.elapsedS.value) {
      activity.movingS = { ...activity.movingS, value: null, quality: 'UNKNOWN', reasonCodes: ['MOVING_EXCEEDS_ELAPSED'] };
    }
    const feedback = compatible.flatMap(record => record.feedback ? [record.feedback] : [])
      .sort((a, b) => compareText(b.knownAt, a.knownAt))[0];
    const sample = qualifyingEasyFeedback(feedback) ? compatible.find(record => record.easySample !== null)?.easySample ?? null : null;
    records.push({ ...primary, activity, feedback, sessionDefinition: sessionSource.sessionDefinition, easySample: sample });
  }
  return records.sort((a, b) => compareText(a.activity.localDate, b.activity.localDate)
    || compareText(a.activity.id, b.activity.id) || preferRecord(a, b));
}

function betterObservation(a: ObservedNumber, b: ObservedNumber): boolean {
  if (a.value === null) return false;
  return b.value === null || qualityRank[a.quality] > qualityRank[b.quality]
    || (a.quality === b.quality && compareText(a.knownAt, b.knownAt) > 0);
}

function closeMeasurement(a: number, b: number, minimumTolerance: number): boolean {
  return Math.abs(a - b) <= Math.max(minimumTolerance, Math.max(a, b) * 0.05);
}

function similarActivities(a: CanonicalActivity, b: CanonicalActivity): boolean {
  if (a.sport === 'OTHER' || a.sport !== b.sport || a.sourceLinks.some(link => b.sourceLinks.some(other => other.source === link.source))) return false;
  const bothTimed = a.startedAt !== null && b.startedAt !== null;
  if (bothTimed && Math.abs(instant(a.startedAt) - instant(b.startedAt)) > 120_000) return false;
  if (!bothTimed && a.localDate !== b.localDate) return false;

  const duration = durationNames.find(name => reliable(a[name]) && reliable(b[name]));
  if (!duration || !closeMeasurement(a[duration].value!, b[duration].value!, 15)) return false;
  if (!reliable(a.distanceM) || !reliable(b.distanceM) || a.distanceM.value === 0 || b.distanceM.value === 0) return bothTimed;
  return closeMeasurement(a.distanceM.value, b.distanceM.value, 20);
}

function flagDuplicateCandidates(records: ActivityRecord[]): HistoryResult['duplicatesForReview'] {
  const matching = new Map<number, Set<number>>();
  for (const [i, { activity }] of records.entries()) {
    const lastCandidateDate = offsetDate(localDayMs(activity.localDate), 1);
    for (let j = i + 1; j < records.length && records[j].activity.localDate <= lastCandidateDate; j++) {
      const candidate = records[j];
      if (records[i].externalIdentity !== null && candidate.externalIdentity !== null) continue;
      if (!similarActivities(activity, candidate.activity)) continue;
      const first = matching.get(i) ?? new Set<number>();
      const second = matching.get(j) ?? new Set<number>();
      first.add(j);
      second.add(i);
      matching.set(i, first);
      matching.set(j, second);
    }
  }

  const groups: HistoryResult['duplicatesForReview'] = [];
  const seen = new Set<number>();
  for (const i of matching.keys()) {
    if (seen.has(i)) continue;
    const nodes = [i];
    const activityIds: string[] = [];
    while (nodes.length) {
      const node = nodes.pop()!;
      if (seen.has(node)) continue;
      seen.add(node);
      records[node].activity.usableForMetrics = false;
      activityIds.push(records[node].activity.id);
      for (const adjacent of matching.get(node) ?? []) nodes.push(adjacent);
    }
    groups.push({ activityIds: activityIds.sort(compareText) });
  }
  return groups;
}

function readCoverage(input: HistoryInput, todayMs: number, cutoff: number, records: ActivityRecord[]): HistoryResult['coverage'] {
  const coverageByDate = new Map<string, DayCoverageInput>();
  const statusPriority: Record<DateCoverageStatus, number> = {
    CONFIRMED_REST: 0, KNOWN_ACTIVITY: 1, UNKNOWN: 2, PARTIAL: 3, PROVIDER_RESTRICTED: 4,
  };
  for (const day of input.sourceCoverage ?? []) {
    if (!day || day.userId !== input.userId || !Number.isFinite(localDayMs(day.localDate)) || !availableAt(day.knownAt, cutoff)
      || !coverageStatuses.includes(day.status)) continue;
    const previous = coverageByDate.get(day.localDate);
    const elapsed = previous ? instant(day.knownAt) - instant(previous.knownAt) : 1;
    if (elapsed > 0 || (elapsed === 0 && previous && statusPriority[day.status] > statusPriority[previous.status])) {
      coverageByDate.set(day.localDate, day);
    }
  }

  const recordDates = new Set(records.map(record => record.activity.localDate));
  const reviewDates = new Set(records.filter(record => !record.activity.usableForMetrics).map(record => record.activity.localDate));
  return Array.from({ length: 28 }, (_, i) => {
    const localDate = offsetDate(todayMs, i - 28);
    const status = coverageByDate.get(localDate)?.status;
    const containsActivity = recordDates.has(localDate);
    if (status === 'PROVIDER_RESTRICTED') return { localDate, status, confirmed: false };
    if (status === 'PARTIAL' || reviewDates.has(localDate) || (containsActivity && status === 'CONFIRMED_REST')
      || (!containsActivity && status === 'KNOWN_ACTIVITY')) return { localDate, status: 'PARTIAL', confirmed: false };
    if (containsActivity) return { localDate, status: 'KNOWN_ACTIVITY', confirmed: status === 'KNOWN_ACTIVITY' };
    if (status === 'CONFIRMED_REST') return { localDate, status, confirmed: true };
    return { localDate, status: 'UNKNOWN', confirmed: false };
  });
}

function actualSrpe({ activity, sessionDefinition, feedback }: ActivityRecord): number | null {
  const rpe = feedback?.sessionRpeCr10;
  if (!reliable(activity.sessionS) || rpe == null || !Number.isFinite(rpe) || rpe < 0 || rpe > 10
    || (feedback?.sessionDefinition != null && feedback.sessionDefinition !== sessionDefinition)) return null;
  return (activity.sessionS.value / 60) * rpe;
}

function loadSummary(records: ActivityRecord[], coverage: HistoryResult['coverage']): HistoryResult['load7d'] {
  const closedWeek = coverage.slice(-7);
  const includedDates = new Set(closedWeek.map(day => day.localDate));
  const included = records.filter(record => includedDates.has(record.activity.localDate));
  const measured = included.flatMap(record => {
    if (!record.activity.usableForMetrics) return [];
    const srpe = actualSrpe(record);
    return srpe === null ? [] : [srpe];
  });
  const allConfirmed = closedWeek.every(day => day.confirmed);
  const allRest = allConfirmed && included.length === 0;
  const measurementCoverage = included.length ? measured.length / included.length : Number(allRest);
  const sum = measured.reduce((total, au) => total + au, 0);
  return {
    knownSrpeAU: (measured.length || allRest) && Number.isFinite(sum) ? sum : null,
    actualCount: included.length,
    measuredCount: measured.length,
    coverage: measurementCoverage,
    complete: allConfirmed && measurementCoverage >= 0.8 && Number.isFinite(sum),
  };
}

function median(values: readonly number[]): number {
  const ordered = [...values].sort((a, b) => a - b);
  const middle = Math.floor(ordered.length / 2);
  if (ordered.length % 2) return ordered[middle];
  return (ordered[middle - 1] / 2) + (ordered[middle] / 2);
}

type DailyPace = { localDate: string; speedMps: number; sampleIds: string[] };

function dailyPaces(samples: readonly EasySample[]): DailyPace[] {
  const byDate = new Map<string, EasySample[]>();
  for (const sample of samples) {
    const existing = byDate.get(sample.localDate) ?? [];
    existing.push(sample);
    byDate.set(sample.localDate, existing);
  }
  return [...byDate].sort(([a], [b]) => compareText(a, b)).map(([localDate, dailySamples]) => ({
    localDate,
    speedMps: median(dailySamples.map(sample => sample.speedMps)),
    sampleIds: dailySamples.map(sample => sample.activityId).sort(compareText),
  }));
}

function enoughDays(daily: readonly DailyPace[]): boolean {
  return daily.length >= 3 && localDayMs(daily[daily.length - 1].localDate) - localDayMs(daily[0].localDate) >= 7 * DAY_MS;
}

function paceSummary(records: readonly ActivityRecord[], todayMs: number): Pick<HistoryResult, 'easyAnchor' | 'easyTrend'> {
  const previousFrom = offsetDate(todayMs, -28);
  const anchorFrom = offsetDate(todayMs, -21);
  const recentFrom = offsetDate(todayMs, -14);
  const today = offsetDate(todayMs, 0);
  const groups = new Map<string, EasySample[]>();
  for (const record of records) {
    const sample = record.easySample;
    if (!record.activity.usableForMetrics || !sample || sample.localDate < previousFrom || sample.localDate >= today) continue;
    const group = groups.get(sample.protocolKey) ?? [];
    group.push(sample);
    groups.set(sample.protocolKey, group);
  }

  const comparisonGroups = [...groups].map(([key, group]) => {
    const anchorRef = group[group.length - 1];
    const comparable = dailyPaces(group.filter(sample => Math.abs(sample.durationS - anchorRef.durationS) <= anchorRef.durationS * 0.2
      && (sample.temperatureC === null || anchorRef.temperatureC === null || Math.abs(sample.temperatureC - anchorRef.temperatureC) <= 5)));
    return {
      key,
      latest: anchorRef.localDate,
      calibrating: comparable.filter(day => day.localDate >= anchorFrom),
      previous: comparable.filter(day => day.localDate < recentFrom),
      recent: comparable.filter(day => day.localDate >= recentFrom),
    };
  }).sort((a, b) => b.calibrating.length - a.calibrating.length || compareText(b.latest, a.latest) || compareText(a.key, b.key));

  const calibration = comparisonGroups.find(group => enoughDays(group.calibrating));
  const trend = comparisonGroups.find(group => enoughDays(group.previous) && enoughDays(group.recent));
  const available = trend ?? comparisonGroups[0];
  const easyTrend: EasyTrend = {
    status: 'INSUFFICIENT', change: null,
    previousDayCount: available?.previous.length ?? 0, recentDayCount: available?.recent.length ?? 0,
  };
  if (trend) {
    const before = median(trend.previous.map(day => day.speedMps));
    const after = median(trend.recent.map(day => day.speedMps));
    const change = after / before - 1;
    if (Number.isFinite(change)) {
      const noise = 0.02;
      const direction = Math.sign(change);
      const supporting = trend.recent.filter(day => direction * (day.speedMps / before - 1) >= noise).length;
      easyTrend.change = change;
      easyTrend.status = Math.abs(change) >= noise && supporting * 3 >= trend.recent.length * 2
        ? (direction > 0 ? 'CANDIDATE_UP' : 'CANDIDATE_DOWN') : 'STABLE_OR_NOISY';
    }
  }
  if (!calibration) return { easyAnchor: null, easyTrend };
  const speedMps = median(calibration.calibrating.map(day => day.speedMps));
  return {
    easyAnchor: {
      approval: 'PROPOSED', quality: 'HIGH', speedMps, paceSPerKm: 1000 / speedMps, protocolKey: calibration.key,
      sampleDayCount: calibration.calibrating.length, sampleIds: calibration.calibrating.flatMap(day => day.sampleIds),
    },
    easyTrend,
  };
}

export function analyseHistory(input: HistoryInput): HistoryResult {
  const todayMs = localDayMs(input.localToday);
  const cutoff = instant(input.cutoff);
  if (!present(input.userId) || !Number.isFinite(cutoff) || input.localToday < '0001-01-29'
    || input.localToday > '9999-12-30' || !Number.isFinite(todayMs)) {
    throw new RangeError('Expected an owner, a valid local calendar date, and an explicit cutoff instant.');
  }
  const records = canonicalRecords(input, cutoff);
  const duplicatesForReview = flagDuplicateCandidates(records);
  const coverage = readCoverage(input, todayMs, cutoff, records);
  return {
    activities: records.map(record => record.activity),
    duplicatesForReview,
    coverage,
    ...paceSummary(records, todayMs),
    load7d: loadSummary(records, coverage),
  };
}
