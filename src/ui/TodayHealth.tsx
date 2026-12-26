import type { ReactNode } from 'react';
import type { TodayEvidence } from '../../apps/backend/src/intervals';

const formatDate = new Intl.DateTimeFormat('en-GB', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const count = new Intl.NumberFormat('en-GB');
const recoveryLabels: Record<string, string> = {
  STOP_REVIEW: 'Review needed', CAUTION: 'Caution', LIMITED_DATA: 'Limited data', NO_EXTRA_CAUTION: 'No extra cautions',
};

function minutes(seconds: number) {
  const total = Math.round(seconds / 60);
  const hours = Math.floor(total / 60);
  const remainder = total % 60;
  return hours ? hours + 'h' + (remainder ? ' ' + remainder + 'm' : '') : remainder + 'm';
}

function dateLabel(day: string) {
  const instant = new Date(day + 'T00:00:00Z');
  return Number.isFinite(instant.getTime()) ? formatDate.format(instant) : '';
}

export default function TodayHealth({ today, evidence, movingSeconds, weight, available }: {
  today: string; evidence?: TodayEvidence; movingSeconds: number | null; weight: ReactNode; available: boolean;
}) {
  const readings = evidence?.wellness ?? [];
  const sleep = readings.find(row => row.sleep_seconds !== null);
  const steps = readings.find(row => row.local_date === today)?.steps;
  const score = evidence?.score;
  const recovery = evidence?.recovery ? recoveryLabels[evidence.recovery.state] : null;
  const missing = available ? 'No reading' : 'Unavailable';
  const missingWellness = evidence?.unavailable?.includes('wellness') ? 'Unavailable' : missing;
  const collecting = (source: 'recovery' | 'score') => available && !evidence?.unavailable?.includes(source)
    ? 'Collecting data' : 'Unavailable';
  return <section className="today-health" aria-labelledby="today-health-title">
    <h2 id="today-health-title">Health metrics</h2>
    <div className="today-health-layout">
      {weight}
      <div className="card today-reading"><h3>Sleep</h3>
        <strong>{sleep?.sleep_seconds != null ? minutes(sleep.sleep_seconds) : missingWellness}</strong>
        {sleep && <small>Intervals.icu · {dateLabel(sleep.local_date)}</small>}
      </div>
      <div className="card today-reading"><h3>Steps</h3>
        <strong>{steps != null ? count.format(steps) : missingWellness}</strong>
        {steps != null && <small>Intervals.icu · Today</small>}
      </div>
      <div className="card today-reading"><h3>Active time</h3>
        <strong>{movingSeconds !== null ? minutes(movingSeconds) : missing}</strong>
        {movingSeconds !== null && <small>Recorded workout time</small>}
      </div>
      <div className="card today-reading"><h3>Recovery</h3>
        <strong>{recovery ?? collecting('recovery')}</strong>
        {recovery && evidence?.recovery && <small>FORTH Engine · {dateLabel(evidence.recovery.local_date)}</small>}
      </div>
      <div className="card today-reading forth-score"><h3>FORTH Score</h3>
        <strong>{score?.value != null ? count.format(Math.round(score.value)) : collecting('score')}</strong>
        {score?.value != null && <small>{dateLabel(score.local_date)} · {score.protocol_version}</small>}
      </div>
    </div>
  </section>;
}
