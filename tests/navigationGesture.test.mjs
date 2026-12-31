import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gestureAxis, lensCoverage, lensGeometry, lensSettleStretch, springPosition, tabPosition } from '../src/ui/navigationMotion.ts';
import { destinationFor, destinationHref, primaryViews } from '../src/navigation/routes.ts';
import { calendarWorkoutStatus, completionPercent, measuredCompletion } from '../src/training/calendarWorkout.ts';

test('the glass selection stretches during travel and squashes before settling', () => {
  assert.ok(lensSettleStretch(0, 1, .06) > 0);
  assert.ok(lensSettleStretch(0, 1, .18) < 0);
  assert.ok(Math.abs(lensSettleStretch(0, 1, .24)) < .001);
  assert.equal(lensSettleStretch(.08, -1, 0), .08);
  assert.equal(lensSettleStretch(0, 0, .06), 0);
});

test('keeps four primary destinations and safely resolves older links', () => {
  const summary = '/gym/summary?session=00000000-0000-4000-8000-000000000001';
  assert.equal(destinationHref(destinationFor(...summary.split(/(?=\?)/))), summary);
  assert.equal(destinationHref(destinationFor('/gym/summary', '?session=invalid')), '/gym/summary');
  assert.equal(destinationFor('/together').view, 'Together');
  assert.deepEqual(primaryViews, ['Today', 'Training', 'Calendar', 'Progress']);
  assert.deepEqual(destinationFor('/profile/'), { view: 'Settings', section: 'account' });
  assert.deepEqual(destinationFor('/lifestyle'), { view: 'Today', section: 'habits' });
  assert.equal(destinationHref(destinationFor('/lifestyle', '?date=2024-02-29')), '/calendar?date=2024-02-29');
  assert.equal(destinationHref(destinationFor('/calendar', '?date=2026-02-29&section=integrations')), '/calendar');
  assert.equal(destinationHref(destinationFor('/settings', '?section=appearance&next=https://other.example')),
    '/settings?section=appearance');
});

test('Calendar uses comparable recorded time for partials and keeps planned, unconfirmed, and skipped distinct', () => {
  const timed = { sport: 'RUN_OUTDOOR', steps: [{ kind: 'SEGMENT', end: { by: 'TIME' } }], durationRangeS: [1800, 2100] };
  const activity = { sport: 'RUN_OUTDOOR', moving_s: 1310, elapsed_s: 1350 };
  const day = '2026-12-26';
  assert.equal(measuredCompletion(timed, activity), .75);
  assert.equal(measuredCompletion(timed, { ...activity, moving_s: 400 }), undefined);
  assert.equal(measuredCompletion(timed, { ...activity, moving_s: 1800, elapsed_s: 1800 }), undefined);
  assert.equal(measuredCompletion(timed, { ...activity, sport: 'RUN_INDOOR' }), undefined);
  assert.equal(measuredCompletion({ ...timed, steps: [{ kind: 'SEGMENT', end: { by: 'DISTANCE' } }] }, activity), undefined);
  assert.equal(calendarWorkoutStatus({ day, planned: true }, '2026-12-25'), 'Planned');
  assert.equal(calendarWorkoutStatus({ day, planned: true }, '2026-12-27'), 'Unconfirmed');
  assert.equal(calendarWorkoutStatus({ day, skipped: true }, day), 'Skipped');
  assert.equal(calendarWorkoutStatus({ day, completionRatio: .75 }, day), 'Partially completed');
  assert.equal(completionPercent(.999), 99);
});

test('locks horizontal swipes while leaving vertical and small pointer movements alone', () => {
  assert.equal(gestureAxis(-15, 5), 'horizontal');
  assert.equal(gestureAxis(15, -5), 'horizontal');
  assert.equal(gestureAxis(4, -25), 'vertical');
  assert.equal(gestureAxis(11, 10), 'pending');
  assert.equal(gestureAxis(7, 0), 'pending');
});

test('keeps an off-center grip when starting on the capsule and matches the pointer after a short move', () => {
  assert.equal(tabPosition(1.25, 1.25, -.25, 4), 1);
  assert.ok(tabPosition(1.45, 1.25, -.25, 4) < 1.45);
  assert.equal(tabPosition(2, 1.25, -.25, 4), 2);
  assert.ok(tabPosition(-20, 0, 0, 4) > -.22);
  assert.ok(tabPosition(25, 4, 0, 4) < 4.22);
});

test('holds the deformed capsule within the dock and continuously lights the tabs it covers', () => {
  for (const at of [-.2, 0, 2.36, 4, 4.2]) {
    for (const stretch of [-.12, 0, .16]) {
      const { left, width } = lensGeometry(at, stretch, 4);
      assert.ok(left + .5 - width / 2 >= -1e-12);
      assert.ok(left + .5 + width / 2 <= 5 + 1e-12);
    }
  }
  assert.equal(lensCoverage(1.25, 1, 1), .75);
  assert.equal(lensCoverage(1.25, 1, 2), .25);
  assert.equal(lensCoverage(1.25, 1, 3), 0);
});

test('continues the release velocity and settles at the selected tab with a small rebound', () => {
  assert.equal(springPosition(1.25, 2, 3, 0), 1.25);
  assert.ok(springPosition(1.25, 2, -3, .001) < 1.25);
  assert.ok(springPosition(1.25, 2, 3, .001) > 1.25);
  const peak = Math.max(...Array.from({ length: 43 }, (_, index) => springPosition(1.25, 2, 3, index / 100)));
  assert.ok(peak > 2 && peak < 2.06);
  assert.ok(Math.abs(springPosition(1.25, 2, 3, .42) - 2) < .001);
});
