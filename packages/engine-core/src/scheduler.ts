import { compareText, dayNumber, localDate as dateKey } from './dates';

const metrics = ['totalS', 'runS', 'runM', 'impactS', 'moderateRunS', 'highRunS', 'strengthS'] as const;

export type DoseMetric = typeof metrics[number];
export type ScheduleDose = { totalS: number | null } & Partial<Record<Exclude<DoseMetric, 'totalS'>, number | null>>;

export type DayAvailability = {
  date: string;
  availableS: number;
  reservedS?: number;
};

type SessionFlags = {
  run?: boolean;
  principal?: boolean;
  demanding?: boolean;
  lowerStrength?: boolean;
  long?: boolean;
};

export type FixedSession = SessionFlags & {
  id: string;
  date: string;
  dose: ScheduleDose;
  actual?: boolean;
  occupiesDay?: boolean;
};

export type ScheduleCandidate = SessionFlags & {
  id: string;
  dose: ScheduleDose;
  dates?: readonly string[];
  utility?: number;
};

export type ScheduleRole = {
  id: string;
  candidates: readonly ScheduleCandidate[];
  dates?: readonly string[];
  preferredDates?: readonly string[];
  utility?: number;
  protected?: boolean;
};

export type ScheduleCaps = {
  rolling: Partial<Record<DoseMetric, number>>;
  maxRunsIn7Days?: number;
  maxDemandingIn7Days?: number;
  minRestDaysIn7Days?: number;
  maxRunS?: number;
  maxRunM?: number;
  maxLongS?: number;
  maxLongM?: number;
};

export type ScheduleInput = {
  startDate: string;
  endDate: string;
  availability: readonly DayAvailability[];
  danceDates: readonly string[];
  fixed: readonly FixedSession[];
  roles: readonly ScheduleRole[];
  caps: ScheduleCaps;
  blockedDates?: readonly string[];
  beamWidth?: number;
  nodeBudget?: number;
};

export type ScheduledSession = { roleId: string; candidateId: string; date: string };

export type ScheduleIssueCode = 'OUTSIDE_HORIZON' | 'UNKNOWN_CANDIDATE' | 'DUPLICATE_ROLE' | 'ROLE_DATE'
  | 'NO_CANDIDATE' | 'BLOCKED_DATE' | 'NO_AVAILABILITY' | 'DAY_TIME_CAP' | 'UNKNOWN_DOSE' | 'DANCE_PRECEDING_DAY'
  | 'RUN_DAY_CAP' | 'PRINCIPAL_DAY_CAP' | 'DEMANDING_DAY_CAP' | 'ADJACENT_DEMANDING' | 'LOWER_STRENGTH_CONFLICT'
  | 'SINGLE_RUN_CAP' | 'LONG_SESSION_CAP' | 'ROLLING_DOSE_CAP' | 'ROLLING_RUN_CAP' | 'ROLLING_DEMANDING_CAP'
  | 'ROLLING_REST_MINIMUM' | 'SOLVER_BUDGET' | 'COMPETING_ROLES';

export type ScheduleIssue = { code: ScheduleIssueCode; date?: string; roleId?: string; fixedId?: string; metric?: DoseMetric };

export type ScheduleResult = {
  status: 'COMPLETE' | 'PARTIAL_VALIDATED' | 'BUDGET_EXHAUSTED' | 'NO_SOLUTION';
  sessions: ScheduledSession[];
  unscheduled: { roleId: string; reasons: ScheduleIssueCode[] }[];
  fixedConflicts: ScheduleIssue[];
  exploredNodes: number;
};

type Session = SessionFlags & { dose: ScheduleDose; occupiesDay?: boolean };
type Calendar = ReadonlyMap<number, readonly Session[]>;
type Role = {
  source: ScheduleRole;
  dates: ReadonlySet<number> | null;
  preferredDates: ReadonlySet<number>;
  candidates: ReadonlyMap<string, { source: ScheduleCandidate; dates: ReadonlySet<number> | null }>;
};
type Context = {
  start: number;
  end: number;
  availability: ReadonlyMap<number, number>;
  blocked: ReadonlySet<number>;
  noRun: ReadonlySet<number>;
  fixed: Calendar;
  fixedSessions: { day: number; source: FixedSession }[];
  roles: ReadonlyMap<string, Role>;
  caps: ScheduleCaps;
  doseCaps: ReadonlyArray<readonly [DoseMetric, number]>;
};

function optionalDays(dates: readonly string[] | undefined) {
  return dates === undefined ? null : new Set(dates.map(dayNumber));
}

