import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const server = await createServer({
  configFile: false,
  appType: 'custom', optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, ws: false, hmr: false, watch: null },
});
after(() => server.close());
const { schedule, validateSchedule } = await server.ssrLoadModule('/packages/engine-core/src/scheduler.ts');

const monday = '2026-12-21';
const thursday = '2026-12-24';
const friday = '2026-12-25';
const saturday = '2026-12-26';
const sunday = '2026-12-27';
const nextMonday = '2026-12-28';
const nextTuesday = '2026-12-29';
const open = (...dates) => dates.map(date => ({ date, availableS: 3600 }));
const run = (id = 'easy', extra = {}) => ({ id, run: true, dose: { totalS: 1800, runM: 3000 }, ...extra });
const strength = (id = 'upper', extra = {}) => ({ id, dose: { totalS: 1200, strengthS: 1200 }, ...extra });
const role = (id, dates, candidate = run()) => ({ id, dates, candidates: [candidate] });
const placement = (roleId, date, candidateId = 'easy') => ({ roleId, date, candidateId });
const base = (fields = {}) => ({
  startDate: monday, endDate: sunday, availability: open(monday, friday, saturday, sunday),
  danceDates: [], fixed: [], roles: [], caps: { rolling: {} }, ...fields,
});

test('protects only the date before each dance occurrence, including an occurrence beyond the horizon', () => {
  const roles = [role('Friday', [friday]), role('Saturday', [saturday]), role('Sunday', [sunday])];
  const oneDance = schedule(base({ danceDates: [saturday], roles }));
  assert.deepEqual(oneDance.sessions, [placement('Saturday', saturday), placement('Sunday', sunday)]);
  assert.deepEqual(oneDance.unscheduled, [{ roleId: 'Friday', reasons: ['DANCE_PRECEDING_DAY'] }]);
  const twoDances = schedule(base({ danceDates: [saturday, sunday], roles }));
  assert.deepEqual(twoDances.sessions, [placement('Sunday', sunday)]);
  const beyond = schedule(base({ danceDates: [nextMonday], roles: [role('Sunday', [sunday])] }));
  assert.deepEqual(beyond.unscheduled, [{ roleId: 'Sunday', reasons: ['DANCE_PRECEDING_DAY'] }]);
});

test('accepts two compatible main sessions while budgets and known reservations still apply', () => {
  const roles = [role('run', [monday]), role('upper', [monday], strength()), role('support', [monday], strength('core'))];
  const input = base({ roles, caps: { rolling: { totalS: 3600 } },
    availability: [{ date: monday, availableS: 4200, reservedS: 1200 }] });
  const result = schedule(input);
  assert.equal(result.sessions.length, 2);
  assert.equal(result.status, 'PARTIAL_VALIDATED');
  assert.deepEqual(result.unscheduled[0].reasons, ['PRINCIPAL_DAY_CAP']);
  assert.deepEqual(validateSchedule(input, result.sessions), []);
  assert.equal(validateSchedule(input, [placement('run', monday), placement('upper', monday, 'upper'),
    placement('support', monday, 'core')])[0].code, 'PRINCIPAL_DAY_CAP');
  const tooShort = { ...input, availability: [{ date: monday, availableS: 3600, reservedS: 900 }] };
  assert.equal(validateSchedule(tooShort, [placement('run', monday), placement('upper', monday, 'upper')])[0].code,
    'DAY_TIME_CAP');
  const duplicateRun = { ...input, roles: [role('run1', [monday]), role('run2', [monday])] };
  assert.equal(validateSchedule(duplicateRun, [placement('run1', monday), placement('run2', monday)])[0].code,
    'RUN_DAY_CAP');
});

