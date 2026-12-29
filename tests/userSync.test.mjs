import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const vite = await createServer({ configFile: false, appType: 'custom', optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, ws: false, hmr: false, watch: null } });
after(() => vite.close());
const { Workspace } = await vite.ssrLoadModule('/src/sync/workspace.ts');
const { readRestTimer, remainingRestMs, startRest, toggleRestPause } = await vite.ssrLoadModule('/src/training/programs/restTimerState.ts');

test('rest timer restores the deadline rather than counting background ticks', () => {
  const start = 100_000;
  const timer = readRestTimer(JSON.parse(JSON.stringify(startRest(90, start))));
  assert.deepEqual(timer, { endsAt: 190_000 });
  assert.equal(remainingRestMs(timer, 175_000), 15_000);
  assert.equal(remainingRestMs(timer, 200_000), 0);
  const paused = toggleRestPause(timer, 135_000);
  assert.deepEqual(readRestTimer(paused), { pausedMs: 55_000 });
  assert.equal(remainingRestMs(paused, 400_000), 55_000);
  assert.deepEqual(toggleRestPause(paused, 400_000), { endsAt: 455_000 });
  assert.equal(startRest(0, start), null);
  assert.equal(startRest(1801, start), null);
  assert.equal(readRestTimer({ endsAt: 200_000, pausedMs: 500 }), null);
});

class MemoryStorage {
  getItem(key) { return Object.hasOwn(this, key) ? this[key] : null; }
  setItem(key, value) { this[key] = String(value); }
  removeItem(key) { delete this[key]; }
}

const signal = new AbortController().signal;
const open = (disk, account = 'owner', mayImportLegacy = false) =>
  new Workspace(disk, account, () => crypto.randomUUID(), () => {}, mayImportLegacy);

test('strength records and pending edits stay outside the existing owner cache and queue', () => {
  const disk = new MemoryStorage();
  const standard = open(disk);
  const strength = new Workspace(disk, 'owner', () => crypto.randomUUID(), () => {}, false, true);
  strength.write('forth.gym-settings', '{"enabled":true}');
  standard.write('forth.habit-definition.test', '{"name":"test"}');
  standard.refresh();
  strength.refresh();
  assert.deepEqual(standard.keys(), ['forth.habit-definition.test']);
  assert.deepEqual(strength.keys(), ['forth.gym-settings']);
  assert.throws(() => standard.write('forth.gym-settings', '{}'));
  assert.throws(() => strength.write('forth.habit-definition.test', '{}'));
  const reopened = new Workspace(disk, 'owner', () => crypto.randomUUID(), () => {}, false, true);
  reopened.refresh();
  assert.ok(reopened.hasPending);
  assert.equal(reopened.getItem('forth.gym-settings'), '{"enabled":true}');
  const another = new Workspace(disk, 'member', () => crypto.randomUUID(), () => {}, false, true);
  another.refresh();
  assert.deepEqual(another.keys(), []);
});
const row = (key, value, revision) => ({ key, value, revision });
const empty = async () => [];

test('claims only known legacy data, retains originals and replays the same pending intent after interruption', async () => {
  const disk = new MemoryStorage();
  const key = 'forth.session.legacy-run';
  disk.setItem(key, '{"sport":"Run"}');
  disk.setItem('forth.greeting.last', 'Hello.');
  disk.setItem('arbitrary-settings', 'unrelated');
  await open(disk, 'new-account').synchronize({ pull: empty, push: assert.fail }, signal);
  assert.equal(disk.getItem('forth.sync.v1.legacy-owner'), null);
  let workspace = open(disk, 'owner', true);
  let first;
  await assert.rejects(workspace.synchronize({
    pull: empty,
    push: async operations => {
      first = operations;
      throw new Error('Connection dropped after cloud commit');
    },
  }, signal), /Connection dropped/);
  assert.equal(workspace.getItem(key), disk.getItem(key));
  assert.equal(first.length, 1);
  assert.equal(first[0].legacy, true);
  workspace = open(disk, 'owner', true);
  await workspace.synchronize({
    pull: empty,
    push: async operations => {
      assert.deepEqual(operations, first);
      return [row(key, operations[0].value, 1)];
    },
  }, signal);
  assert.equal(workspace.hasPending, false);
  assert.equal(workspace.getItem(key), disk.getItem(key));
  assert.deepEqual(workspace.keys(), [key]);

  const anotherAccount = open(disk, 'other');
  await anotherAccount.synchronize({ pull: empty, push: assert.fail }, signal);
  assert.deepEqual(anotherAccount.keys(), []);
  await open(disk, 'owner', true).synchronize({ pull: empty, push: assert.fail }, signal);
});

