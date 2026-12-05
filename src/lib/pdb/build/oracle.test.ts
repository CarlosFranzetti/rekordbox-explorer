/**
 * THE ORACLE TEST. The real six-track export is parsed into the app's model,
 * rebuilt, and the result compared table by table with the original:
 *
 *  - copied tables: every page byte-identical except the fields that name page
 *    numbers (which differ because the layout differs);
 *  - built tables: row by row, through the minimal reader below — written here,
 *    sharing nothing with the builder or the app parser — keyed by row id.
 *
 * Every difference still found is listed in KNOWN, with its reason in
 * KNOWN-DIFFERENCES.md. A new difference fails the test.
 */

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseRekordboxDatabaseFromBuffer } from '@/lib/rekordbox-parser';
import { buildExportPdb } from './build';
import type { BuildLibrary, BuildTrack } from './types';

const fixture = new Uint8Array(readFileSync(resolve(__dirname, '../../../test/fixtures/real/export.pdb')));
const P = 4096;

/* --------------------------------------------- an independent minimal reader */

interface Page {
  index: number;
  bytes: Uint8Array;
  flags: number;
  rows: Uint8Array[]; // present rows, each from its offset to the next row offset or heap end
}
interface Table {
  type: number;
  pages: Page[];
}

function u16(b: Uint8Array, o: number) {
  return b[o] | (b[o + 1] << 8);
}
function u32(b: Uint8Array, o: number) {
  return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
}

function readTables(file: Uint8Array): Table[] {
  const tables: Table[] = [];
  const n = u32(file, 8);
  for (let t = 0; t < n; t++) {
    const at = 0x1c + t * 16;
    const type = u32(file, at);
    const last = u32(file, at + 12);
    const pages: Page[] = [];
    let index = u32(file, at + 8);
    for (let guard = 0; guard < 1000; guard++) {
      const bytes = file.subarray(index * P, (index + 1) * P);
      const flags = bytes[0x1b];
      const nro = u32(bytes, 0x18) & 0x1fff;
      const used = u16(bytes, 0x1e);
      const all: number[] = [];
      const present: number[] = [];
      for (let r = 0; (flags & 0x40) === 0 && r < nro; r++) {
        const base = P - Math.floor(r / 16) * 0x24;
        const off = u16(bytes, base - 6 - 2 * (r % 16));
        all.push(off);
        if ((u16(bytes, base - 4) >> r % 16) & 1) present.push(off);
      }
      const ends = [...all, used].sort((a, b) => a - b);
      const rows = present.map((off) => {
        const end = ends.find((e) => e > off) ?? used;
        return bytes.subarray(0x28 + off, 0x28 + end);
      });
      pages.push({ index, bytes, flags, rows });
      if (index === last) break;
      index = u32(bytes, 0x0c);
    }
    tables.push({ type, pages });
  }
  return tables;
}

function str(row: Uint8Array, at: number): string {
  const kind = row[at];
  if (kind === 0x40 || kind === 0x90) {
    const len = u16(row, at + 1);
    const body = row.subarray(at + 4, at + len);
    return new TextDecoder(kind === 0x40 ? 'latin1' : 'utf-16le').decode(body);
  }
  return new TextDecoder('latin1').decode(row.subarray(at + 1, at + (kind >> 1)));
}

type Fields = Record<string, string | number>;