function checkDose(dose: ScheduleDose, candidate: boolean) {
  for (const metric of metrics) {
    const value = dose[metric];
    if (value === undefined && metric !== 'totalS') continue;
    if (value === null && (!candidate || metric !== 'totalS')) continue;
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > Number.MAX_SAFE_INTEGER) {
      throw new RangeError(`Invalid dose: ${metric}`);
    }
  }
  if (candidate && dose.totalS === 0) throw new RangeError('A candidate needs a positive upper duration.');
}

function checkNonnegative(value: number, label: string) {
  if (!Number.isFinite(value) || value < 0 || value > Number.MAX_SAFE_INTEGER) throw new RangeError(`Invalid ${label}`);
}

function prepare(input: ScheduleInput): Context {
  const start = dayNumber(input.startDate);
  const end = dayNumber(input.endDate);
  if (end < start || end - start >= 28 || input.endDate > '9999-12-25') throw new RangeError('Expected a horizon of 1–28 days.');
  const availability = new Map<number, number>();
  const blocked = new Set(input.blockedDates?.map(dayNumber));
  const noRun = new Set(input.danceDates.map(date => dayNumber(date) - 1));
  for (const day of input.availability) {
    const number = dayNumber(day.date);
    if (availability.has(number)) throw new RangeError('Provide a single availability entry per local date.');
    checkNonnegative(day.availableS, 'availability');
    checkNonnegative(day.reservedS ?? 0, 'reservation');
    availability.set(number, Math.max(0, day.availableS - (day.reservedS ?? 0)));
  }

  const fixed = new Map<number, FixedSession[]>();
  const fixedSessions = [];
  const fixedIds = new Set<string>();
  for (const session of input.fixed) {
    if (!session.id || fixedIds.has(session.id)) throw new RangeError('Each fixed session needs a unique ID.');
    fixedIds.add(session.id);
    checkDose(session.dose, false);
    const day = dayNumber(session.date);
    if (day < start - 6 || day > end + 6) continue;
    const existing = fixed.get(day) ?? [];
    existing.push(session);
    fixed.set(day, existing);
    fixedSessions.push({ day, source: session });
  }
  fixedSessions.sort((a, b) => a.day - b.day || compareText(a.source.id, b.source.id));

  const roles = new Map<string, Role>();
  if (input.roles.length > 56) throw new RangeError('Expected at most 56 planning roles.');
  for (const role of input.roles) {
    if (!role.id || roles.has(role.id)) throw new RangeError('Each role needs a unique ID.');
    checkNonnegative(role.utility ?? 1, 'role utility');
    const candidates = new Map<string, { source: ScheduleCandidate; dates: ReadonlySet<number> | null }>();
    if (role.candidates.length > 224) throw new RangeError('Expected at most 224 candidates per role.');
    for (const candidate of role.candidates) {
      if (!candidate.id || candidates.has(candidate.id)) throw new RangeError('Each role candidate needs a unique ID.');
      checkNonnegative(candidate.utility ?? 1, 'candidate utility');
      checkDose(candidate.dose, true);
      candidates.set(candidate.id, { source: candidate, dates: optionalDays(candidate.dates) });
    }
    roles.set(role.id, { source: role, dates: optionalDays(role.dates), candidates,
      preferredDates: new Set(role.preferredDates?.map(dayNumber)) });
  }

  const doseCaps: [DoseMetric, number][] = [];
  for (const metric of metrics) {
    const cap = input.caps.rolling[metric];
    if (cap === undefined) continue;
    checkNonnegative(cap, `${metric} cap`);
    doseCaps.push([metric, cap]);
  }
  const caps = input.caps;
  for (const cap of [caps.maxRunsIn7Days, caps.maxDemandingIn7Days, caps.minRestDaysIn7Days,
    caps.maxRunS, caps.maxRunM, caps.maxLongS, caps.maxLongM]) {
    if (cap !== undefined) checkNonnegative(cap, 'scheduling cap');
  }
  return { start, end, availability, blocked, noRun, fixed, fixedSessions, roles, caps, doseCaps };
}

function doseValue(session: Session, metric: DoseMetric): number | null {
  const value = session.dose[metric];
  if (value !== undefined) return value;
  if (session.run && (metric === 'runS' || metric === 'impactS')) return session.dose.totalS;
  if (session.run && (metric === 'runM' || (session.demanding && (metric === 'moderateRunS' || metric === 'highRunS')))) return null;
  if (session.lowerStrength && metric === 'strengthS') return session.dose.totalS;
  return 0;
}

