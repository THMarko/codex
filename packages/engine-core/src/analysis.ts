import { compareText, dayNumber } from './dates';
import type { CanonicalActivity, ObservedNumber } from './history';
import type { Workout } from './workouts';

export type AnalysisSession = {
  id: string;
  date: string;
  approvedMoveDate?: string;
  workout: Workout;
  manualCompletion?: boolean;
};

type WorkoutPair = { sessionId: string; activityId: string };
export type WorkoutLink = WorkoutPair & { source: 'MANUAL' | 'EXTERNAL' };

export type WorkoutAnalysisInput = {
  userId: string;
  plan: { userId: string; sessions: readonly AnalysisSession[] };
  activities: readonly CanonicalActivity[];
  links?: readonly WorkoutLink[];
  excludedPairs?: readonly WorkoutPair[];
};

type Bound = readonly [number, number];
type Evidence = Pick<ObservedNumber, 'source' | 'sourceKey' | 'knownAt' | 'quality'>;

export type WorkoutComparison = {
  expected: Bound | null;
  actual: number | null;
  adherence: number | null;
  coverage: 0 | 1;
  evidence: Evidence | null;
};

type Relating = 'MANUAL' | 'EXTERNAL' | 'HEURISTIC';
type ConflictReason = 'UNKNOWN_SESSION' | 'UNKNOWN_ACTIVITY' | 'DUPLICATE_ACTIVITY' | 'SPORT_MISMATCH'
  | 'DATE_MISMATCH' | 'INCONSISTENT_DOSE_OR_ROLE' | 'LINK_CONTRADICTION' | 'EXCLUDED_PAIR' | 'AMBIGUOUS_MATCH';

export type LinkConflict = WorkoutPair & { reason: ConflictReason };

export type WorkoutAssessment = {
  sessionId: string;
  activityId: string | null;
  status: 'DONE_MATCHED' | 'DONE_MANUAL' | 'UNKNOWN';
  matching: Relating | null;
  score: number | null;
  durationS: WorkoutComparison;
  distanceM: WorkoutComparison;
  reasons: readonly string[];
};

export type WorkoutAnalysis = {
  sessions: WorkoutAssessment[];
  unmatchedActivityIds: string[];
  conflicts: LinkConflict[];
};

const minimumScore = 0.85;
const minimumMargin = 0.15;
const minimumDoseSimilarity = 0.5;

function supported(value: ObservedNumber | undefined): value is ObservedNumber & { value: number } {
  return value != null && value.value !== null && Number.isFinite(value.value) && value.value > 0
    && (value.quality === 'HIGH' || value.quality === 'MEDIUM');
}

function expectedRange(range: Bound | null): Bound | null {
  return range && Number.isFinite(range[0]) && Number.isFinite(range[1]) && range[0] > 0 && range[0] <= range[1]
    ? [range[0], range[1]] : null;
}

export function compareWorkoutDose(range: Bound | null, observation?: ObservedNumber): WorkoutComparison {
  const expected = expectedRange(range);
  if (!supported(observation)) return { expected, actual: null, adherence: null, coverage: 0, evidence: null };
  const { value: actual, source, sourceKey, knownAt, quality } = observation;
  const ratio = expected && expected[0] === expected[1] ? actual / expected[0] : null;
  return {
    expected,
    actual,
    adherence: Number.isFinite(ratio) ? ratio : null,
    coverage: expected === null ? 0 : 1,
    evidence: { source, sourceKey, knownAt, quality },
  };
}

function similarity(metric: WorkoutComparison): number | null {
  const { actual, expected } = metric;
  if (actual === null || expected === null) return null;
  if (actual < expected[0]) return actual / expected[0];
  if (actual > expected[1]) return expected[1] / actual;
  return 1;
}

function roleSimilarity(role: Workout['role'], actual: CanonicalActivity['classification']): number | null {
  if (actual === 'UNKNOWN' || role === 'SUPPORT') return null;
  if (role === actual) return 1;
  if ((role === 'EASY' || role === 'RECOVERY') && (actual === 'EASY' || actual === 'STEADY')) return 0.6;
  return 0;
}

function dateMatches(session: AnalysisSession, activity: CanonicalActivity): boolean {
  return session.date === activity.localDate || session.approvedMoveDate === activity.localDate;
}

function comparison(session: AnalysisSession, activity?: CanonicalActivity) {
  return {
    durationS: compareWorkoutDose(session.workout.durationRangeS, activity?.sessionS),
    distanceM: compareWorkoutDose(session.workout.distanceRangeM, activity?.distanceM),
  };
}

