import { OfflineStore, OpName, QueuedOp } from './store';

// Replays changes made on this device, in order, once there's a connection.

export type Executor = (...args: any[]) => Promise<unknown>; // eslint-disable-line @typescript-eslint/no-explicit-any
export type Executors = Record<OpName, Executor>;

export const MAX_ATTEMPTS = 5;

export type ErrorKind = 'network' | 'retry';

// "No connection" (the request never got an answer) vs. the server saying no.
export function isNetworkError(err: unknown, online = typeof navigator === 'undefined' ? true : navigator.onLine): boolean {
  if (!online) return true;
  if (err instanceof TypeError) return true; // fetch itself failed
  const msg = err instanceof Error ? err.message : String(err);
  return /failed to fetch|load failed|network ?error|networkerror|fetch failed|offline/i.test(msg);
}

export interface SyncState {
  pending: number; // changes saved on this device and not yet on the server
  syncing: boolean;
  failed: number; // changes the server refused; dropped after a few tries
  lastSyncedAt: number | null;
}

type Listener = (s: SyncState) => void;
type FlushListener = (tripIds: string[]) => void;

export interface Engine {
  enqueue(op: { tripId: string; name: OpName; args: unknown[] }): Promise<void>;
  pendingCount(): Promise<number>;
  flush(): Promise<void>;
  getState(): SyncState;
  subscribe(fn: Listener): () => void;
  onFlushed(fn: FlushListener): () => void;
  clearFailed(): void;
}

export function createEngine(store: OfflineStore, executors: Executors, opts: { isOnline?: () => boolean } = {}): Engine {
  const isOnline = opts.isOnline ?? (() => (typeof navigator === 'undefined' ? true : navigator.onLine));
  let state: SyncState = { pending: 0, syncing: false, failed: 0, lastSyncedAt: null };
  const listeners = new Set<Listener>();
  const flushListeners = new Set<FlushListener>();
  let running: Promise<void> | null = null;

  const set = (patch: Partial<SyncState>) => {
    state = { ...state, ...patch };
    listeners.forEach((l) => l(state));
  };
  const refreshPending = async () => set({ pending: (await store.listOps()).length });

  async function run(): Promise<void> {
    if (!isOnline()) return;
    set({ syncing: true });
    const touched = new Set<string>();
    let didWork = false;
    try {
      for (;;) {
        const ops = await store.listOps();
        const op = ops[0];
        if (!op) break;
        const exec = executors[op.name];
        if (!exec) {
          await store.removeOp(op.seq as number);
          continue;
        }
        try {
          const result = await exec(...op.args);
          // Server actions that report problems as values rather than throwing.
          if (result && typeof result === 'object' && 'error' in (result as object)) throw new Error(String((result as { error: unknown }).error));
          await store.removeOp(op.seq as number);
          touched.add(op.tripId);
          didWork = true;
        } catch (err) {
          if (isNetworkError(err, isOnline())) break; // try again when we're back online
          const attempts = (op.attempts ?? 0) + 1;
          if (attempts >= MAX_ATTEMPTS) {
            await store.removeOp(op.seq as number);
            set({ failed: state.failed + 1 });
            touched.add(op.tripId);
          } else {
            await store.updateOp({ ...op, attempts });
            break; // keep order: don't run later changes ahead of this one
          }
        }
        await refreshPending();
      }
    } finally {
      await refreshPending();
      set({ syncing: false, ...(didWork && state.pending === 0 ? { lastSyncedAt: Date.now() } : {}) });
      if (touched.size > 0) flushListeners.forEach((l) => l([...touched]));
    }
  }

  return {
    async enqueue(op) {
      await store.addOp({ ...op, queuedAt: Date.now(), attempts: 0 });
      await refreshPending();
    },
    async pendingCount() {
      return (await store.listOps()).length;
    },
    flush() {
      if (!running) running = run().finally(() => { running = null; });
      return running;
    },
    getState: () => state,
    subscribe(fn) {
      listeners.add(fn);
      fn(state);
      return () => listeners.delete(fn);
    },
    onFlushed(fn) {
      flushListeners.add(fn);
      return () => flushListeners.delete(fn);
    },
    clearFailed() {
      set({ failed: 0 });
    },
  };
}

// Only send the fields that actually changed, so two people editing different
// fields of the same thing both keep their change (per-field, latest wins).
export function changedFields<T extends object>(base: Partial<T> | undefined, patch: Partial<T>): Partial<T> {
  if (!base) return patch;
  const out: Partial<T> = {};
  for (const key of Object.keys(patch) as (keyof T)[]) {
    if (JSON.stringify(base[key]) !== JSON.stringify(patch[key])) out[key] = patch[key];
  }
  return out;
}

export type { QueuedOp };