function isKeyRun(session: Session) {
  return session.run && (session.demanding || session.long);
}

function singleSessionIssue(caps: ScheduleCaps, session: Session): ScheduleIssue | undefined {
  if (!session.run) return;
  for (const [metric, max, code] of [
    ['runS', caps.maxRunS, 'SINGLE_RUN_CAP'],
    ['runM', caps.maxRunM, 'SINGLE_RUN_CAP'],
    ['runS', session.long ? caps.maxLongS : undefined, 'LONG_SESSION_CAP'],
    ['runM', session.long ? caps.maxLongM : undefined, 'LONG_SESSION_CAP'],
  ] as const) {
    if (max === undefined) continue;
    const dose = doseValue(session, metric);
    if (dose === null) return { code: 'UNKNOWN_DOSE', metric };
    if (dose > max) return { code, metric };
  }
}

function dailyIssue(context: Context, calendar: Calendar, day: number, session: Session): ScheduleIssue | undefined {
  const sameDay = calendar.get(day) ?? [];
  if (context.blocked.has(day)) return { code: 'BLOCKED_DATE' };
  if (session.run && context.noRun.has(day)) return { code: 'DANCE_PRECEDING_DAY' };
  if (Number(Boolean(session.run)) + sameDay.filter(other => other.run).length > 1) return { code: 'RUN_DAY_CAP' };
  if (Number(session.principal !== false) + sameDay.filter(other => other.principal !== false).length > 2) {
    return { code: 'PRINCIPAL_DAY_CAP' };
  }
  if (Number(Boolean(session.demanding)) + sameDay.filter(other => other.demanding).length > 1) {
    return { code: 'DEMANDING_DAY_CAP' };
  }
  if (session.demanding && [day - 1, day + 1].some(near => calendar.get(near)?.some(other => other.demanding))) {
    return { code: 'ADJACENT_DEMANDING' };
  }
  if (sameDay.some(other => (session.lowerStrength && isKeyRun(other)) || (other.lowerStrength && isKeyRun(session)))) {
    return { code: 'LOWER_STRENGTH_CONFLICT' };
  }
  const cap = context.availability.get(day) ?? 0;
  if (cap === 0) return { code: 'NO_AVAILABILITY' };
  let dailyS = session.dose.totalS;
  for (const other of sameDay) {
    if (dailyS === null || other.dose.totalS === null) return { code: 'UNKNOWN_DOSE', metric: 'totalS' };
    dailyS += other.dose.totalS;
  }
  if (dailyS === null) return { code: 'UNKNOWN_DOSE', metric: 'totalS' };
  if (dailyS > cap) return { code: 'DAY_TIME_CAP', metric: 'totalS' };
}

function rollingIssue(context: Context, calendar: Calendar, end: number, extra?: { day: number; session: Session }): ScheduleIssue | undefined {
  const sums = context.doseCaps.map(() => 0);
  let runCount = 0;
  let exerciseDays = 0;
  let demandingDays = 0;
  for (let day = end - 6; day <= end; day++) {
    const scheduled = calendar.get(day) ?? [];
    const sessions = extra?.day === day ? [...scheduled, extra.session] : scheduled;
    if (sessions.some(item => item.occupiesDay !== false)) exerciseDays++;
    if (sessions.some(item => item.demanding)) demandingDays++;
    for (const session of sessions) {
      if (session.dose.totalS === null) return { code: 'UNKNOWN_DOSE', metric: 'totalS', date: dateKey(end) };
      if (session.run) runCount++;
      for (const [index, [metric]] of context.doseCaps.entries()) {
        const value = doseValue(session, metric);
        if (value === null) return { code: 'UNKNOWN_DOSE', metric, date: dateKey(end) };
        sums[index] += value;
      }
    }
  }

  for (const [index, [metric, cap]] of context.doseCaps.entries()) {
    if (sums[index] > cap) return { code: 'ROLLING_DOSE_CAP', metric, date: dateKey(end) };
  }
  if (runCount > (context.caps.maxRunsIn7Days ?? Infinity)) return { code: 'ROLLING_RUN_CAP', date: dateKey(end) };
  if (demandingDays > Math.min(2, context.caps.maxDemandingIn7Days ?? 2)) {
    return { code: 'ROLLING_DEMANDING_CAP', date: dateKey(end) };
  }
  if (7 - exerciseDays < Math.max(1, context.caps.minRestDaysIn7Days ?? 1)) {
    return { code: 'ROLLING_REST_MINIMUM', date: dateKey(end) };
  }
}

