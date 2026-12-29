import { isRevision, uuid } from '../../packages/user-sync/src/contract';
import { applyGymAdjustment, gymSessionDay, sameGymReplacement } from '../../packages/user-sync/src/gymAdjustment';
import { completedGymExercises, gymSetKey, updateGymSets } from '../../packages/user-sync/src/gymSet';
import {
  workoutDraft, type GymWorkoutChange, type WorkoutConflict, type WorkoutDraft, type WorkoutOperation, type WorkoutSession,
} from '../../packages/user-sync/src/workoutSession';

export const workoutQueueChanged = 'forth-workout-queue-changed';

type LocalSession = {
  owner: string;
  id: string;
  draft: WorkoutDraft;
  revision: number;
  acknowledgedRevision: number;
};
export type QueuedWorkout = WorkoutOperation & {
  owner: string;
  order: number;
  attempts: number;
  retryAt: number;
  conflict?: WorkoutConflict;
};
type Device = { owner: string; id: string; lastOrder: number };

export class WorkoutStore {
  private constructor(private readonly database: IDBDatabase, readonly owner: string) {}

  static async open(owner: string) {
    if (!uuid.test(owner)) throw new Error('A verified account is required for workout storage.');
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('forth-workouts', 1);
      let blocked = false;
      request.onupgradeneeded = () => {
        const db = request.result;
        const sessions = db.createObjectStore('sessions', { keyPath: ['owner', 'id'] });
        sessions.createIndex('ownerStatus', ['owner', 'draft.status']);
        const pending = db.createObjectStore('pending', { keyPath: ['owner', 'id'] });
        pending.createIndex('owner', 'owner');
        db.createObjectStore('devices', { keyPath: 'owner' });
      };
      request.onerror = () => reject(request.error);
      request.onblocked = () => {
        blocked = true;
        reject(new Error('Close the other FORTH tabs to open workout storage.'));
      };
      request.onsuccess = () => {
        const db = request.result;
        if (blocked) db.close();
        else resolve(db);
      };
    });
    database.onversionchange = () => database.close();
    return new WorkoutStore(database, owner.toLowerCase());
  }

  close() {
    this.database.close();
  }

  async read(sessionId: string) {
    const transaction = this.database.transaction('sessions');
    const local = await requestResult<LocalSession | undefined>(transaction.objectStore('sessions').get([this.owner, sessionId]));
    return local ? { draft: local.draft, revision: local.revision } : null;
  }

  async pending() {
    const transaction = this.database.transaction('pending');
    const rows = await requestResult<QueuedWorkout[]>(transaction.objectStore('pending').index('owner').getAll(this.owner));
    return rows.sort((a, b) => a.order - b.order);
  }

  async active() {
    const transaction = this.database.transaction('sessions');
    const rows = await requestResult<LocalSession[]>(
      transaction.objectStore('sessions').index('ownerStatus').getAll([this.owner, 'active']),
    );
    return rows.map(row => ({ draft: row.draft, revision: row.revision }));
  }

  async gymCompletions() {
    const transaction = this.database.transaction('sessions');
    return new Promise<{ latest: LocalSession | null; history: LocalSession[] }>((resolve, reject) => {
      const request = transaction.objectStore('sessions').index('ownerStatus').openCursor([this.owner, 'completed']);
      let latest: LocalSession | null = null;
      const history: LocalSession[] = [];
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) { resolve({ latest, history }); return; }
        const row = cursor.value as LocalSession;
        if (row.draft.gymWorkout) history.push(row);
        if (row.draft.gymWorkout && (row.draft.finishedAt ?? '') > (latest?.draft.finishedAt ?? '')) latest = row;
        cursor.continue();
      };
    });
  }

  async save(draft: WorkoutDraft, expectedRevision: number, change?: GymWorkoutChange) {
    const snapshot = workoutDraft(draft);
    if (!snapshot || !isRevision(expectedRevision) || expectedRevision >= 2_147_483_647) {
      throw new Error('This workout could not be saved. Check its details and try again.');
    }

    const { gymSets, gymCompleted, gymFinish, gymAdjustments, ...transportDraft } = snapshot;

    const { actualSet, exerciseCompletion, correctSet, adjustment, undoSet } = change ?? {};
    const recorded = actualSet && gymSets?.find(set => gymSetKey(set) === gymSetKey(actualSet));
    if ((actualSet || correctSet) && !recorded) throw new Error('This set could not be saved.');
    const writing = this.database.transaction(['sessions', 'pending', 'devices'], 'readwrite');
    const sessions = writing.objectStore('sessions');
    const devices = writing.objectStore('devices');
    let revision = 0;
    let failure: Error | undefined;
    const saved = sessions.get([this.owner, snapshot.id]);
    saved.onsuccess = () => {
      const previous = saved.result as LocalSession | undefined;
      revision = previous?.revision ?? 0;
      if (previous && sameDraft(previous.draft, snapshot)) return;
      if (expectedRevision !== revision) {
        failure = new Error('This workout changed in another tab. Reopen it before saving.');
        writing.abort();
        return;
      }

      if (gymFinish !== previous?.draft.gymFinish
        || (recorded && snapshot.status === 'completed' && (previous?.draft.status !== 'completed'
          || snapshot.finishedAt !== previous.draft.finishedAt))) {
        failure = new Error('The completed workout changed. Reopen it before saving.');
        writing.abort();
        return;
      }
      const priorSets = previous?.draft.gymSets ?? [];
      const expectedSets = recorded ? updateGymSets(priorSets, recorded, correctSet)
        : undoSet && snapshot.gymWorkout?.training && previous?.draft.status === 'active' && snapshot.status === 'active' &&
          priorSets.some(set => gymSetKey(set) === gymSetKey(undoSet))
          ? priorSets.filter(set => gymSetKey(set) !== gymSetKey(undoSet)) : undoSet ? null : priorSets;
      if (!expectedSets || JSON.stringify(gymSets ?? []) !== JSON.stringify(expectedSets)) {
        failure = new Error('The recorded sets changed. Reopen the workout before saving.');
        writing.abort();
        return;
      }
      const previousCompleted = previous?.draft.gymCompleted ?? [];
      const expectedCompleted = snapshot.gymWorkout
        ? completedGymExercises(gymSessionDay(snapshot.gymWorkout.day, gymAdjustments?.added), previousCompleted, exerciseCompletion ?? (undoSet && { exerciseId: undoSet.exerciseId, completed: false })) : previousCompleted;
      if (JSON.stringify(gymCompleted ?? []) !== JSON.stringify(expectedCompleted)) {
        failure = new Error('The completed exercises changed. Reopen the workout before saving.');
        writing.abort();
        return;
      }

      const priorAdjustments = previous?.draft.gymAdjustments;
      const expectedAdjustments = adjustment && snapshot.gymWorkout
        ? applyGymAdjustment(snapshot.gymWorkout.day, priorAdjustments, adjustment, priorSets, previousCompleted) : priorAdjustments;
      const empty = { skipped: [], swaps: {} };
      if (expectedAdjustments === null || JSON.stringify(gymAdjustments ?? empty) !== JSON.stringify(expectedAdjustments ?? empty)
        || (recorded && !correctSet && !sameGymReplacement(recorded.replacement, priorAdjustments?.swaps[recorded.exerciseId]))) {
        failure = new Error('The workout adjustments changed. Reopen the workout before saving.');
        writing.abort();
        return;
      }

      const stage = () => {
        const existingDevice = devices.get(this.owner);
        existingDevice.onsuccess = () => {
          const device = existingDevice.result as Device | undefined;
          const deviceId = device?.id ?? crypto.randomUUID();
          const order = (device?.lastOrder ?? 0) + 1;
          const operation: QueuedWorkout = {
            owner: this.owner, id: crypto.randomUUID(), deviceId, order, baseRevision: revision,
            draft: transportDraft, ...(recorded ? { actualSet: recorded } : {}),
            ...(correctSet ? { correctSet: true } : {}), ...(undoSet ? { undoSet } : {}), ...(adjustment ? { adjustment } : {}),
            ...(exerciseCompletion ? { exerciseCompletion } : {}), attempts: 0, retryAt: 0,
          };
          revision += 1;
          const local: LocalSession = {
            owner: this.owner, id: snapshot.id, draft: snapshot, revision,
            acknowledgedRevision: previous?.acknowledgedRevision ?? 0,
          };
          devices.put({ owner: this.owner, id: deviceId, lastOrder: order } satisfies Device);
          sessions.put(local);
          writing.objectStore('pending').add(operation);
        };
      };
      if (snapshot.status === 'active' && !previous) {
        const active = sessions.index('ownerStatus').getKey([this.owner, 'active']);
        active.onsuccess = () => {
          if (active.result) {
            failure = new Error('Resume the active workout before starting another.');
            writing.abort();
            return;
          }
          const source = snapshot.gymWorkout;
          if (source?.mode !== 'scheduled') { stage(); return; }
          const completed = sessions.index('ownerStatus').openCursor([this.owner, 'completed']);
          completed.onsuccess = () => {
            const row = completed.result;
            if (!row) { stage(); return; }
            const workout = (row.value as LocalSession).draft.gymWorkout;
            if (workout?.mode === 'scheduled' && workout.schedule.entryId === source.schedule.entryId) {
              failure = new Error('This calendar workout is already completed.');
              writing.abort();
            } else row.continue();
          };
        };
      } else stage();
    };
    try {
      await transactionDone(writing);
    } catch (error) {
      throw failure ?? error;
    }
    this.notify();
    return { draft: snapshot, revision };
  }

  async acknowledge(operation: QueuedWorkout, snapshot: WorkoutSession) {
    if (operation.owner !== this.owner || snapshot.id !== operation.draft.id
      || snapshot.revision !== operation.baseRevision + 1 || !workoutDraft(snapshot)) {
      throw new Error('FORTH received an invalid workout acknowledgement.');
    }
    const writing = this.database.transaction(['sessions', 'pending'], 'readwrite');
    const queue = writing.objectStore('pending');
    const sessions = writing.objectStore('sessions');
    const queued = queue.get([this.owner, operation.id]);
    queued.onsuccess = () => {
      if (!queued.result) return;
      const saved = sessions.get([this.owner, snapshot.id]);
      saved.onsuccess = () => {
        const local = saved.result as LocalSession | undefined;
        if (!local) {
          writing.abort();
          return;
        }
        const latest = local.revision === snapshot.revision ? workoutDraft(snapshot)! : local.draft;
        sessions.put({
          ...local, draft: latest, acknowledgedRevision: Math.max(local.acknowledgedRevision, snapshot.revision),
        } satisfies LocalSession);
        queue.delete([this.owner, operation.id]);
      };
    };
    await transactionDone(writing);
    this.notify();
  }

  async receive(snapshots: readonly WorkoutSession[]) {
    const writing = this.database.transaction('sessions', 'readwrite');
    const sessions = writing.objectStore('sessions');
    let changed = false;
    for (const snapshot of snapshots) {
      const draft = workoutDraft(snapshot);
      if (!draft || !isRevision(snapshot.revision) || snapshot.revision === 0) continue;
      const saved = sessions.get([this.owner, draft.id]);
      saved.onsuccess = () => {
        const previous = saved.result as LocalSession | undefined;
        if (previous && (previous.acknowledgedRevision !== previous.revision || previous.revision >= snapshot.revision)) return;
        changed = true;
        sessions.put({
          owner: this.owner, id: draft.id, draft, revision: snapshot.revision, acknowledgedRevision: snapshot.revision,
        } satisfies LocalSession);
      };
    }
    await transactionDone(writing);
    if (changed) this.notify();
  }

  async defer(operation: QueuedWorkout, delay: number) {
    await this.updatePending(operation, current => ({
      ...current, attempts: current.attempts + 1, retryAt: Date.now() + delay,
    }));
  }

  async retryActiveStart(sessionId: string) {
    const writing = this.database.transaction('pending', 'readwrite');
    const pending = writing.objectStore('pending');
    const cursor = pending.index('owner').openCursor(this.owner);
    cursor.onsuccess = () => {
      const row = cursor.result;
      if (!row) return;
      const operation = row.value as QueuedWorkout;
      if (operation.draft.id === sessionId && operation.baseRevision === 0 && operation.conflict?.reason === 'active_session') {
        const { conflict, ...original } = operation;
        row.update({ ...original, retryAt: 0, attempts: 0 });
      }
      row.continue();
    };
    await transactionDone(writing);
    this.notify();
  }

  async recordConflict(operation: QueuedWorkout, conflict: WorkoutConflict) {
    await this.updatePending(operation, current => ({ ...current, conflict }));
  }

  private async updatePending(operation: QueuedWorkout, update: (current: QueuedWorkout) => QueuedWorkout) {
    if (operation.owner !== this.owner) throw new Error('The queued edit belongs to a different account.');
    const writing = this.database.transaction('pending', 'readwrite');
    const pending = writing.objectStore('pending');
    const saved = pending.get([this.owner, operation.id]);
    saved.onsuccess = () => {
      const current = saved.result as QueuedWorkout | undefined;
      if (current && !current.conflict) pending.put(update(current));
    };
    await transactionDone(writing);
    this.notify();
  }

  private notify() {
    window.dispatchEvent(new CustomEvent(workoutQueueChanged, { detail: this.owner }));
  }
}

function sameDraft(first: WorkoutDraft, second: WorkoutDraft) {
  return first.id === second.id && first.startedAt === second.startedAt && first.finishedAt === second.finishedAt
    && first.status === second.status && first.title === second.title && first.notes === second.notes && first.timeZone === second.timeZone
    && JSON.stringify(first.gymWorkout) === JSON.stringify(second.gymWorkout)
    && JSON.stringify(first.gymSets) === JSON.stringify(second.gymSets)
    && JSON.stringify(first.gymAdjustments) === JSON.stringify(second.gymAdjustments)
    && JSON.stringify(first.gymCompleted) === JSON.stringify(second.gymCompleted)
    && first.gymFinish === second.gymFinish && JSON.stringify(first.strengthResult) === JSON.stringify(second.strengthResult);
}

function requestResult<T>(request: IDBRequest<T> | IDBRequest) {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result as T);
    request.onerror = () => reject(request.error);
  });
}

function transactionDone(transaction: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error('The device could not save this workout change.'));
  });
}
