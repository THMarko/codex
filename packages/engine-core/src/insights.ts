import type { CanonicalActivity, Quality } from './history';

type InsightFact = {
  code: string;
  values: Record<string, number>;
  units: Record<string, string>;
  evidenceIds: string[];
  quality: Quality;
};

export function buildCoachInsight(activity: CanonicalActivity, sessionId: string | null, inBandFraction: number | null) {
  if (activity.sport === 'FOLK_DANCE') return null;
  const facts: InsightFact[] = [];
  const sentences: string[] = [];
  function add(code: string, sentence: string, quality: Quality, values: InsightFact['values'] = {}, units: InsightFact['units'] = {}) {
    facts.push({ code, values, units, evidenceIds: [activity.id], quality });
    sentences.push(sentence);
  }

  if (!activity.usableForMetrics) {
    add('ACTIVITY_NEEDS_REVIEW', 'This activity has a possible duplicate. Review the records before using it for training analysis.', 'UNKNOWN');
    return { activityId: activity.id, sessionId, state: 'INSUFFICIENT' as const, facts, renderedText: sentences.join(' ') };
  }

  const duration = activity.sessionS;
  const distance = activity.distanceM;
  if (duration.value !== null && (duration.quality === 'HIGH' || duration.quality === 'MEDIUM')) {
    const minutes = Math.round(duration.value / 6) / 10;
    add('RECORDED_DURATION', `The recorded session duration was ${minutes} minutes.`, duration.quality,
      { duration: duration.value }, { duration: 's' });
  }
  if (distance.value !== null && (distance.quality === 'HIGH' || distance.quality === 'MEDIUM')) {
    const kilometers = Math.round(distance.value / 10) / 100;
    add('RECORDED_DISTANCE', `The recorded distance was ${kilometers} km.`, distance.quality,
      { distance: distance.value }, { distance: 'm' });
  }
  if (inBandFraction !== null && Number.isFinite(inBandFraction) && inBandFraction >= 0 && inBandFraction <= 1) {
    add('WORK_IN_BAND', `${Math.round(inBandFraction * 100)}% of work segments with comparable measurements were within the approved pace range.`,
      'HIGH', { fraction: inBandFraction }, { fraction: 'ratio' });
  } else if (sessionId && ['TEMPO', 'INTERVAL'].includes(activity.classification)) {
    add('WORK_SEGMENT_PACE_UNAVAILABLE', 'Comparable pace measurements are unavailable for the planned work segments.', 'UNKNOWN');
  }
  if (!facts.length) add('SUMMARY_UNAVAILABLE', 'There are too few verified measurements to analyse this activity.', 'UNKNOWN');
  const quantitative = facts.filter(fact => Object.keys(fact.values).length).length;
  const state = inBandFraction !== null && quantitative > 0 ? 'FULL' : quantitative > 0 ? 'PARTIAL' : 'INSUFFICIENT';
  return { activityId: activity.id, sessionId, state, facts, renderedText: sentences.join(' ') };
}
