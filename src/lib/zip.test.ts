import { describe, expect, it } from 'vitest';
import { crc32, createZip } from './zip';

describe('crc32', () => {
  it('matches the standard check value', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  });
});

describe('createZip', () => {
  it('stores each file verbatim, so it can be unzipped and copied back onto a drive', () => {
    const payload = new Uint8Array([0, 1, 2, 3, 250, 251, 252]);
    const zip = createZip([{ path: '/2026-01-01/export.pdb', data: payload }]);
    const view = new DataView(zip.buffer);

    expect(view.getUint32(0, true)).toBe(0x04034b50); // local header
    expect(view.getUint16(8, true)).toBe(0); // stored, not compressed
    const nameLength = view.getUint16(26, true);
    const name = new TextDecoder().decode(zip.slice(30, 30 + nameLength));
    expect(name).toBe('2026-01-01/export.pdb'); // leading slash removed
    expect([...zip.slice(30 + nameLength, 30 + nameLength + payload.length)]).toEqual([...payload]);
    expect(view.getUint32(14, true)).toBe(crc32(payload));

    const end = zip.length - 22;
    expect(view.getUint32(end, true)).toBe(0x06054b50);
    expect(view.getUint16(end + 10, true)).toBe(1);
  });
});
