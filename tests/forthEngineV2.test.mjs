import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const source = JSON.parse(await readFile(new URL('./fixtures/forth-engine-2-snapshot.json', import.meta.url), 'utf8'));
const server = await createServer({
  configFile: false,
  appType: 'custom', optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, ws: false, hmr: false, watch: null },
});
after(() => server.close());
const { evaluateEngine, assessCompletion, classifyRevision } = await server.ssrLoadModule('/packages/engine-core/src/index.ts');

test('plans one bounded, deterministic outdoor schedule for overlapping goals and respects the dance day rule', () => {
  const plan = evaluateEngine(source);
  const run = plan.detailedPlan.sessions.filter(session => session.workout.sport === 'RUN_OUTDOOR');
  assert.equal(plan.detailedPlan.startDate, '2026-12-21');
  assert.equal(plan.detailedPlan.focusEndDate, '2026-12-27');
  assert.equal(plan.detailedPlan.endDate, '2027-01-17');
  assert.equal(plan.profileState, 'CALIBRATING');
  assert.equal(plan.recoveryGuard.state, 'LIMITED_DATA');
  assert.equal(plan.decision.classification, 'REVIEW');
  assert.equal(run.length, 8);
  assert.equal(run[0].date, '2026-12-24');
  assert.ok(run.every(session => new Date(session.date).getUTCDay() !== 3));
  for (const session of run) {
    assert.deepEqual(session.goalIds, ['endurance', 'efficiency']);
    assert.equal(session.workout.maxSessionS, 1800);
    assert.equal(session.workout.maxSessionM, 5000);
    assert.ok(session.workout.steps.every(step => step.intensity?.kind === 'EFFORT'));
  }
  const reordered = structuredClone(source);
  reordered.goals.reverse();
  reordered.profile.availability.reverse();
  reordered.profile.routine.sessions.reverse();
  assert.deepEqual(evaluateEngine(reordered), plan);
});

test('preserves a pre-dance fixed run as a conflict and honors explicit dance overrides', () => {
  const input = structuredClone(source);
  input.calendar.danceOverrides = [{ date: '2026-12-31', scheduled: false }];
  input.calendar.fixed = [{ id: 'protected', date: '2026-12-23', run: true, dose: { totalS: 1500, runM: 2400 } }];
  const result = evaluateEngine(input);
  assert.ok(result.detailedPlan.fixedConflicts.some(issue => issue.fixedId === 'protected' && issue.code === 'DANCE_PRECEDING_DAY'));
  assert.ok(result.detailedPlan.sessions.some(session => session.date === '2026-12-30' && session.workout.sport === 'RUN_OUTDOOR'));
  assert.ok(result.detailedPlan.sessions.every(session => session.date !== '2026-12-23' || session.workout.sport !== 'RUN_OUTDOOR'));
});

test('does not invent an approved routine, and manual mode does not create sessions', () => {
  const blank = structuredClone(source);
  blank.profile.routine = null;
  const needsRoutine = evaluateEngine(blank);
  assert.equal(needsRoutine.profileState, 'OBSERVING');
  assert.deepEqual(needsRoutine.detailedPlan.sessions, []);
  assert.ok(needsRoutine.detailedPlan.planningReasons.includes('APPROVED_ROUTINE_REQUIRED'));

  const manual = structuredClone(source);
  manual.profile.mode = 'MANUAL';
  assert.deepEqual(evaluateEngine(manual).detailedPlan.sessions, []);
});

test('ignores later observations but blocks a known pain report and keeps races as forecast markers', () => {
  const input = structuredClone(source);
  input.goals.push({ id: 'race', sport: 'RUN_OUTDOOR', kind: 'RACE', priority: 5, eventDate: '2027-05-01', targetTimeS: 4200 });
  input.wellness = [{ day: input.localToday, measuredAt: '2026-12-20T12:00:00Z', knownAt: '2026-12-20T22:00:00Z', selfReport: 'PAIN' }];
  const beforeReport = evaluateEngine(input);
  assert.equal(beforeReport.decision.classification, 'REVIEW');
  assert.deepEqual(beforeReport.macroForecast.races, [{ goalId: 'race', date: '2027-05-01', priority: 5 }]);
  input.cutoff = '2026-12-20T23:00:00Z';
  const afterReport = evaluateEngine(input);
  assert.equal(afterReport.decision.classification, 'BLOCK');
  assert.equal(afterReport.recoveryGuard.state, 'STOP_REVIEW');
  assert.deepEqual(afterReport.detailedPlan.sessions, []);
  assert.deepEqual(afterReport.macroForecast.races, beforeReport.macroForecast.races);
});