test('independently validates every rolling window with historical and future dose', () => {
  const proposed = [role('Friday', [friday]), role('Sunday', [sunday])];
  const fixed = [
    { id: 'actual', date: '2026-12-19', actual: true, run: true, dose: { totalS: 1200, runM: 2000 } },
    { id: 'future-pin', date: nextTuesday, run: true, dose: { totalS: 2100, runM: 3500 } },
  ];
  const input = base({ roles: proposed, fixed, caps: { rolling: { runM: 9000 } } });
  for (const session of [placement('Friday', friday), placement('Sunday', sunday)]) {
    assert.deepEqual(validateSchedule(input, [session]), []);
  }
  const invalid = validateSchedule(input, [placement('Friday', friday), placement('Sunday', sunday)]);
  assert.deepEqual(invalid, [{ code: 'ROLLING_DOSE_CAP', date: nextTuesday, metric: 'runM', roleId: 'Sunday' }]);
  const planned = schedule(input);
  assert.equal(planned.sessions.length, 1);
  assert.deepEqual(planned.unscheduled[0].reasons, ['ROLLING_DOSE_CAP']);

  const unknown = schedule(base({ roles: [role('monday', [monday])],
    fixed: [{ id: 'unknown', date: '2026-12-20', actual: true, dose: { totalS: null } }] }));
  assert.equal(unknown.status, 'NO_SOLUTION');
  assert.deepEqual(unknown.unscheduled[0].reasons, ['UNKNOWN_DOSE']);
  assert.equal(unknown.fixedConflicts[0].code, 'UNKNOWN_DOSE');
});

test('honours demanding adjacency, lower-strength compatibility, rolling rest, and work caps', () => {
  const key = run('tempo', { demanding: true, dose: { totalS: 1800, runM: 3000, moderateRunS: 180, highRunS: 420 } });
  const lower = strength('lower', { lowerStrength: true });
  const adjacent = base({ roles: [role('tempo', [sunday], key)],
    fixed: [{ id: 'fixed', date: nextMonday, demanding: true, dose: { totalS: 1200 } }] });
  assert.deepEqual(schedule(adjacent).unscheduled[0].reasons, ['ADJACENT_DEMANDING']);
  const concurrent = base({ roles: [role('tempo', [sunday], key), role('lower', [sunday], lower)] });
  assert.equal(validateSchedule(concurrent, [placement('tempo', sunday, 'tempo'), placement('lower', sunday, 'lower')])[0].code,
    'LOWER_STRENGTH_CONFLICT');
  const ceiling = schedule({ ...adjacent, fixed: [], caps: { rolling: { totalS: 7200, highRunS: 419 } } });
  assert.deepEqual(ceiling.unscheduled[0].reasons, ['ROLLING_DOSE_CAP']);

  const busyDates = [monday, '2026-12-22', '2026-12-23', thursday, friday, saturday];
  const noRest = base({ roles: [role('Sunday', [sunday])],
    fixed: busyDates.map(date => ({ id: date, date, actual: true, dose: { totalS: 600 } })) });
  assert.deepEqual(schedule(noRest).unscheduled[0].reasons, ['ROLLING_REST_MINIMUM']);
});

test('reports an incompatible immutable commitment while checking manual or observation mode', () => {
  const input = base({ danceDates: [saturday], fixed: [{ ...run('pinned'), date: friday }] });
  const result = schedule(input);
  assert.equal(result.status, 'NO_SOLUTION');
  assert.deepEqual(result.sessions, []);
  assert.deepEqual(result.fixedConflicts, [{ code: 'DANCE_PRECEDING_DAY', date: friday, fixedId: 'pinned' }]);
  assert.deepEqual(validateSchedule(input, []), result.fixedConflicts);
  assert.equal(input.fixed[0].date, friday);
});

test('prioritises a protected role, respects candidate-specific dates, and stops at a deterministic search budget', () => {
  const candidate = { ...run('sized'), dates: [monday] };
  const primary = { id: 'z-primary', candidates: [candidate], protected: true };
  const optional = { id: 'a-optional', candidates: [run()], utility: 20 };
  const input = base({ roles: [optional, primary], nodeBudget: 1 });
  const result = schedule(input);
  assert.equal(result.status, 'BUDGET_EXHAUSTED');
  assert.equal(result.exploredNodes, 1);
  assert.deepEqual(result.sessions, [placement('z-primary', monday, 'sized')]);
  assert.deepEqual(validateSchedule(input, result.sessions), []);
  assert.deepEqual(schedule({ ...input, availability: [...input.availability].reverse(), roles: [primary, optional] }), result);
  assert.equal(validateSchedule(input, [placement('z-primary', friday, 'sized')])[0].code, 'ROLE_DATE');
});
