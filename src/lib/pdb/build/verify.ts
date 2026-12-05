/**
 * The builder's gate. A built file is kept only if:
 *
 *  a. `assessPdb` calls it ok, the app's own parser reads back exactly the
 *     tracks, playlist tree and ordered entries that were meant to be written,
 *     and every track string slot the library supplied reads back unchanged;
 *  b. a structural walk written here — not shared with the builder — finds every
 *     table chain whole: index page first, page types and indices right, row
 *     groups agreeing with their counts, no page in two tables, the file exactly
 *     `max(last_page) + 1` pages, and the file sequence above every page's.
 */

import { parseRekordboxDatabaseFromBuffer } from '@/lib/rekordbox-parser';
import { assessPdb } from '@/lib/recovery/assess';
import type { Playlist, RekordboxDatabase, Track } from '@/types/rekordbox';
import { decodeDeviceSqlString } from '../devicesql';
import { expectedDatabase, normalizeLibrary } from './normalize';
import type { BuildLibrary, VerifyResult } from './types';

const LEN = 4096;
const MAX_PROBLEMS = 50;

/* ------------------------------------------------------------ structure (b) */

export interface StructureFacts {
  pageCount: number;
  sequence: number;
  nextUnused: number;
  tables: { type: number; first: number; last: number; empty: number; pages: number[] }[];
}

export function checkStructure(bytes: Uint8Array, problems: string[]): StructureFacts | null {
  const say = (s: string) => {
    if (problems.length < MAX_PROBLEMS) problems.push(s);
  };
  if (bytes.byteLength < 2 * LEN || bytes.byteLength % LEN !== 0) {
    say('The file is not a whole number of 4096-byte pages.');
    return null;
  }
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const pageCount = bytes.byteLength / LEN;
  if (v.getUint32(0, true) !== 0 || v.getUint32(4, true) !== LEN) say('File header does not declare 4096-byte pages.');
  const numTables = v.getUint32(8, true);
  if (numTables === 0 || 0x1c + numTables * 16 > LEN) {
    say(`Implausible table count ${numTables}.`);
    return null;
  }
  const fileSeq = v.getUint32(0x14, true);
  const nextUnused = v.getUint32(0x0c, true);
  const owner = new Map<number, number>();
  const tables: StructureFacts['tables'] = [];
  let maxLast = 0;

  for (let t = 0; t < numTables; t++) {
    const at = 0x1c + t * 16;
    const type = v.getUint32(at, true);
    const empty = v.getUint32(at + 4, true);
    const first = v.getUint32(at + 8, true);
    const last = v.getUint32(at + 12, true);
    maxLast = Math.max(maxLast, last);
    if (tables.some((x) => x.type === type)) say(`Table ${type} is listed twice.`);
    if (first === 0 || first >= pageCount || last >= pageCount) {
      say(`Table ${type} points outside the file (first ${first}, last ${last}).`);
      continue;
    }
    if (empty >= nextUnused) say(`Table ${type}: empty candidate ${empty} is not below next_unused_page ${nextUnused}.`);
    const pages: number[] = [];
    let index = first;
    for (let guard = 0; guard <= pageCount; guard++) {
      if (owner.has(index)) {
        say(`Page ${index} belongs to table ${owner.get(index)} and table ${type}.`);
        break;
      }
      owner.set(index, type);
      pages.push(index);
      const o = index * LEN;
      if (v.getUint32(o, true) !== 0) say(`Page ${index} does not start with four zero bytes.`);
      if (v.getUint32(o + 4, true) !== index) say(`Page ${index} says it is page ${v.getUint32(o + 4, true)}.`);
      if (v.getUint32(o + 8, true) !== type) say(`Page ${index} is type ${v.getUint32(o + 8, true)}, in table ${type}.`);
      const seq = v.getUint32(o + 0x10, true);
      if (seq >= fileSeq) say(`Page ${index} has sequence ${seq}, not below the file's ${fileSeq}.`);
      const flags = bytes[o + 0x1b];
      const isIndex = pages.length === 1;
      if (isIndex) {
        if (flags !== 0x64) say(`Table ${type} does not open with an index page (flags ${flags.toString(16)}).`);
        if (v.getUint32(o + 0x28, true) !== index) say(`Index page ${index} names itself page ${v.getUint32(o + 0x28, true)}.`);
      } else {
        if ((flags & 0x40) !== 0) say(`Page ${index} of table ${type} is not a data page.`);
        checkRows(v, index, say);
      }
      const nextPage = v.getUint32(o + 0x0c, true);
      if (index === last) {
        if (nextPage !== empty) say(`Last page ${index} of table ${type} does not point at its empty candidate.`);
        break;
      }
      if (nextPage === 0 || nextPage >= pageCount) {
        say(`Table ${type} ends at page ${index} before its last page ${last}.`);
        break;
      }
      index = nextPage;
    }
    tables.push({ type, first, last, empty, pages });
  }
  for (const t of tables) {
    if (owner.has(t.empty)) say(`Empty candidate ${t.empty} of table ${t.type} is inside a chain.`);
    if (t.empty < pageCount) {
      const o = t.empty * LEN;
      if (bytes.subarray(o, o + LEN).some((b) => b !== 0)) say(`Empty candidate ${t.empty} of table ${t.type} is not blank.`);
    }
  }
  if (pageCount !== maxLast + 1) say(`The file is ${pageCount} pages; its tables end at page ${maxLast}.`);
  if (nextUnused < pageCount) say(`next_unused_page ${nextUnused} is inside the file.`);
  return { pageCount, sequence: fileSeq, nextUnused, tables };
}

