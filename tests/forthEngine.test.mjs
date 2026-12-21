import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const server = await createServer({
  configFile: false,
  appType: 'custom', optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, hmr: false, watch: null },
});
after(() => server.close());
const { generateWorkoutPlan } = await server.ssrLoadModule('/src/forthEngine.ts');

const goal = (id, sport, priority = 'Medium') => ({ id, sport, priority, name: id });
const entry = (day, sport, flags = {}) => ({ id: day + sport, day, sport, ...flags });
const availability = (...slots) => slots.map(([weekday, minutes]) => ({ weekday, minutes }));
const profile = (availability, equipment = []) => ({ availability, equipment, constraints: '' });
const input = (overrides = {}) => ({
  today: '2026-12-20',
  profile: profile(availability([1, 30], [3, 45], [5, 40])),
  goals: [goal('run', 'Run', 'High')],
  entries: [],
  personalEvents: [],
  dancePlan: { dates: new Map(), defaults: [] },
  ...overrides,
});

test('returns the missing inputs separately from a saved profile with no available days', () => {
  const blank = generateWorkoutPlan(input({ profile: null, goals: [] }));
  assert.deepEqual(blank.missing, ['training-profile', 'sport-goals']);
  assert.deepEqual(blank.workouts, []);
  const unavailable = generateWorkoutPlan(input({ profile: profile([]) }));
  assert.deepEqual(unavailable.missing, []);
  assert.equal(unavailable.goalSummary[0].limitation, 'no-availability');
});

test('keeps commitments, recurring dance, existing workouts and skipped dates free of new proposals', () => {
  const plan = generateWorkoutPlan(input({
    personalEvents: [{ id: 'event', name: 'Dinner', day: '2026-12-21' }],
    dancePlan: { dates: new Map(), defaults: ['Friday'] },
    entries: [entry('2026-12-23', 'Walk', { skipped: true }), entry('2026-12-28', 'Run', { planned: true })],
  }));
  assert.deepEqual(plan.workouts.map(workout => workout.day), ['2026-12-30']);
  assert.equal(plan.goalSummary[0].existing, 1);
});

test('records a neighbouring dance date even at the far edge of the proposal', () => {
  const plan = generateWorkoutPlan(input({
    profile: profile(availability([7, 30])),
    dancePlan: { dates: new Map([['2027-01-04', true]]), defaults: [] },
  }));
  assert.deepEqual(plan.workouts.map(workout => workout.day), ['2026-12-27', '2027-01-03']);
  assert.deepEqual(plan.workouts[1].reason.nearbyDance, ['2027-01-04']);
});

test('prefers the larger time window and leaves a day between new workouts', () => {
  const plan = generateWorkoutPlan(input({ profile: profile(availability([1, 30], [2, 45], [3, 40])) }));
  assert.deepEqual(plan.workouts.map(workout => [workout.day, workout.availableMinutes]), [
    ['2026-12-22', 45], ['2026-12-29', 45],
  ]);
});

test('includes existing sessions in weighted allocation and treats goals for the same sport as one group', () => {
  const plan = generateWorkoutPlan(input({
    goals: [goal('run-2', 'Run', 'Low'), goal('strength', 'Strength training'), goal('run-1', 'Run', 'High')],
    entries: [entry('2026-12-22', 'Run', { planned: true }), entry('2026-12-24', 'Run', { planned: true })],
  }));
  assert.equal(plan.workouts[0].sport, 'Strength training');
  const running = plan.workouts.find(workout => workout.sport === 'Run');
  assert.deepEqual(running.goalIds, ['run-1', 'run-2']);
  assert.equal(running.reason.existingWorkouts, 2);
  assert.equal(running.reason.priority, 'High');
});

test('recognises equipment, reports uncovered goals and preserves notes for review', () => {
  const plan = generateWorkoutPlan(input({
    goals: [goal('bike', 'Indoor cycling'), goal('swim', 'Indoor swimming'), goal('dance', 'Folk dance')],
    profile: { ...profile(availability([1, 30]), ['stationary-bike']), constraints: 'Evenings only.' },
  }));
  assert.deepEqual(plan.workouts.map(workout => workout.sport), ['Indoor cycling', 'Indoor cycling']);
  assert.equal(plan.goalSummary.find(goal => goal.sport === 'Indoor swimming').limitation, 'pool-required');
  assert.equal(plan.goalSummary.find(goal => goal.sport === 'Folk dance').limitation, 'no-dance-booked');
  assert.equal(plan.planningNotes, 'Evenings only.');
});

test('uses dated exceptions to resolve weekly dance and counts existing dance toward that goal', () => {
  const plan = generateWorkoutPlan(input({
    goals: [goal('dance', 'Folk dance'), goal('run', 'Run')],
    profile: profile(availability([5, 35])),
    dancePlan: { dates: new Map([['2026-12-25', false]]), defaults: ['Friday'] },
  }));
  assert.deepEqual(plan.workouts.map(workout => workout.day), ['2026-12-25']);
  assert.equal(plan.goalSummary.find(goal => goal.sport === 'Folk dance').existing, 1);
});

test('is deterministic across year boundaries and leaves the input objects intact', () => {
  const args = input({
    today: '2026-12-28',
    goals: [goal('walk', 'Walk'), goal('run', 'Run')],
    entries: [entry('2027-01-03', 'Walk', { planned: true })],
  });
  const before = structuredClone(args);
  const plan = generateWorkoutPlan(args);
  assert.equal(plan.start, '2026-12-29');
  assert.equal(plan.end, '2027-01-11');
  assert.deepEqual(generateWorkoutPlan({ ...args, goals: [...args.goals].reverse() }), plan);
  assert.deepEqual(args, before);
});
