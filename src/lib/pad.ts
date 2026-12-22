export const MAX_PAD_CHARS = 20000;

// The smallest edit that turns `a` into `b`: what to delete, and what to put there.
export function diffText(a: string, b: string): { index: number; remove: number; insert: string } {
  let start = 0;
  const max = Math.min(a.length, b.length);
  while (start < max && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; }
  return { index: start, remove: endA - start, insert: b.slice(start, endB) };
}
