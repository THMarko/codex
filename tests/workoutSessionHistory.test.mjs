import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const vite = await createServer({ configFile: false, appType: 'custom', optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, ws: false, hmr: false, watch: null } });
after(() => vite.close());
const { projectWorkouts } = await vite.ssrLoadModule('/src/training/sessionHistory.ts');
const { bestStrengthPoint, strengthSeries } = await vite.ssrLoadModule('/src/training/programs/gymPerformance.ts');
const { templateFromGymWorkout, templateFromRecordedSets } = await vite.ssrLoadModule('/src/training/programs/gymTemplates.ts');

const id = '00000000-0000-4000-8000-000000000001';
const other = '00000000-0000-4000-8000-000000000002';
const revision = '00000000-0000-4000-8000-000000000003';
const day = '2026-12-29';
const schedule = { entryId: 'cloud-plan/' + id, date: day, sport: 'Run', planRevision: revision, minimumDurationS: 1200 };
const draft = {
  id, status: 'completed', startedAt: day + 'T08:00:00.000Z', finishedAt: day + 'T08:10:00.000Z', timeZone: 'UTC',
  title: 'Morning run', notes: '',
  gymWorkout: { mode: 'scheduled', schedule, day: { id, name: 'Morning run', exercises: [] }, gym: null },
};
const plan = { revisionId: other, sessions: [{ id, day, sport: 'RUN_OUTDOOR', title: 'Morning run' }] };
const activity = { id: other, local_date: day, sport: 'RUN_OUTDOOR', cloudSessionId: id, elapsed_s: 600, moving_s: 590 };

test('retains one stable completed workout across a new plan revision and attaches an authoritative match', () => {
  const manual = { id: 'forth.session.legacy', sport: 'Run', day };
  const entries = projectWorkouts([manual], [activity], plan, [draft]).entries;
  assert.equal(entries.length, 2);
  assert.ok(entries.includes(manual));
  const record = entries.find(row => row.gym);
  assert.equal(record.id, 'gym/' + id);
  assert.equal(record.imported, activity);
  assert.equal(record.completionRatio, .5);
  assert.equal(record.startedAt, draft.startedAt);
  const archived = projectWorkouts([], [activity], null, [draft]);
  assert.equal(archived.entries.length, 1);
  assert.equal(archived.entries[0].id, record.id);
  assert.equal(projectWorkouts([], [{ ...activity, cloudSessionId: undefined }], null, [draft]).entries.length, 2);
});

test('keeps a conflicting local completion accessible without counting the plan twice', () => {
  const authoritative = { ...draft, id: other, gymFinish: 'unlinked' };
  const result = projectWorkouts([], [], plan, [draft, authoritative]);
  assert.deepEqual(result.entries.map(entry => entry.id), ['gym/' + other]);
  assert.deepEqual(result.duplicate.map(entry => entry.id), ['gym/' + id]);
});

test('reuses freestyle exercise structure without making recorded load the next target', () => {
  const added = { id: other, exerciseId: 'test:row', name: 'Row', equipment: 'Dumbbell', measurement: 'Weight + reps' };
  const result = templateFromGymWorkout({ ...draft, title: 'Freestyle workout',
    gymWorkout: { mode: 'freestyle', gym: null, day: { id, name: 'Freestyle workout', exercises: [] } },
    gymAdjustments: { skipped: [], swaps: {}, added: [added] },
    gymSets: [{ exerciseId: other, groupId: other, number: 1, extra: true, value: 13, loadKg: 90, recordedAt: draft.finishedAt }],
  });
  const [exercise] = result.days[0].exercises;
  assert.equal(exercise.exerciseId, added.exerciseId);
  assert.equal(exercise.sets[0].count, 1);
  assert.equal(exercise.sets[0].minimum, 8);
  assert.equal(exercise.sets[0].loadKg, undefined);
});