function checkRows(v: DataView, index: number, say: (s: string) => void): void {
  const o = index * LEN;
  const packed = v.getUint32(o + 0x18, true);
  const nro = packed & 0x1fff;
  const nrows = (packed >>> 13) & 0x7ff;
  const free = v.getUint16(o + 0x1c, true);
  const used = v.getUint16(o + 0x1e, true);
  const groups = Math.ceil(nro / 16);
  if (0x28 + used + groups * 0x24 > LEN) {
    say(`Page ${index}: heap and row index overlap.`);
    return;
  }
  if (nro > 0 && free + used + 2 * nro + 4 * groups + 0x28 !== LEN) say(`Page ${index}: free and used sizes do not add up.`);
  let present = 0;
  for (let g = 0; g < groups; g++) {
    const base = o + LEN - g * 0x24;
    const flags = v.getUint16(base - 4, true);
    const inGroup = Math.min(16, nro - g * 16);
    if (inGroup < 16 && flags >> inGroup !== 0) say(`Page ${index}: a row flag is set past the last row.`);
    for (let i = 0; i < inGroup; i++) {
      if (((flags >> i) & 1) === 0) continue;
      present++;
      const off = v.getUint16(base - 6 - 2 * i, true);
      if (off >= used) say(`Page ${index}: row ${g * 16 + i} starts past the heap.`);
    }
  }
  if (present !== nrows) say(`Page ${index}: ${present} rows flagged present, header says ${nrows}.`);
}

/* ----------------------------------------------------- track strings (a) */

/** Track id → its 21 strings, read without the app parser. */
export function readTrackStrings(bytes: Uint8Array, facts: StructureFacts): Map<number, string[]> {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = new Map<number, string[]>();
  const table = facts.tables.find((t) => t.type === 0);
  if (!table) return out;
  for (const index of table.pages.slice(1)) {
    const o = index * LEN;
    const nro = v.getUint32(o + 0x18, true) & 0x1fff;
    for (let r = 0; r < nro; r++) {
      const g = Math.floor(r / 16);
      const base = o + LEN - g * 0x24;
      if (((v.getUint16(base - 4, true) >> r % 16) & 1) === 0) continue;
      const row = o + 0x28 + v.getUint16(base - 6 - 2 * (r % 16), true);
      if (row + 0x88 > o + LEN) continue;
      const strings: string[] = [];
      for (let s = 0; s < 21; s++) {
        const at = row + v.getUint16(row + 0x5e + 2 * s, true);
        strings.push(decodeDeviceSqlString(v, at, o + LEN)?.text ?? '\u0000<unreadable>');
      }
      out.set(v.getUint32(row + 0x48, true), strings);
    }
  }
  return out;
}