test('resolves stale, first, immutable and narrowly authorized date changes distinctly', () => {
  const approved = { id: 'easy', date: '2026-12-25', programKey: 'program:1' };
  const moved = { ...approved, date: '2026-12-26' };
  const input = {
    mode: 'GUIDED', localToday: source.localToday, cutoff: source.cutoff, guard: 'NO_EXTRA_CAUTION',
    actualBaseId: 'approved-v1', expectedBaseId: 'approved-v1', current: [approved], approved: [approved],
    proposed: [moved], constraintIssues: [], policy: { allowSingleNonKeyMove: true },
  };
  assert.equal(classifyRevision(input).classification, 'AUTO');
  assert.equal(classifyRevision({ ...input, mode: 'MANUAL' }).classification, 'REVIEW');
  assert.equal(classifyRevision({ ...input, actualBaseId: null, expectedBaseId: null }).reason, 'FIRST_PLAN');
  assert.equal(classifyRevision({ ...input, actualBaseId: 'new-base' }).reason, 'STALE_REVISION');
  assert.equal(classifyRevision({ ...input, current: [{ ...approved, pinned: true }] }).classification, 'BLOCK');
  assert.equal(classifyRevision({ ...input, current: [moved], proposed: [{ ...approved, date: '2026-12-27' }] }).classification, 'REVIEW');
  assert.equal(classifyRevision({ ...input, policy: { allowSingleNonKeyMove: true, lastAutoMoveAt: '2026-12-20T08:00:00Z' } }).classification, 'REVIEW');
});

test('keeps missing workouts uncertain without a match or an explicit response', () => {
  const time = { cutoff: '2026-12-22T23:00:00Z', dueDayEndsAt: '2026-12-20T23:00:00Z' };
  assert.equal(assessCompletion({ ...time, cutoff: '2026-12-21T12:00:00Z', coverage: 'CONFIRMED' }), 'PENDING');
  assert.equal(assessCompletion({ ...time, coverage: 'RESTRICTED' }), 'UNKNOWN');
  assert.equal(assessCompletion({ ...time, coverage: 'CONFIRMED' }), 'UNKNOWN_NEEDS_CONFIRMATION');
  assert.equal(assessCompletion({ ...time, coverage: 'CONFIRMED', explicitStatus: 'EXEMPT' }), 'EXEMPT');
  assert.equal(assessCompletion({ ...time, coverage: 'RESTRICTED', matched: true }), 'DONE_MATCHED');
});

test('connects a verified completion and its segment evidence without scoring incomplete inputs', () => {
  const input = structuredClone(source);
  const { workout } = evaluateEngine(source).detailedPlan.sessions.find(session => session.workout.sport === 'RUN_OUTDOOR');
  const knownAt = '2026-12-19T14:00:00Z';
  const activityId = JSON.stringify(['external', 'synthetic-run-19']);
  input.activitySummaries = [{ userId: input.userId, source: 'synthetic-watch', sourceId: '19', externalIdentity: 'synthetic-run-19',
    localDate: '2026-12-19', knownAt, sport: 'RUN_OUTDOOR', classification: 'EASY', sessionS: { value: 1800, quality: 'HIGH' },
    distanceM: { value: 3600, quality: 'HIGH' } }];
  input.activityAnalysis = {
    plan: { userId: input.userId, sessions: [{ id: 'approved-easy', date: '2026-12-19', workout }] },
    links: [{ sessionId: 'approved-easy', activityId, source: 'MANUAL' }],
    segments: [{ sessionId: 'approved-easy', activityId, mappings: [{ path: '/main', startSample: 300, endSample: 1500,
      source: 'EXPLICIT_MAPPING', quality: 'HIGH', elapsedS: 1200, movingS: 1200, distanceM: 2400 }] }],
  };
  input.scoreInputs = { protocolId: 'synthetic-v1' };
  const report = evaluateEngine(input);
  assert.equal(report.workoutAnalysis.sessions[0].status, 'DONE_MATCHED');
  assert.equal(report.workoutAnalysis.sessions[0].durationS.adherence, 1);
  assert.equal(report.segmentResults[0].segments.matchedSteps, 1);
  assert.equal(report.insights[0].activityId, activityId);
  assert.ok(report.insights[0].facts.some(fact => fact.code === 'RECORDED_DISTANCE' && fact.values.distance === 3600));
  assert.equal(report.score.value, null);
  assert.equal(report.score.status, 'COLLECTING_DATA');
});
