// Where unsent changes and trip snapshots live on this device. IndexedDB in
// the browser; an in-memory version for tests and for browsers that block it
// (private windows), where offline edits then last only until the page closes.

export type OpName =
  | 'createAttraction'
  | 'updateAttraction'
  | 'deleteAttraction'
  | 'restoreAttraction'
  | 'upsertDayNote'
  | 'createHotel'
  | 'updateHotel'
  | 'deleteHotel'
  | 'restoreHotel'
  | 'addPackingItem'
  | 'setPacked'
  | 'setItemShared'
  | 'deletePackingItem'
  | 'addPhoto';

// One change made on this device that the server hasn't seen yet. `args` are
// exactly what the matching server action is called with when it's replayed.
export interface QueuedOp {
  seq?: number; // assigned by the store; defines replay order
  tripId: string;
  name: OpName;
  args: unknown[];
  queuedAt: number;
  attempts: number; // failed tries that weren't just "no connection"
}

export interface OfflineStore {
  listOps(): Promise<QueuedOp[]>;
  addOp(op: Omit<QueuedOp, 'seq'>): Promise<number>;
  updateOp(op: QueuedOp): Promise<void>;
  removeOp(seq: number): Promise<void>;
  getSnapshot<T>(key: string): Promise<T | null>;
  setSnapshot(key: string, value: unknown): Promise<void>;
}

export function createMemoryStore(): OfflineStore {
  const ops = new Map<number, QueuedOp>();
  const snaps = new Map<string, unknown>();
  let next = 1;
  return {
    async listOps() {
      return [...ops.values()].sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0)).map((o) => ({ ...o }));
    },
    async addOp(op) {
      const seq = next++;
      ops.set(seq, { ...op, seq });
      return seq;
    },
    async updateOp(op) {
      if (op.seq != null && ops.has(op.seq)) ops.set(op.seq, { ...op });
    },
    async removeOp(seq) {
      ops.delete(seq);
    },
    async getSnapshot<T>(key: string) {
      return (snaps.get(key) as T | undefined) ?? null;
    },
    async setSnapshot(key, value) {
      snaps.set(key, JSON.parse(JSON.stringify(value)));
    },
  };
}

const DB_NAME = 'trip-planner-offline';
const OPS = 'outbox';
const SNAPS = 'snapshots';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(OPS)) db.createObjectStore(OPS, { keyPath: 'seq', autoIncrement: true });
      if (!db.objectStoreNames.contains(SNAPS)) db.createObjectStore(SNAPS);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function request<T>(db: IDBDatabase, store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const req = fn(tx.objectStore(store));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export function createIndexedDbStore(): OfflineStore {
  let dbPromise: Promise<IDBDatabase> | null = null;
  const db = () => (dbPromise ??= openDb());
  return {
    async listOps() {
      const all = await request<QueuedOp[]>(await db(), OPS, 'readonly', (s) => s.getAll());
      return all.sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
    },
    async addOp(op) {
      return (await request<IDBValidKey>(await db(), OPS, 'readwrite', (s) => s.add(op))) as number;
    },
    async updateOp(op) {
      await request(await db(), OPS, 'readwrite', (s) => s.put(op));
    },
    async removeOp(seq) {
      await request(await db(), OPS, 'readwrite', (s) => s.delete(seq));
    },
    async getSnapshot<T>(key: string) {
      const v = await request<T | undefined>(await db(), SNAPS, 'readonly', (s) => s.get(key));
      return v ?? null;
    },
    async setSnapshot(key, value) {
      await request(await db(), SNAPS, 'readwrite', (s) => s.put(value, key));
    },
  };
}

// The store the app uses: IndexedDB when available, otherwise memory.
let shared: OfflineStore | null = null;
export function getOfflineStore(): OfflineStore {
  if (!shared) shared = typeof indexedDB !== 'undefined' ? createIndexedDbStore() : createMemoryStore();
  return shared;
}