/* ----------------------------------------------------------- comparison */

function sameTrack(a: Track, b: Track): string | null {
  const fields: (keyof Track)[] = ['title', 'artist', 'album', 'genre', 'key', 'label', 'duration', 'bpm', 'bitrate', 'rating', 'filePath', 'year'];
  for (const f of fields) {
    if ((a[f] ?? null) !== (b[f] ?? null)) return `${String(f)}: wrote ${JSON.stringify(b[f])}, read ${JSON.stringify(a[f])}`;
  }
  const day = (d: Date) => (d.getTime() === 0 ? '' : d.toISOString().slice(0, 10));
  if (day(a.dateAdded) !== day(b.dateAdded)) return `dateAdded: wrote ${day(b.dateAdded)}, read ${day(a.dateAdded)}`;
  return null;
}

function flatten(list: Playlist[], parent: number | null, out: string[]): void {
  list.forEach((p, i) => {
    out.push(`${p.id}|${parent ?? 0}|${i}|${p.isFolder ? 'F' : 'P'}|${p.name}|${p.trackIds.join(',')}`);
    flatten(p.children, p.id, out);
  });
}

export function compareDatabases(actual: RekordboxDatabase, expected: RekordboxDatabase, problems: string[]): void {
  const say = (s: string) => {
    if (problems.length < MAX_PROBLEMS) problems.push(s);
  };
  if (actual.tracks.length !== expected.tracks.length) {
    say(`Wrote ${expected.tracks.length} tracks, read back ${actual.tracks.length}.`);
  }
  const got = new Map(actual.tracks.map((t) => [t.id, t]));
  for (const want of expected.tracks) {
    const t = got.get(want.id);
    if (!t) say(`Track ${want.id} did not read back.`);
    else {
      const diff = sameTrack(t, want);
      if (diff) say(`Track ${want.id} ${diff}.`);
    }
  }
  const a: string[] = [];
  const e: string[] = [];
  flatten(actual.playlists, null, a);
  flatten(expected.playlists, null, e);
  if (a.length !== e.length) say(`Wrote ${e.length} playlists and folders, read back ${a.length}.`);
  for (let i = 0; i < Math.max(a.length, e.length); i++) {
    if (a[i] !== e[i]) {
      say(`Playlist tree differs at entry ${i}: wrote ${JSON.stringify(e[i])}, read ${JSON.stringify(a[i])}.`);
      break;
    }
  }
}

export function verifyBuiltPdb(bytes: Uint8Array, library: BuildLibrary | RekordboxDatabase): VerifyResult {
  const problems: string[] = [];
  try {
    const assessment = assessPdb(bytes);
    if (assessment.health !== 'ok') problems.push(`assessPdb: ${assessment.health} — ${assessment.summary}`);

    const facts = checkStructure(bytes, problems);

    const norm = normalizeLibrary(library);
    const expected = expectedDatabase(norm);
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    compareDatabases(parseRekordboxDatabaseFromBuffer(buffer), expected, problems);

    if (facts) {
      const strings = readTrackStrings(bytes, facts);
      for (const t of norm.tracks) {
        const s = strings.get(t.id);
        if (!s) continue; // already reported by the parser comparison
        const want: [number, string, string][] = [
          [10, 'date added', t.dateAdded],
          [11, 'release date', t.strings.releaseDate],
          [12, 'mix name', t.strings.mixName],
          [14, 'analysis path', t.strings.analyzePath],
          [15, 'analysis date', t.strings.analyzeDate],
          [16, 'comment', t.strings.comment],
          [17, 'title', t.title],
          [19, 'file name', t.filePath.slice(t.filePath.lastIndexOf('/') + 1)],
          [20, 'file path', t.filePath],
        ];
        for (const [slot, label, value] of want) {
          if (s[slot] !== value && problems.length < MAX_PROBLEMS) {
            problems.push(`Track ${t.id} ${label}: wrote ${JSON.stringify(value)}, read ${JSON.stringify(s[slot])}.`);
          }
        }
      }
    }
  } catch (error) {
    problems.push(`Verification stopped: ${(error as Error)?.message ?? String(error)}`);
  }
  return { ok: problems.length === 0, problems };
}
