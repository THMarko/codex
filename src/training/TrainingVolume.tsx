import { addLocalDays, dateKey, sports, weekdays, workoutStatus, hasScheduledDance, type DancePlan, type TrainingEntry } from '../journal';

const range = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium' });
const distance = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 1 });
const dayCount = 7;

type Props = { week: Date[]; day: string; today: string; entries: TrainingEntry[];
  dancePlan: DancePlan; onChoose: (day: string) => void; onOpenCalendar: (day: string) => void; emptyMessage?: string };

export default function TrainingVolume({ week, day, today, entries, dancePlan, onChoose, onOpenCalendar, emptyMessage }: Props) {
  const dates = week.map(dateKey);
  const totals = new Map(sports.map(sport => [sport, { Scheduled: 0, Completed: 0, Skipped: 0 }]));
  const dance = totals.get('Folk dance')!;
  dance.Scheduled = dates.filter((date, index) => hasScheduledDance(date, today, weekdays[index], dancePlan)).length;
  let measuredDistance = 0;
  let measuredTime = 0;
  let distanceCount = 0;
  let timeCount = 0;
  let completed = 0;
  const activeDates = new Set<string>();

  for (const entry of entries) {
    const status = workoutStatus(entry);
    const bySport = totals.get(entry.sport);
    if (!bySport) continue;
    bySport[status]++;
    if (status !== 'Completed') continue;
    completed++;
    activeDates.add(entry.day);
    if (entry.imported?.distance_m != null) {
      measuredDistance += entry.imported.distance_m;
      distanceCount++;
    }
    if (entry.imported?.moving_s != null) {
      measuredTime += entry.imported.moving_s;
      timeCount++;
    }
  }

  const bySport = [...totals].filter(([, totals]) => totals.Scheduled + totals.Completed + totals.Skipped > 0);
  const previous = addLocalDays(new Date(day + 'T12:00:00'), -dayCount);
  const next = addLocalDays(new Date(day + 'T12:00:00'), dayCount);
  return <section className="card training-volume" aria-labelledby="training-volume-title">
    <h2 id="training-volume-title">Training volume</h2>
    <div className="schedule-week workout-week-picker">
      <button type="button" aria-label="Previous workout week" disabled={previous.getFullYear() < 1}
        onClick={() => onChoose(dateKey(previous))}>‹</button>
      <strong aria-live="polite">{range.formatRange(week[0], week[6])}</strong>
      <button type="button" aria-label="Next workout week" disabled={next.getFullYear() > 9999}
        onClick={() => onChoose(dateKey(next))}>›</button>
    </div>
    {bySport.length > 0 ? <>
      {completed > 0 && <dl className="workout-totals">
        <div><dt>Workouts logged</dt><dd>{completed}</dd></div>
        <div><dt>Active days</dt><dd>{activeDates.size}</dd></div>
        {timeCount > 0 && <div><dt>Recorded moving time</dt><dd>{measuredTime > 0 && measuredTime < 60 ? '<1' : Math.round(measuredTime / 60)} min</dd></div>}
        {distanceCount > 0 && <div><dt>Recorded distance</dt><dd>{measuredDistance > 0 && measuredDistance < 100 ? '<0.1' : distance.format(measuredDistance / 1000)} km</dd></div>}
      </dl>}
      {(distanceCount > 0 && distanceCount < completed || timeCount > 0 && timeCount < completed) &&
        <p className="measurement-note">Totals use only workouts with recorded measurements.</p>}
      <details className="disclosure">
        <summary>Workout breakdown</summary>
        <table className="workout-breakdown">
          <thead><tr><th scope="col">Sport</th><th scope="col">Scheduled</th><th scope="col">Completed</th><th scope="col">Skipped</th></tr></thead>
          <tbody>{bySport.map(([sport, totals]) => <tr key={sport}>
            <th scope="row">{sport}</th><td>{totals.Scheduled}</td><td>{totals.Completed}</td><td>{totals.Skipped}</td>
          </tr>)}</tbody>
        </table>
        <button type="button" className="feature-shortcut" onClick={() => onOpenCalendar(day)}>View in Calendar</button>
      </details>
    </> : <p className="empty">{emptyMessage || 'No workout records for this week.'}</p>}
  </section>;
}