test('restores offline edits across reload and pulls every page, including deletions', async () => {
  const disk = new MemoryStorage();
  const key = 'forth.personal-event.offline';
  const firstOpen = open(disk);
  firstOpen.prepareLegacy();
  firstOpen.write(key, '{"name":"Offline appointment"}');
  const reopened = open(disk);
  reopened.refresh();
  assert.equal(reopened.getItem(key), '{"name":"Offline appointment"}');
  const pages = [
    ...Array.from({ length: 100 }, (_, i) => row('forth.weight.' + i, 'measurement', i + 1)),
    row(key, '{"name":"Offline appointment"}', 101), row('forth.folk-dance.Friday', '1', 102),
  ];
  await reopened.synchronize({
    push: async operations => {
      assert.equal(operations[0].baseRevision, 0);
      return [pages[100]];
    },
    pull: async afterRevision => pages.filter(item => item.revision > afterRevision).slice(0, 100),
  }, signal);
  assert.equal(reopened.keys().length, 102);
  assert.equal(reopened.getItem('forth.folk-dance.Friday'), '1');
  await reopened.synchronize({
    push: assert.fail,
    pull: async afterRevision => {
      assert.equal(afterRevision, 102);
      return [row(key, null, 103)];
    },
  }, signal);
  assert.equal(reopened.getItem(key), null);
  reopened.write(key, '{"name":"Restored deliberately"}');
  await reopened.synchronize({
    push: async operations => {
      assert.equal(operations[0].base, null);
      assert.equal(operations[0].baseRevision, 103);
      return [row(key, operations[0].value, 104)];
    },
    pull: empty,
  }, signal);
});

test('keeps a new mutation queued when an earlier request acknowledges the same record', async () => {
  const key = 'forth.training-profile';
  const disk = new MemoryStorage();
  const workspace = open(disk);
  workspace.prepareLegacy();
  workspace.write(key, '{"constraints":"first"}');
  await workspace.synchronize({
    push: async ([operation]) => {
      workspace.write(key, '{"constraints":"second"}');
      return [row(key, operation.value, 1)];
    },
    pull: empty,
  }, signal);
  assert.equal(workspace.hasPending, true);
  assert.equal(workspace.getItem(key), '{"constraints":"second"}');
  await workspace.synchronize({
    push: async ([operation]) => {
      assert.equal(operation.base, '{"constraints":"first"}');
      assert.equal(operation.value, '{"constraints":"second"}');
      return [row(key, operation.value, 2)];
    },
    pull: empty,
  }, signal);
  assert.equal(workspace.hasPending, false);
});

test('links an offline recreation to the preceding deletion of the same record', async () => {
  const key = 'forth.folk-dance.Friday';
  const workspace = open(new MemoryStorage());
  await workspace.synchronize({ push: assert.fail, pull: async () => [row(key, '1', 1)] }, signal);
  workspace.write(key, null);
  workspace.write('forth.folk-dance.Saturday', '1');
  workspace.write(key, '1');
  await workspace.synchronize({
    push: async ([deleted, saturday, recreated]) => {
      assert.equal(deleted.value, null);
      assert.equal(saturday.previousId, undefined);
      assert.equal(recreated.baseRevision, 1);
      assert.equal(recreated.previousId, deleted.id);
      return [row(key, null, 2), row(saturday.key, '1', 3), row(key, '1', 4)];
    },
    pull: empty,
  }, signal);
  assert.equal(workspace.getItem(key), '1');
  assert.equal(workspace.hasPending, false);
});
