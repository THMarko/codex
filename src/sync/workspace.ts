import {
  isDataKey, isRevision, isStrengthDataKey, isSyncRecord, syncBatchSize, syncBodyLimit, syncPageSize,
  type SyncOperation, type SyncRecord,
} from '../../packages/user-sync/src/contract';

export type SyncStatus = 'Synced' | 'Syncing' | 'Offline' | 'Sync failed';
export type SyncTransport = {
  pull: (after: number, signal: AbortSignal) => Promise<SyncRecord[]>;
  push: (operations: SyncOperation[], signal: AbortSignal) => Promise<SyncRecord[]>;
};

type Queued = { slot: string; order: number; operation: SyncOperation };
const legacyOwnerKey = 'forth.sync.v1.legacy-owner';
const bytes = new TextEncoder();

export class Workspace {
  readonly prefix: string;
  private visible = new Map<string, string>();
  private records = new Map<string, SyncRecord>();
  private pending: Queued[] = [];

  constructor(
    private readonly disk: Storage,
    private readonly owner: string,
    private readonly newId: () => string,
    private readonly onChange: () => void,
    private readonly mayImportLegacy = false,
    private readonly strength = false,
  ) {
    this.prefix = strength ? `forth.sync.strength.v1.${owner}.` : `forth.sync.v1.${owner}.`;
  }

  prepareLegacy() {
    if (!this.mayImportLegacy) return;
    const prepared = this.prefix + 'legacy-prepared';
    if (this.disk.getItem(prepared)) return;
    if (this.disk.getItem(legacyOwnerKey) === null) this.disk.setItem(legacyOwnerKey, this.owner);
    if (this.disk.getItem(legacyOwnerKey) === this.owner) {
      for (const key of Object.keys(this.disk).filter(key => isDataKey(key) && !isStrengthDataKey(key))) {
        const slot = this.prefix + 'legacy.' + key;
        if (this.disk.getItem(slot) === null) this.disk.setItem(slot, this.newId());
      }
    }
    this.disk.setItem(prepared, '1');
  }

  refresh() {
    const records = new Map<string, SyncRecord>();
    const pending: Queued[] = [];
    const recordPrefix = this.prefix + 'record.';
    const legacyPrefix = this.prefix + 'legacy.';
    const pendingPrefix = this.prefix + 'pending.';
    for (const slot of Object.keys(this.disk)) {
      if (!slot.startsWith(this.prefix)) continue;
      const raw = this.disk.getItem(slot);
      if (raw === null) continue;
      if (slot.startsWith(recordPrefix)) {
        const row: SyncRecord = JSON.parse(raw);
        if (!isSyncRecord(row) || slot !== recordPrefix + row.key) throw new Error('Invalid sync cache');
        records.set(row.key, row);
      } else if (slot.startsWith(pendingPrefix)) {
        const { order, operation } = JSON.parse(raw) as Omit<Queued, 'slot'>;
        pending.push({ slot, order, operation });
      } else if (slot.startsWith(legacyPrefix) && this.mayImportLegacy && this.disk.getItem(legacyOwnerKey) === this.owner) {
        const key = slot.slice(legacyPrefix.length);
        const value = this.disk.getItem(key);
        if (value !== null) pending.push({
          slot, order: 0, operation: { id: raw, key, value, base: null, baseRevision: 0, legacy: true },
        });
      }
    }
    pending.sort((a, b) => a.order - b.order || a.operation.id.localeCompare(b.operation.id));
    const visible = new Map<string, string>();
    for (const row of records.values()) if (row.value !== null) visible.set(row.key, row.value);
    for (const { operation } of pending) {
      if (operation.legacy && records.has(operation.key)) continue;
      if (operation.value === null) visible.delete(operation.key);
      else visible.set(operation.key, operation.value);
    }
    const changed = visible.size !== this.visible.size || [...visible].some(([key, value]) => this.visible.get(key) !== value);
    this.records = records;
    this.pending = pending;
    this.visible = visible;
    if (changed) this.onChange();
  }

  keys() { return [...this.visible.keys()]; }
  getItem(key: string) { return this.visible.get(key) ?? null; }
  get hasPending() { return this.pending.length > 0; }

  write(key: string, value: string | null) {
    if (!isDataKey(key) || isStrengthDataKey(key) !== this.strength) throw new Error('Unknown user data key');
    this.refresh();
    const base = this.getItem(key);
    if (base === value) return;
    const id = this.newId();
    const order = Math.max(Date.now(), (this.pending.at(-1)?.order ?? 0) + 1);
    const previous = this.pending.filter(entry => entry.operation.key === key && !entry.operation.legacy).at(-1);
    const operation: SyncOperation = {
      id, key, value, base, baseRevision: this.records.get(key)?.revision ?? 0, legacy: false,
      previousId: previous?.operation.id,
    };
    this.disk.setItem(this.prefix + 'pending.' + id, JSON.stringify({ order, operation }));
    this.refresh();
  }

  private saveRows(rows: SyncRecord[]) {
    for (const row of rows) {
      const slot = this.prefix + 'record.' + row.key;
      const raw = this.disk.getItem(slot);
      if (!raw || (JSON.parse(raw) as SyncRecord).revision < row.revision) {
        this.disk.setItem(slot, JSON.stringify(row));
      }
    }
  }

  private batch() {
    let size = bytes.encode('{"operations":[]}').length;
    const queued: Queued[] = [];
    for (const entry of this.pending.slice(0, syncBatchSize)) {
      const nextSize = bytes.encode(JSON.stringify(entry.operation)).length + 1;
      if (size + nextSize > syncBodyLimit) break;
      queued.push(entry);
      size += nextSize;
    }
    if (this.pending.length && !queued.length) throw new Error('A record is too large to sync');
    return queued;
  }

  async synchronize(transport: SyncTransport, signal: AbortSignal) {
    this.prepareLegacy();
    this.refresh();
    // Drain the initial queue. Writes during a request remain durable and trigger another run.
    let remaining = this.pending.length;
    while (remaining > 0 && this.hasPending) {
      signal.throwIfAborted();
      const batch = this.batch();
      const operations = batch.map(entry => entry.operation);
      const rows = await transport.push(operations, signal);
      signal.throwIfAborted();
      const returned = new Set(rows.map(row => row.key));
      if (operations.some(operation => !returned.has(operation.key))) throw new Error('Incomplete sync acknowledgement');
      this.saveRows(rows);
      for (const entry of batch) this.disk.removeItem(entry.slot);
      remaining -= batch.length;
      this.refresh();
    }

    const cursorKey = this.prefix + 'cursor';
    let after = Number(this.disk.getItem(cursorKey) ?? '0');
    if (!isRevision(after)) after = 0;
    for (;;) {
      signal.throwIfAborted();
      const rows = await transport.pull(after, signal);
      signal.throwIfAborted();
      if (!rows.length) break;
      let last = after;
      for (const row of rows) {
        if (row.revision <= last) throw new Error('Invalid sync page order');
        last = row.revision;
      }
      this.saveRows(rows);
      const previous = Number(this.disk.getItem(cursorKey));
      if (!isRevision(previous) || last > previous) this.disk.setItem(cursorKey, String(last));
      after = last;
      this.refresh();
      if (rows.length < syncPageSize) break;
    }
  }
}
