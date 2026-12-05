/**
 * Minimal ZIP writer (stored / no compression).
 *
 * Used to bundle backup sets into a single download. Deliberately dependency
 * free: the archive is a container, not a compressor, and `.pdb` files are
 * copied verbatim so a user can always unzip and drop them back onto a drive
 * by hand — which is exactly what the recovery instructions tell them to do.
 */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export interface ZipEntry {
  /** Path inside the archive; forward slashes, no leading slash. */
  path: string;
  data: Uint8Array;
  modified?: Date;
}

function dosDateTime(date: Date): { time: number; date: number } {
  const year = Math.max(1980, date.getFullYear());
  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1),
    date: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  };
}

/** Build a ZIP archive containing `entries`. */
export function createZip(entries: ZipEntry[]): Uint8Array {
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.path.replace(/^\/+/, ''));
    const crc = crc32(entry.data);
    const { time, date } = dosDateTime(entry.modified ?? new Date());

    const local = new Uint8Array(30 + nameBytes.length);
    const localView = new DataView(local.buffer);
    localView.setUint32(0, 0x04034b50, true); // local file header signature
    localView.setUint16(4, 20, true); // version needed
    localView.setUint16(6, 0x0800, true); // UTF-8 filename flag
    localView.setUint16(8, 0, true); // stored
    localView.setUint16(10, time, true);
    localView.setUint16(12, date, true);
    localView.setUint32(14, crc, true);
    localView.setUint32(18, entry.data.length, true); // compressed size
    localView.setUint32(22, entry.data.length, true); // uncompressed size
    localView.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);

    chunks.push(local, entry.data);

    const dirEntry = new Uint8Array(46 + nameBytes.length);
    const dirView = new DataView(dirEntry.buffer);
    dirView.setUint32(0, 0x02014b50, true); // central directory signature
    dirView.setUint16(4, 20, true); // version made by
    dirView.setUint16(6, 20, true); // version needed
    dirView.setUint16(8, 0x0800, true);
    dirView.setUint16(10, 0, true);
    dirView.setUint16(12, time, true);
    dirView.setUint16(14, date, true);
    dirView.setUint32(16, crc, true);
    dirView.setUint32(20, entry.data.length, true);
    dirView.setUint32(24, entry.data.length, true);
    dirView.setUint16(28, nameBytes.length, true);
    dirView.setUint32(42, offset, true); // local header offset
    dirEntry.set(nameBytes, 46);
    central.push(dirEntry);

    offset += local.length + entry.data.length;
  }

  const centralSize = central.reduce((sum, c) => sum + c.length, 0);
  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);
  endView.setUint32(0, 0x06054b50, true); // end of central directory
  endView.setUint16(8, entries.length, true);
  endView.setUint16(10, entries.length, true);
  endView.setUint32(12, centralSize, true);
  endView.setUint32(16, offset, true);

  const total =
    chunks.reduce((sum, c) => sum + c.length, 0) + centralSize + end.length;
  const out = new Uint8Array(total);
  let cursor = 0;
  for (const chunk of [...chunks, ...central, end]) {
    out.set(chunk, cursor);
    cursor += chunk.length;
  }
  return out;
}

/**
 * Read the entries of a stored-only ZIP, from its central directory.
 *
 * What `createZip` writes, nothing more: stored entries, no ZIP64. Every offset
 * is checked against the bytes present, an entry whose CRC does not match is
 * left out and reported, and nothing here throws. This is how the cue-point
 * archive (`usb/analysis.ts`) and a rescue zip (`recovery/rescue-package.ts`) are
 * read back.
 */
export function readStoredZip(bytes: Uint8Array): {
  entries: { path: string; data: Uint8Array }[];
  problems: string[];
} {
  const entries: { path: string; data: Uint8Array }[] = [];
  const problems: string[] = [];
  if (bytes.length < 22) return { entries, problems: ['Too short to be a ZIP file.'] };
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65535); i--) {
    if (v.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return { entries, problems: ['No ZIP directory found.'] };

  const count = v.getUint16(eocd + 10, true);
  let at = v.getUint32(eocd + 16, true);
  const decoder = new TextDecoder();

  for (let n = 0; n < count; n++) {
    if (at + 46 > bytes.length || v.getUint32(at, true) !== 0x02014b50) {
      problems.push('The ZIP directory ends early.');
      break;
    }
    const method = v.getUint16(at + 10, true);
    const crc = v.getUint32(at + 16, true);
    const size = v.getUint32(at + 24, true);
    const nameLen = v.getUint16(at + 28, true);
    const extraLen = v.getUint16(at + 30, true);
    const commentLen = v.getUint16(at + 32, true);
    const local = v.getUint32(at + 42, true);
    if (at + 46 + nameLen > bytes.length) {
      problems.push('The ZIP directory ends early.');
      break;
    }
    const path = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLen));
    at += 46 + nameLen + extraLen + commentLen;

    if (method !== 0) {
      problems.push(`"${path}" is compressed; only stored entries are read.`);
      continue;
    }
    if (local + 30 > bytes.length || v.getUint32(local, true) !== 0x04034b50) {
      problems.push(`"${path}" has no data where the directory says.`);
      continue;
    }
    const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
    if (start + size > bytes.length) {
      problems.push(`"${path}" runs past the end of the file.`);
      continue;
    }
    const data = bytes.subarray(start, start + size);
    if (crc32(data) !== crc) {
      problems.push(`"${path}" does not match its checksum.`);
      continue;
    }
    entries.push({ path, data });
  }
  return { entries, problems };
}