function comparePair(session: AnalysisSession, activity: CanonicalActivity) {
  const metrics = comparison(session, activity);
  const duration = similarity(metrics.durationS);
  const distance = similarity(metrics.distanceM);
  const role = roleSimilarity(session.workout.role, activity.classification);
  const terms = [{ weight: 0.35, value: 1 }, { weight: 0.25, value: 1 }, { weight: 0.15, value: duration },
    { weight: 0.15, value: distance }, { weight: 0.1, value: role }];
  let weighted = 0;
  let weight = 0;
  for (const term of terms) {
    if (term.value === null) continue;
    weighted += term.weight * term.value;
    weight += term.weight;
  }
  return {
    score: weighted / weight,
    comparableDose: duration !== null || distance !== null,
    consistent: role !== 0 && (duration === null || duration >= minimumDoseSimilarity)
      && (distance === null || distance >= minimumDoseSimilarity),
  };
}

type Linked = { activityId: string; matching: Relating; score: number | null };
type Candidate = WorkoutPair & { score: number };

function pairKey(pair: WorkoutPair): string {
  return JSON.stringify([pair.sessionId, pair.activityId]);
}

function collect<T>(group: Map<string, T[]>, key: string, item: T) {
  const items = group.get(key) ?? [];
  items.push(item);
  group.set(key, items);
}

function compareCandidate(a: Candidate, b: Candidate): number {
  return b.score - a.score || compareText(a.sessionId, b.sessionId) || compareText(a.activityId, b.activityId);
}

function ambiguousScore(first: Candidate, second: Candidate | undefined): boolean {
  return second !== undefined && first.score - second.score < minimumMargin - 1e-12;
}

