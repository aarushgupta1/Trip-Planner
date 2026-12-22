import { describe, it, expect } from 'vitest';
import * as Y from 'yjs';
import { diffText } from '@/lib/pad';

// Applies an edit the way the pad does: the smallest change from old text to new.
function edit(doc: Y.Doc, next: string) {
  const t = doc.getText('pad');
  const { index, remove, insert } = diffText(t.toString(), next);
  if (remove) t.delete(index, remove);
  if (insert) t.insert(index, insert);
}

describe('diffText', () => {
  it('finds the smallest edit', () => {
    expect(diffText('hello world', 'hello brave world')).toEqual({ index: 6, remove: 0, insert: 'brave ' });
    expect(diffText('abcdef', 'abXef')).toEqual({ index: 2, remove: 2, insert: 'X' });
    expect(diffText('same', 'same')).toEqual({ index: 4, remove: 0, insert: '' });
    expect(diffText('', 'new')).toEqual({ index: 0, remove: 0, insert: 'new' });
    expect(diffText('gone', '')).toEqual({ index: 0, remove: 4, insert: '' });
  });
});

describe('shared pad merging', () => {
  it('keeps both people’s words when they type at the same time', () => {
    const a = new Y.Doc();
    const b = new Y.Doc();
    edit(a, 'Dinner at 8');
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
    // Both edit before seeing each other's change.
    edit(a, 'Dinner at 8 (book it!)');
    edit(b, 'Late dinner at 8');
    const ua = Y.encodeStateAsUpdate(a);
    const ub = Y.encodeStateAsUpdate(b);
    Y.applyUpdate(a, ub);
    Y.applyUpdate(b, ua);
    expect(a.getText('pad').toString()).toBe(b.getText('pad').toString());
    const merged = a.getText('pad').toString();
    expect(merged).toContain('Late');
    expect(merged).toContain('(book it!)');
  });

  it('ends up the same whatever order updates arrive in, and ignores repeats', () => {
    const src = new Y.Doc();
    const updates: Uint8Array[] = [];
    src.on('update', (u: Uint8Array) => updates.push(u));
    edit(src, 'a');
    edit(src, 'ab');
    edit(src, 'abc');
    const x = new Y.Doc();
    const y = new Y.Doc();
    [...updates].reverse().forEach((u) => Y.applyUpdate(x, u));
    updates.forEach((u) => { Y.applyUpdate(y, u); Y.applyUpdate(y, u); });
    expect(x.getText('pad').toString()).toBe('abc');
    expect(y.getText('pad').toString()).toBe('abc');
  });

  it('identical seeds from two people make one copy of the text', () => {
    const seed = () => { const d = new Y.Doc(); d.clientID = 1; d.getText('pad').insert(0, 'Notes'); return Y.encodeStateAsUpdate(d); };
    const d = new Y.Doc();
    Y.applyUpdate(d, seed());
    Y.applyUpdate(d, seed());
    expect(d.getText('pad').toString()).toBe('Notes');
  });

  it('merges many small updates into one that loads the same text', () => {
    const src = new Y.Doc();
    const ups: Uint8Array[] = [];
    src.on('update', (u: Uint8Array) => ups.push(u));
    for (let i = 1; i <= 30; i++) edit(src, 'x'.repeat(i));
    const fresh = new Y.Doc();
    Y.applyUpdate(fresh, Y.mergeUpdates(ups));
    expect(fresh.getText('pad').toString()).toBe('x'.repeat(30));
  });
});
