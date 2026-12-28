export type GymTiming = { id: string; revision: number; start: string; end: string };
export type WearableTiming = { id: string; version: number; sport: string; start: string | null; elapsedSeconds: number | null };
export type GymPairCandidate = {
  sessionId: string; workoutRevision: number; activityId: string; activityVersion: number;
  differenceSeconds: number; durationDifferenceSeconds: number; overlap: number; automatic: boolean;
};

export function gymPairCandidates(workouts: readonly GymTiming[], activities: readonly WearableTiming[]): GymPairCandidate[] {
  const candidates: GymPairCandidate[] = [];
  for (const workout of workouts) {
    const start = Date.parse(workout.start);
    const end = Date.parse(workout.end);
    const duration = (end - start) / 1000;
    if (!Number.isFinite(duration) || duration < 120 || duration > 21_600) continue;
    for (const activity of activities) {
      if (activity.sport !== 'STRENGTH' || activity.start === null || activity.elapsedSeconds === null) continue;
      const elapsed = activity.elapsedSeconds;
      const importedStart = Date.parse(activity.start);
      if (!Number.isFinite(elapsed) || !Number.isFinite(importedStart) || elapsed < 120 || elapsed > 21_600) continue;
      const difference = Math.abs(importedStart - start) / 1000;
      const overlap = Math.max(0, Math.min(importedStart + elapsed * 1000, end) - Math.max(importedStart, start))
        / (1000 * Math.max(elapsed, duration));
      const durationDifference = Math.abs(elapsed - duration);
      if (difference > 1800 || overlap < 0.45) continue;
      candidates.push({ sessionId: workout.id, workoutRevision: workout.revision, activityId: activity.id,
        activityVersion: activity.version, differenceSeconds: Math.round(difference), durationDifferenceSeconds: Math.round(durationDifference),
        overlap, automatic: difference <= 480 && durationDifference <= Math.max(180, duration * 0.22) && overlap >= 0.78 });
    }
  }
  const sessions = new Map<string, number>();
  const wearable = new Map<string, number>();
  for (const candidate of candidates) {
    sessions.set(candidate.sessionId, (sessions.get(candidate.sessionId) ?? 0) + 1);
    wearable.set(candidate.activityId, (wearable.get(candidate.activityId) ?? 0) + 1);
  }
  return candidates.map(candidate => ({ ...candidate,
    automatic: candidate.automatic && sessions.get(candidate.sessionId) === 1 && wearable.get(candidate.activityId) === 1,
  })).sort((a, b) => b.overlap - a.overlap || a.differenceSeconds - b.differenceSeconds || a.activityId.localeCompare(b.activityId));
}