/** Row → named fields, and the field that identifies it. */
function decode(type: number, row: Uint8Array): { key: string; fields: Fields } {
  const f: Fields = { rowLength: row.length };
  switch (type) {
    case 0: {
      const names = ['subtype', 'index_shift'];
      f[names[0]] = u16(row, 0);
      f[names[1]] = u16(row, 2);
      const u32s: [string, number][] = [
        ['bitmask', 4], ['sample_rate', 8], ['composer_id', 0x0c], ['file_size', 0x10], ['u2', 0x14],
        ['u3u4', 0x18], ['artwork_id', 0x1c], ['key_id', 0x20], ['original_artist_id', 0x24], ['label_id', 0x28],
        ['remixer_id', 0x2c], ['bitrate', 0x30], ['track_number', 0x34], ['tempo', 0x38], ['genre_id', 0x3c],
        ['album_id', 0x40], ['artist_id', 0x44], ['id', 0x48],
      ];
      for (const [k, o] of u32s) f[k] = u32(row, o);
      const u16s: [string, number][] = [
        ['disc', 0x4c], ['play_count', 0x4e], ['year', 0x50], ['sample_depth', 0x52], ['duration', 0x54],
        ['u5', 0x56], ['file_type', 0x5a], ['u7', 0x5c],
      ];
      for (const [k, o] of u16s) f[k] = u16(row, o);
      f.color = row[0x58];
      f.rating = row[0x59];
      for (let s = 0; s < 21; s++) {
        const off = u16(row, 0x5e + 2 * s);
        f[`string_${s}_offset`] = off;
        f[`string_${s}`] = str(row, off);
      }
      return { key: String(f.id), fields: f };
    }
    case 1:
    case 4:
    case 13:
      f.id = u32(row, 0);
      f.name = str(row, 4);
      return { key: String(f.id), fields: f };
    case 2:
      f.subtype = u16(row, 0);
      f.index_shift = u16(row, 2);
      f.id = u32(row, 4);
      f.u8 = row[8];
      f.name_offset = row[9];
      f.name = str(row, row[9]);
      return { key: String(f.id), fields: f };
    case 3:
      f.subtype = u16(row, 0);
      f.index_shift = u16(row, 2);
      f.artist_id = u32(row, 8);
      f.id = u32(row, 0x0c);
      f.name = str(row, row[0x15]);
      return { key: String(f.id), fields: f };
    case 5:
      f.id = u32(row, 0);
      f.id2 = u32(row, 4);
      f.name = str(row, 8);
      return { key: String(f.id), fields: f };
    case 6:
      f.head = u32(row, 0);
      f.u8a = row[4];
      f.id = u16(row, 5);
      f.u8b = row[7];
      f.name = str(row, 8);
      return { key: String(f.id), fields: f };
    case 7:
      f.parent = u32(row, 0);
      f.unknown = u32(row, 4);
      f.sort = u32(row, 8);
      f.id = u32(row, 0x0c);
      f.folder = u32(row, 0x10);
      f.name = str(row, 0x14);
      return { key: String(f.id), fields: f };
    case 8:
      f.index = u32(row, 0);
      f.track = u32(row, 4);
      f.playlist = u32(row, 8);
      return { key: `${f.playlist}:${f.index}`, fields: f };
    default:
      return { key: '?', fields: f };
  }
}

/* ------------------------------------------------- building the library */

function libraryFromFixture(): BuildLibrary {
  const buffer = fixture.buffer.slice(fixture.byteOffset, fixture.byteOffset + fixture.byteLength) as ArrayBuffer;
  const db = parseRekordboxDatabaseFromBuffer(buffer);
  // The app model does not carry every field export.pdb has. A recovered library
  // may know them; here they come from the independent reader.
  const extra = new Map<number, Fields>();
  for (const page of readTables(fixture)[0].pages) {
    for (const row of page.rows) {
      const { fields } = decode(0, row);
      extra.set(Number(fields.id), fields);
    }
  }
  const tracks: BuildTrack[] = db.tracks.map((t) => {
    const f = extra.get(t.id)!;
    return {
      ...t,
      analyzePath: String(f.string_14),
      analyzeDate: String(f.string_15),
      releaseDate: String(f.string_11),
      mixName: String(f.string_12),
      comment: String(f.string_16),
      sampleRate: Number(f.sample_rate),
      sampleDepth: Number(f.sample_depth),
      fileSize: Number(f.file_size),
      trackNumber: Number(f.track_number),
      discNumber: Number(f.disc),
      playCount: Number(f.play_count),
      colorId: Number(f.color),
    };
  });
  return { tracks, playlists: db.playlists };
}

/* ------------------------------------------------------------- comparing */

/** Page-number fields: header page_index and next_page; index body page_index and next_page. */
function maskPageNumbers(page: Uint8Array): Uint8Array {
  const out = page.slice();
  out.fill(0, 0x04, 0x08);
  out.fill(0, 0x0c, 0x10);
  if ((out[0x1b] & 0x40) !== 0) out.fill(0, 0x28, 0x30);
  return out;
}

function firstByteDifference(a: Uint8Array, b: Uint8Array): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) if (a[i] !== b[i]) return i;
  return -1;
}

const BUILT_WITH_ROWS = new Set([0, 1, 2, 3, 4, 5, 6, 7, 8, 13]);

