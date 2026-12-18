import { describe, it, expect, vi } from 'vitest';
import { createMemoryStore } from './store';
import { createEngine, changedFields, isNetworkError, MAX_ATTEMPTS, type Executors } from './engine';

const noop = async () => undefined;
const execs = (over: Partial<Executors> = {}): Executors => ({
  createAttraction: noop, updateAttraction: noop, deleteAttraction: noop, restoreAttraction: noop,
  upsertDayNote: noop, createHotel: noop, updateHotel: noop, deleteHotel: noop, restoreHotel: noop,
  addPackingItem: noop, setPacked: noop, setItemShared: noop, deletePackingItem: noop, addPhoto: noop, ...over,
});

describe('changedFields', () => {
  it('keeps only fields that differ', () => {
    expect(changedFields({ a: 1, b: 'x', c: [1] }, { a: 1, b: 'y', c: [1] })).toEqual({ b: 'y' });
  });
  it('returns everything without a base', () => {
    expect(changedFields(undefined, { a: 2 })).toEqual({ a: 2 });
  });
});

describe('isNetworkError', () => {
  it('treats offline and fetch failures as network errors', () => {
    expect(isNetworkError(new Error('x'), false)).toBe(true);
    expect(isNetworkError(new TypeError('Failed to fetch'), true)).toBe(true);
    expect(isNetworkError(new Error('permission denied'), true)).toBe(false);
  });
});

describe('engine', () => {
  it('replays in order and empties the queue', async () => {
    const calls: string[] = [];
    const eng = createEngine(createMemoryStore(), execs({
      createAttraction: async (n: string) => { calls.push('c' + n); },
      updateAttraction: async (n: string) => { calls.push('u' + n); },
    }), { isOnline: () => true });
    await eng.enqueue({ tripId: 't', name: 'createAttraction', args: ['1'] });
    await eng.enqueue({ tripId: 't', name: 'updateAttraction', args: ['1'] });
    const flushed = vi.fn();
    eng.onFlushed(flushed);
    await eng.flush();
    expect(calls).toEqual(['c1', 'u1']);
    expect(eng.getState().pending).toBe(0);
    expect(flushed).toHaveBeenCalledWith(['t']);
  });

  it('does nothing while offline', async () => {
    const fn = vi.fn();
    const eng = createEngine(createMemoryStore(), execs({ setPacked: fn }), { isOnline: () => false });
    await eng.enqueue({ tripId: 't', name: 'setPacked', args: ['a', true] });
    await eng.flush();
    expect(fn).not.toHaveBeenCalled();
    expect(eng.getState().pending).toBe(1);
  });

  it('stops on a network error and keeps the change', async () => {
    const eng = createEngine(createMemoryStore(), execs({ setPacked: async () => { throw new TypeError('Failed to fetch'); } }), { isOnline: () => true });
    await eng.enqueue({ tripId: 't', name: 'setPacked', args: ['a', true] });
    await eng.flush();
    expect(eng.getState().pending).toBe(1);
    expect(eng.getState().failed).toBe(0);
  });

  it('drops a change the server keeps refusing, after a few tries', async () => {
    const eng = createEngine(createMemoryStore(), execs({ deletePackingItem: async () => { throw new Error('nope'); } }), { isOnline: () => true });
    await eng.enqueue({ tripId: 't', name: 'deletePackingItem', args: ['a'] });
    for (let i = 0; i < MAX_ATTEMPTS; i++) await eng.flush();
    expect(eng.getState().pending).toBe(0);
    expect(eng.getState().failed).toBe(1);
  });

  it('treats an { error } result as a failure', async () => {
    const eng = createEngine(createMemoryStore(), execs({ setPacked: async () => ({ error: 'no' }) }), { isOnline: () => true });
    await eng.enqueue({ tripId: 't', name: 'setPacked', args: ['a', true] });
    await eng.flush();
    expect(eng.getState().pending).toBe(1);
  });
});