function placementIssue(context: Context, calendar: Calendar, day: number, session: Session): ScheduleIssue | undefined {
  const issue = singleSessionIssue(context.caps, session) ?? dailyIssue(context, calendar, day, session);
  if (issue) return issue;
  for (let end = day; end <= day + 6; end++) {
    const conflict = rollingIssue(context, calendar, end, { day, session });
    if (conflict) return conflict;
  }
}

function datePermitted(day: number, role: Role, candidateDates: ReadonlySet<number> | null) {
  return (!role.dates || role.dates.has(day)) && (!candidateDates || candidateDates.has(day));
}

function addSession(calendar: Calendar, day: number, session: Session): Calendar {
  const next = new Map(calendar);
  next.set(day, [...(calendar.get(day) ?? []), session]);
  return next;
}

function fixedConflicts(context: Context): ScheduleIssue[] {
  const issues: ScheduleIssue[] = [];
  for (const { day, source } of context.fixedSessions) {
    if (source.actual || day < context.start || day > context.end) continue;
    const sameDay = context.fixed.get(day)!;
    const without = new Map(context.fixed);
    without.set(day, sameDay.filter(session => session !== source));
    const issue = singleSessionIssue(context.caps, source) ?? dailyIssue(context, without, day, source);
    if (issue) issues.push({ ...issue, date: source.date, fixedId: source.id });
  }
  for (let end = context.start; end <= context.end + 6; end++) {
    const issue = rollingIssue(context, context.fixed, end);
    if (issue) issues.push(issue);
  }
  return issues;
}

function validate(context: Context, sessions: readonly ScheduledSession[]): ScheduleIssue[] {
  const issues: ScheduleIssue[] = [];
  const usedRoles = new Set<string>();
  let calendar = context.fixed;
  const ordered = [...sessions].sort(compareSession);
  for (const { roleId, candidateId, date } of ordered) {
    const role = context.roles.get(roleId);
    const candidate = role?.candidates.get(candidateId);
    const day = dayNumber(date);
    if (!role || !candidate) issues.push({ code: 'UNKNOWN_CANDIDATE', roleId, date });
    else if (usedRoles.has(roleId)) issues.push({ code: 'DUPLICATE_ROLE', roleId, date });
    else if (day < context.start || day > context.end) issues.push({ code: 'OUTSIDE_HORIZON', roleId, date });
    else if (!datePermitted(day, role, candidate.dates)) issues.push({ code: 'ROLE_DATE', roleId, date });
    else {
      const issue = placementIssue(context, calendar, day, candidate.source);
      if (issue) issues.push({ date, ...issue, roleId });
      calendar = addSession(calendar, day, candidate.source);
      usedRoles.add(roleId);
    }
  }
  return issues;
}

export function validateSchedule(input: ScheduleInput, sessions: readonly ScheduledSession[]): ScheduleIssue[] {
  const context = prepare(input);
  return [...fixedConflicts(context), ...validate(context, sessions)];
}

type Placement = { day: number; session: ScheduledSession; candidate: ScheduleCandidate; utility: number; preferred: boolean };
type Task = { role: Role; options: Placement[]; reasons: Set<ScheduleIssueCode> };
type State = { calendar: Calendar; sessions: ScheduledSession[]; protectedCount: number;
  utility: number; stress: number; totalS: number; preferred: number };

function compareSession(a: ScheduledSession, b: ScheduledSession) {
  return compareText(a.date, b.date) || compareText(a.roleId, b.roleId) || compareText(a.candidateId, b.candidateId);
}

function compareStates(a: State, b: State) {
  const rank = b.protectedCount - a.protectedCount || b.utility - a.utility || a.stress - b.stress
    || a.totalS - b.totalS || b.preferred - a.preferred;
  if (rank) return rank;
  for (let index = 0; index < Math.min(a.sessions.length, b.sessions.length); index++) {
    const order = compareSession(a.sessions[index], b.sessions[index]);
    if (order) return order;
  }
  return a.sessions.length - b.sessions.length;
}