function compare(original: Uint8Array, rebuilt: Uint8Array): string[] {
  const diffs: string[] = [];
  const a = readTables(original);
  const b = readTables(rebuilt);
  expect(b.map((t) => t.type)).toEqual(a.map((t) => t.type));
  for (let i = 0; i < a.length; i++) {
    const type = a[i].type;
    const origRows = a[i].pages.flatMap((p) => p.rows);
    if (!BUILT_WITH_ROWS.has(type) || origRows.length === 0) {
      // Copied (or empty in both): whole pages, page numbers masked.
      if (a[i].pages.length !== b[i].pages.length) diffs.push(`table ${type}: ${a[i].pages.length} pages became ${b[i].pages.length}`);
      a[i].pages.forEach((p, k) => {
        const q = b[i].pages[k];
        if (!q) return;
        const at = firstByteDifference(maskPageNumbers(p.bytes), maskPageNumbers(q.bytes));
        if (at >= 0) diffs.push(`table ${type} page ${k}: first differing byte 0x${at.toString(16)}`);
      });
      continue;
    }
    // Built: rows keyed by id.
    const want = new Map(origRows.map((r) => [decode(type, r).key, decode(type, r).fields]));
    const got = new Map(b[i].pages.flatMap((p) => p.rows).map((r) => [decode(type, r).key, decode(type, r).fields]));
    for (const key of new Set([...want.keys(), ...got.keys()])) {
      const w = want.get(key);
      const g = got.get(key);
      if (!w || !g) {
        diffs.push(`table ${type} row ${key}: ${w ? 'missing from rebuild' : 'not in original'}`);
        continue;
      }
      for (const field of Object.keys(w)) {
        if (w[field] !== g[field]) {
          diffs.push(`table ${type} row ${key} ${field}: ${JSON.stringify(w[field])} -> ${JSON.stringify(g[field])}`);
        }
      }
    }
    // Page-level facts of built tables.
    const flags = (t: Table) => t.pages.map((p) => p.flags.toString(16)).join(',');
    if (flags(a[i]) !== flags(b[i])) diffs.push(`table ${type} page flags: ${flags(a[i])} -> ${flags(b[i])}`);
    const idx = (t: Table) => u16(t.pages[0].bytes, 0x26) + '/' + u32(t.pages[0].bytes, 0x3c).toString(16);
    if (idx(a[i]) !== idx(b[i])) diffs.push(`table ${type} index entries: ${idx(a[i])} -> ${idx(b[i])}`);
  }
  return diffs;
}

/**
 * Every difference left, each explained in KNOWN-DIFFERENCES.md. Matched as
 * patterns so a value that merely moves does not hide a new kind of difference.
 */
const KNOWN: RegExp[] = [
  /^table 0 row \d+ u2: /, // D1
  /^table 0 row \d+ string_[23]: "2" -> "1"$/, // D2
  /^table 0 row \d+ index_shift: /, // D3
  /^table 2 row 1 index_shift: 32 -> 0$/, // D3
  /^table (0|2|7|8) page flags: 64,34 -> 64,24$/, // D4
  /^table (0|2|7|8) index entries: 1\/[0-9a-f]+ -> 0\/1ffffff8$/, // D5
  /^table 0 row 6 rowLength: 384 -> 336$/, // D6
];

describe('the oracle: rebuilding the real export', () => {
  const library = libraryFromFixture();
  const result = buildExportPdb(library, fixture);

  it('builds and passes its own verifier', () => {
    expect(result.report.reasons).toEqual([]);
    expect(result.report.ok).toBe(true);
  });

  it('differs from the original only where KNOWN-DIFFERENCES.md says why', () => {
    const diffs = compare(fixture, result.bytes!);
    if (process.env.ORACLE_DEBUG) console.warn(diffs.join("\n"));
    const unexplained = diffs.filter((d) => !KNOWN.some((k) => k.test(d)));
    expect(unexplained).toEqual([]);
    // Nothing in the playlist tree may differ at all.
    expect(diffs.filter((d) => d.startsWith('table 7 row'))).toEqual([]);
  });

  it('copies the columns table and types 17, 18 and 19 byte for byte', () => {
    const diffs = compare(fixture, result.bytes!);
    expect(diffs.filter((d) => /^table (16|17|18|19) /.test(d))).toEqual([]);
  });

  it('writes the same playlist rows, lookup rows and colour rows as rekordbox, field for field', () => {
    const diffs = compare(fixture, result.bytes!);
    expect(diffs.filter((d) => /^table [1-8] row /.test(d) && !/index_shift/.test(d))).toEqual([]);
  });
});
