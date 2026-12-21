import { describe, it, expect } from 'vitest';
import { writeFileSync } from 'node:fs';
import { ZipBuilder, crc32 } from '@/lib/zip';

describe('zip', () => {
  it('computes the standard CRC-32', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  });
  it('builds a readable archive', async () => {
    const z = new ZipBuilder();
    z.add('001.jpg', new Uint8Array([1, 2, 3, 4]));
    z.add('café.txt', new TextEncoder().encode('hello'));
    const blob = z.finish();
    const bytes = new Uint8Array(await blob.arrayBuffer());
    expect(String.fromCharCode(...bytes.slice(0, 2))).toBe('PK');
    const dv = new DataView(bytes.buffer);
    expect(dv.getUint32(bytes.length - 22, true)).toBe(0x06054b50);
    expect(dv.getUint16(bytes.length - 22 + 10, true)).toBe(2);
    if (process.env.ZIP_OUT) writeFileSync(process.env.ZIP_OUT, bytes);
  });
});