export function analyseWorkouts(input: WorkoutAnalysisInput): WorkoutAnalysis {
  if (!input.userId || input.plan.userId !== input.userId) throw new RangeError('Expected an owned plan snapshot.');
  const sessions = [...input.plan.sessions].sort((a, b) => compareText(a.date, b.date) || compareText(a.id, b.id));
  const byId = new Map<string, AnalysisSession>();
  for (const session of sessions) {
    if (!session.id || byId.has(session.id)) throw new RangeError('Duplicate or missing planned session ID.');
    dayNumber(session.date);
    if (session.approvedMoveDate) dayNumber(session.approvedMoveDate);
    byId.set(session.id, session);
  }

  const activitiesById = new Map<string, CanonicalActivity>();
  const duplicateIds = new Set<string>();
  for (const activity of input.activities) {
    if (activity.userId !== input.userId) continue;
    if (activitiesById.has(activity.id)) duplicateIds.add(activity.id);
    activitiesById.set(activity.id, activity);
  }
  const allowedActivities = [...activitiesById.values()].filter(activity => activity.usableForMetrics && !duplicateIds.has(activity.id));
  const byDateSport = new Map<string, CanonicalActivity[]>();
  for (const activity of allowedActivities) collect(byDateSport, JSON.stringify([activity.localDate, activity.sport]), activity);

  const exclusion = new Set((input.excludedPairs ?? []).map(pairKey));
  const linked = new Map<string, Linked>();
  const reserved = new Map<string, string>();
  const blockedSessions = new Set<string>();
  const blockedActivities = new Set<string>();
  const conflicts = new Map<string, LinkConflict>();
  const recordConflict = (pair: WorkoutPair, reason: ConflictReason) => {
    conflicts.set(JSON.stringify([pair.sessionId, pair.activityId, reason]), { sessionId: pair.sessionId, activityId: pair.activityId, reason });
  };

  for (const source of ['MANUAL', 'EXTERNAL'] as const) {
    const edgesBySession = new Map<string, Candidate[]>();
    const edgesByActivity = new Map<string, Candidate[]>();
    const candidates: Candidate[] = [];
    const seenPairs = new Set<string>();
    for (const pair of input.links ?? []) {
      if (pair.source !== source) continue;
      const key = pairKey(pair);
      if (seenPairs.has(key)) continue;
      seenPairs.add(key);
      if (exclusion.has(key)) {
        if (source === 'MANUAL') recordConflict(pair, 'EXCLUDED_PAIR');
        continue;
      }
      const session = byId.get(pair.sessionId);
      const activity = activitiesById.get(pair.activityId);
      const matched = linked.get(pair.sessionId);
      const claimed = reserved.get(pair.activityId);
      if (matched?.activityId === pair.activityId) continue;
      const reason = !session ? 'UNKNOWN_SESSION' : !activity ? 'UNKNOWN_ACTIVITY'
        : duplicateIds.has(activity.id) || !activity.usableForMetrics ? 'DUPLICATE_ACTIVITY'
        : matched || claimed ? 'LINK_CONTRADICTION'
        : session.workout.sport !== activity.sport ? 'SPORT_MISMATCH'
        : !dateMatches(session, activity) ? 'DATE_MISMATCH' : null;
      const metric = !reason && session && activity ? comparePair(session, activity) : null;
      if (reason || (source === 'EXTERNAL' && metric && !metric.consistent)) {
        recordConflict(pair, reason ?? 'INCONSISTENT_DOSE_OR_ROLE');
        if (source !== 'EXTERNAL' || (!matched && !claimed)) blockedSessions.add(pair.sessionId);
        continue;
      }
      if (!metric) continue;
      const candidate = { sessionId: pair.sessionId, activityId: pair.activityId, score: metric.score };
      candidates.push(candidate);
      collect(edgesBySession, candidate.sessionId, candidate);
      collect(edgesByActivity, candidate.activityId, candidate);
    }
    for (const candidate of candidates.sort(compareCandidate)) {
      if (edgesBySession.get(candidate.sessionId)!.length !== 1 || edgesByActivity.get(candidate.activityId)!.length !== 1) {
        recordConflict(candidate, 'LINK_CONTRADICTION');
        blockedSessions.add(candidate.sessionId);
        blockedActivities.add(candidate.activityId);
      } else if (!blockedSessions.has(candidate.sessionId) && !blockedActivities.has(candidate.activityId)) {
        linked.set(candidate.sessionId, { activityId: candidate.activityId, matching: source, score: null });
        reserved.set(candidate.activityId, candidate.sessionId);
      }
    }
  }

  const heuristicBySession = new Map<string, Candidate[]>();
  const heuristicByActivity = new Map<string, Candidate[]>();
  for (const session of sessions) {
    if (linked.has(session.id) || blockedSessions.has(session.id)) continue;
    const dates = new Set([session.date, session.approvedMoveDate ?? session.date]);
    for (const date of dates) {
      const candidates = byDateSport.get(JSON.stringify([date, session.workout.sport])) ?? [];
      for (const activity of candidates) {
        const pair = { sessionId: session.id, activityId: activity.id };
        if (exclusion.has(pairKey(pair)) || reserved.has(activity.id) || blockedActivities.has(activity.id)) continue;
        const metric = comparePair(session, activity);
        if (!metric.comparableDose || !metric.consistent) continue;
        const candidate = { ...pair, score: metric.score };
        collect(heuristicBySession, session.id, candidate);
        collect(heuristicByActivity, activity.id, candidate);
      }
    }
  }
  for (const candidates of heuristicByActivity.values()) candidates.sort(compareCandidate);
  for (const candidates of heuristicBySession.values()) {
    const [first, second] = candidates.sort(compareCandidate);
    if (first.score < minimumScore) continue;
    const [preferredByActivity, alternateForActivity] = heuristicByActivity.get(first.activityId)!;
    if (preferredByActivity !== first || ambiguousScore(first, second) || ambiguousScore(first, alternateForActivity)) {
      recordConflict(first, 'AMBIGUOUS_MATCH');
      continue;
    }
    linked.set(first.sessionId, { activityId: first.activityId, matching: 'HEURISTIC', score: first.score });
    reserved.set(first.activityId, first.sessionId);
  }

  const sortedConflicts = [...conflicts.values()].sort((a, b) => compareText(a.sessionId, b.sessionId)
    || compareText(a.activityId, b.activityId) || compareText(a.reason, b.reason));
  const byConflict = new Map<string, ConflictReason[]>();
  for (const issue of sortedConflicts) collect(byConflict, issue.sessionId, issue.reason);
  return {
    sessions: sessions.map(session => {
      const match = linked.get(session.id);
      const metrics = comparison(session, match ? activitiesById.get(match.activityId) : undefined);
      const reasons = new Set<string>(byConflict.get(session.id));
      if (!match && !reasons.size) reasons.add('NO_MATCHED_ACTIVITY');
      if (match && metrics.durationS.coverage === 0) reasons.add('NO_COMPARABLE_SESSION_TIME');
      if (match && metrics.distanceM.coverage === 0) reasons.add('NO_COMPARABLE_DISTANCE');
      return {
        sessionId: session.id, activityId: match?.activityId ?? null,
        status: match ? 'DONE_MATCHED' : session.manualCompletion ? 'DONE_MANUAL' : 'UNKNOWN',
        matching: match?.matching ?? null, score: match?.score ?? null, ...metrics, reasons: [...reasons],
      };
    }),
    unmatchedActivityIds: [...activitiesById.keys()].filter(id => !reserved.has(id)).sort(compareText),
    conflicts: sortedConflicts,
  };
}