function tasksFor(context: Context): Task[] {
  const tasks: Task[] = [];
  for (const role of context.roles.values()) {
    const options: Placement[] = [];
    const reasons = new Set<ScheduleIssueCode>();
    for (let day = context.start; day <= context.end; day++) {
      const optionsToday: Placement[] = [];
      for (const { source: candidate, dates } of role.candidates.values()) {
        if (!datePermitted(day, role, dates)) continue;
        const issue = placementIssue(context, context.fixed, day, candidate);
        if (issue) reasons.add(issue.code);
        else optionsToday.push({ day, session: { roleId: role.source.id, candidateId: candidate.id, date: dateKey(day) },
          candidate, utility: (role.source.utility ?? 1) * (candidate.utility ?? 1), preferred: role.preferredDates.has(day) });
      }
      optionsToday.sort((a, b) => b.utility - a.utility || (a.candidate.dose.totalS ?? 0) - (b.candidate.dose.totalS ?? 0)
        || compareSession(a.session, b.session));
      options.push(...optionsToday.slice(0, 8));
    }
    if (!options.length && !reasons.size) reasons.add(role.candidates.size ? 'ROLE_DATE' : 'NO_CANDIDATE');
    options.sort((a, b) => b.utility - a.utility || Number(b.preferred) - Number(a.preferred)
      || (a.candidate.dose.totalS ?? 0) - (b.candidate.dose.totalS ?? 0) || compareSession(a.session, b.session));
    tasks.push({ role, options, reasons });
  }
  return tasks.sort((a, b) => Number(Boolean(b.role.source.protected)) - Number(Boolean(a.role.source.protected))
    || a.options.length - b.options.length || (b.role.source.utility ?? 1) - (a.role.source.utility ?? 1)
    || compareText(a.role.source.id, b.role.source.id));
}

function extend(state: State, placement: Placement, protectedRole: boolean): State {
  const { day, session, candidate } = placement;
  const stress = [day - 1, day, day + 1].reduce((sum, date) => sum
    + (state.calendar.get(date)?.filter(other => other.occupiesDay !== false).length ?? 0), 0);
  return {
    calendar: addSession(state.calendar, day, candidate),
    sessions: [...state.sessions, session].sort(compareSession),
    protectedCount: state.protectedCount + Number(protectedRole),
    utility: state.utility + placement.utility,
    stress: state.stress + stress,
    totalS: state.totalS + (candidate.dose.totalS ?? 0),
    preferred: state.preferred + Number(placement.preferred),
  };
}

function searchLimit(value: number, ceiling: number): number {
  if (!Number.isInteger(value) || value < 1 || value > ceiling) throw new RangeError('Invalid solver limit.');
  return value;
}

export function schedule(input: ScheduleInput): ScheduleResult {
  const beamWidth = searchLimit(input.beamWidth ?? 64, 128);
  const nodeBudget = searchLimit(input.nodeBudget ?? 30_000, 100_000);
  const context = prepare(input);
  const tasks = tasksFor(context);
  const empty: State = { calendar: context.fixed, sessions: [], protectedCount: 0, utility: 0, stress: 0, totalS: 0, preferred: 0 };
  let frontier = [empty];
  let exploredNodes = 0;
  let exhausted = false;

  for (const task of tasks) {
    if (!task.options.length) continue;
    // Keeping each parent is the explicit skip branch. Trim each batch to bound live state size.
    let next = frontier.slice();
    for (const state of frontier) {
      for (const placement of task.options) {
        if (exploredNodes === nodeBudget) {
          exhausted = true;
          break;
        }
        exploredNodes++;
        if (!placementIssue(context, state.calendar, placement.day, placement.candidate)) {
          next.push(extend(state, placement, Boolean(task.role.source.protected)));
        }
      }
      next = next.sort(compareStates).slice(0, beamWidth);
      if (exhausted) break;
    }
    frontier = next;
    if (exhausted) break;
  }

  const best = frontier.find(state => validate(context, state.sessions).length === 0) ?? empty;
  const baseline = fixedConflicts(context);
  const chosen = new Set(best.sessions.map(session => session.roleId));
  const unscheduled = tasks.filter(task => !chosen.has(task.role.source.id)).map(task => {
    const reasons = new Set(task.reasons);
    let compatible = false;
    for (const placement of task.options) {
      const issue = placementIssue(context, best.calendar, placement.day, placement.candidate);
      if (issue) reasons.add(issue.code);
      else compatible = true;
    }
    if (compatible || !reasons.size) reasons.add(exhausted ? 'SOLVER_BUDGET' : 'COMPETING_ROLES');
    return { roleId: task.role.source.id, reasons: [...reasons].sort(compareText) };
  }).sort((a, b) => compareText(a.roleId, b.roleId));
  const status = exhausted ? 'BUDGET_EXHAUSTED'
    : !unscheduled.length && !baseline.length ? 'COMPLETE'
      : best.sessions.length ? 'PARTIAL_VALIDATED' : 'NO_SOLUTION';
  return { status, sessions: best.sessions, unscheduled, fixedConflicts: baseline, exploredNodes };
}
