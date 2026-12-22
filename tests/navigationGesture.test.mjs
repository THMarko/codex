import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gestureAxis, lensCoverage, lensGeometry, springPosition, tabPosition } from '../src/ui/navigationMotion.ts';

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