test('templates from active reviews keep extra sets, distinct loads and performed substitutions', () => {
  const added = { id: other, exerciseId: 'test:push-up', name: 'Push Up', equipment: 'Body weight', measurement: 'Reps' };
  const replacement = { exerciseId: 'test:press', name: 'Press', equipment: 'Dumbbell', measurement: 'Weight + reps' };
  const result = templateFromRecordedSets({ ...draft, status: 'active',
    gymWorkout: { mode: 'freestyle', gym: null, day: { id, name: 'Freestyle', exercises: [] } },
    gymAdjustments: { skipped: [], swaps: { [other]: replacement }, added: [added] },
    gymSets: [{ loadKg: 0 }, { loadKg: 5 }, { loadKg: 5 }, {}, { loadKg: 12.5, value: 6, replacement }].map((set, index) => ({
      exerciseId: other, groupId: other, number: index + 1, value: 8, extra: true, recordedAt: draft.finishedAt, ...set,
    })),
  }, 'Upper Body');
  assert.equal(result.name, 'Upper Body');
  assert.deepEqual(result.days[0].exercises.map(exercise => [
    exercise.exerciseId, exercise.sets.map(set => [set.count, set.loadKg, set.minimum]),
  ]), [['test:push-up', [[1, 0, 8], [2, 5, 8], [1, undefined, 8]]], ['test:press', [[1, 12.5, 6]]]]);
});

test('strength records use stable exercise identity, separate missing and zero load, and reflect actual corrections', () => {
  const makeDraft = (sessionId, name, values) => ({
    ...draft, id: sessionId, gymWorkout: { mode: 'freestyle', gym: null, day: { id, name: 'Freestyle', exercises: [] } },
    gymAdjustments: { added: [{ id: other, exerciseId: 'test:row', name, equipment: 'Dumbbell', measurement: 'Weight + reps' }] },
    gymSets: values.map((fields, index) => ({
      exerciseId: other, groupId: other, number: index + 1, extra: true, value: 8, recordedAt: draft.finishedAt, ...fields,
    })),
  });
  const original = makeDraft(id, 'Row', [{ loadKg: 0 }, {}, { loadKg: 40, type: 'Warm-up' }]);
  const newer = makeDraft(revision, 'Renamed row', [{ loadKg: 17.5 }, { loadKg: 20, value: 10 },
    { loadKg: 21, parts: [{ value: 4 }] }]);
  const records = strengthSeries([original, newer, { ...original, id: other, status: 'active' }]);
  const eight = records.find(entry => entry.metric === 'Load at 8 reps');
  assert.deepEqual(eight.points.map(point => point.value), [0, 17.5]);
  assert.equal(bestStrengthPoint(eight.points, false).sessionId, revision);
  assert.equal(records.find(entry => entry.metric === 'Reps without recorded load').points.length, 1);
  assert.equal(strengthSeries([original], true).find(entry => entry.metric === 'Load at 8 reps').points.length, 2);
  const corrected = makeDraft(revision, 'Renamed row', [{ loadKg: 12 }]);
  const correctedPoints = strengthSeries([original, corrected]).find(entry => entry.metric === 'Load at 8 reps').points;
  assert.equal(bestStrengthPoint(correctedPoints, false).value, 12);
});

test('strength records compare assistance by lower load without merging it with free weights', () => {
  const assisted = {
    ...draft, gymWorkout: { mode: 'freestyle', gym: null, day: { id, name: 'Freestyle', exercises: [] } },
    gymAdjustments: { added: [{ id: other, exerciseId: 'test:pullup', name: 'Assisted pull-up',
      equipment: 'Machine', measurement: 'Assistance + reps' }] },
    gymSets: [12, 0, 7].map((loadKg, index) => ({ exerciseId: other, groupId: other, number: index + 1,
      extra: true, value: 6, loadKg, recordedAt: draft.finishedAt })),
  };
  const [record] = strengthSeries([assisted]);
  assert.equal(record.metric, 'Assistance at 6 reps');
  assert.equal(bestStrengthPoint(record.points, record.lowerIsBetter).value, 0);
});
