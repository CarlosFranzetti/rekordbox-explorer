/**
 * Salvage a damaged `export.pdb` by SCANNING for pages instead of following chains.
 *
 * The normal reader (`rekordbox-parser.ts`) starts at each table's `first_page` in the
 * file header and follows `next_page` links. One bad header, table pointer or link and
 * every page after the break is lost, although it sits intact in the file. This module
 * ignores the chains: it looks at every page-sized slot, decides from the page's own
 * header whether it is a real page, and decodes the rows of the ones that are.
 *
 * Read-only: it never touches the drive and never builds an export.pdb. Its output is
 * the same `RekordboxDatabase` the viewer uses (and so can go to XML).
 *
 * FORMAT AUTHORITY: Deep Symmetry's analysis
 *   https://djl-analysis.deepsymmetry.org/rekordbox-export-analysis/exports.html
 * and the Kaitai spec `src/main/kaitai/rekordbox_pdb.ksy` in
 *   https://github.com/Deep-Symmetry/crate-digger
 * Comments marked [ksy] are confirmed from that spec. Comments marked [inferred] are
 * this module's own judgement and were NOT confirmed against a real drive. No real
 * export.pdb was available when this was written; the tests use synthetic images.
 *
 * Scope: `export.pdb` only. `exportExt.pdb` reuses the page header but has a different
 * set of page types (tags = 3, tag_tracks = 4 [ksy]) that collide with albums and
 * labels here; a page alone cannot say which file it came from. Do not feed it in.
 */

import type { Playlist, RekordboxDatabase, Track } from '@/types/rekordbox';

/* -------------------------------------------------------------------- types */

export interface SalvagePageStats {
  /** Page-sized slots after the file header, including a cut-short final one. */
  total: number;
  /** Pages whose own header is self-consistent. Includes empty and index pages. */
  valid: number;
  /** Pages that are entirely zero bytes: never written, not damaged. */
  blank: number;
  /** Pages that hold something but whose header does not hold together. */
  unreadable: number;
  /** Valid pages by page type number [ksy page_type]. */
  byType: Record<number, number>;
  /** Valid pages that the file header's chains do not reach. */
  reachedOnlyByScan: number;
}

export interface SalvageRowStats {
  tracks: number;
  playlists: number;
  playlistEntries: number;
  /** Rows found more than once; the copy on the page with the newest sequence was kept. */
  superseded: number;
  /** Rows the index says are present but whose bytes could not be read. */
  undecodable: number;
}

export interface SalvageResult {
  database: RekordboxDatabase;
  pages: SalvagePageStats;
  rows: SalvageRowStats;
  /** History playlists recovered (they are under a top-level folder named HISTORY). */
  historyPlaylists: number;
  pageSize: number;
  pageSizeInferred: boolean;
  /** Plain language, for a DJ. */
  notes: string[];
}

/* ---------------------------------------------------------------- constants */

/** [ksy] page header is 0x28 bytes; rows start at heap_pos = page + 0x28. */
const PAGE_HEADER_SIZE = 0x28;
/** [ksy row_group] each group of up to 16 offsets occupies 0x24 bytes at the page end. */
const ROW_GROUP_SIZE = 0x24;
const ROWS_PER_GROUP = 16;
/** [inferred] rekordbox uses 4096; the spec only says the header carries it. */
const DEFAULT_PAGE_SIZE = 4096;
const CANDIDATE_PAGE_SIZES = [512, 1024, 2048, 4096, 8192, 16384, 32768, 65536];
/** [ksy page_type] known numbers are 0..19; leave headroom rather than reject new ones. */
const MAX_PAGE_TYPE = 0x3f;
/** [ksy] num_row_offsets is a 13-bit field. */
const MAX_ROW_OFFSETS = 0x1fff;
const MAX_ROWS_TOTAL = 2_000_000;
const MAX_STRING_BYTES = 2048;
const MAX_TABLES = 1000;

/** [ksy page_type] */
const TYPE_TRACKS = 0;
const TYPE_GENRES = 1;
const TYPE_ARTISTS = 2;
const TYPE_ALBUMS = 3;
const TYPE_LABELS = 4;
const TYPE_KEYS = 5;
const TYPE_PLAYLIST_TREE = 7;
const TYPE_PLAYLIST_ENTRIES = 8;
/**
 * [ksy page_type] history_playlists = 11, history_entries = 12 (decimal). Types 17 and 18
 * are `unknown_17`/`unknown_18` and 19 is `history` ("information to help rekordbox sync
 * history playlists"); those are NOT the history rows.
 */
const TYPE_HISTORY_PLAYLISTS = 11;
const TYPE_HISTORY_ENTRIES = 12;

const asciiDecoder = new TextDecoder('ascii');
const utf16Decoder = new TextDecoder('utf-16le');

/* ------------------------------------------------------------ page analysis */

interface PageHeader {
  index: number;
  type: number;
  next: number;
  sequence: number;
  numRowOffsets: number;
  flags: number;
  freeSize: number;
  usedSize: number;
}

type PageClass =
  | { kind: 'blank' }
  | { kind: 'unreadable' }
  | { kind: 'valid'; header: PageHeader; isData: boolean };

function isPlausiblePageSize(n: number): boolean {
  return n >= 512 && n <= 65536 && (n & (n - 1)) === 0;
}

function isAllZero(bytes: Uint8Array, start: number, end: number): boolean {
  for (let i = start; i < end; i++) if (bytes[i] !== 0) return false;
  return true;
}

/**
 * Classify one page from its own header alone.
 *
 * Rules that decide "valid":
 *  - bytes 0..3 are zero                     [ksy page.gap, contents 0,0,0,0]
 *  - page_index == offset / len_page         [ksy: "Matches the index we used to look up the page, sanity check?"]
 *  - type is a small number                  [ksy page_type 0..19; headroom to 0x3f]
 *  - num_row_offsets fits 13 bits and the row index (groups * 0x24) fits in the page
 *    [ksy row_group.base = len_page - group * 0x24]
 *  - free_size and used_size do not exceed the page [inferred: they are u16 byte counts]
 * Everything else about the header (next_page, sequence, the unknowns, even page_flags)
 * is recorded but not required: next_page legitimately points past the end of the file
 * on the last page [ksy], and the flag values are only partly understood.
 */
function classifyPage(bytes: Uint8Array, view: DataView, start: number, pageSize: number): PageClass {
  const end = start + pageSize;
  if (end > bytes.length) return { kind: 'unreadable' }; // cut-short final page
  const slot = start / pageSize;

  if (view.getUint32(start, true) !== 0 || view.getUint32(start + 4, true) !== slot) {
    return isAllZero(bytes, start, end) ? { kind: 'blank' } : { kind: 'unreadable' };
  }
  const type = view.getUint32(start + 8, true);
  if (type > MAX_PAGE_TYPE) return { kind: 'unreadable' };

  // [ksy] u4 at 0x18 is read bit-little-endian: num_row_offsets b13, num_rows b11, then
  // page_flags u1 at byte 0x1b.
  const packed = view.getUint32(start + 0x18, true);
  const numRowOffsets = packed & 0x1fff;
  const flags = (packed >>> 24) & 0xff;
  const freeSize = view.getUint16(start + 0x1c, true);
  const usedSize = view.getUint16(start + 0x1e, true);

  const groups = Math.ceil(numRowOffsets / ROWS_PER_GROUP);
  if (numRowOffsets > MAX_ROW_OFFSETS) return { kind: 'unreadable' };
  if (PAGE_HEADER_SIZE + groups * ROW_GROUP_SIZE > pageSize) return { kind: 'unreadable' };
  if (freeSize > pageSize || usedSize > pageSize) return { kind: 'unreadable' };

  return {
    kind: 'valid',
    // [ksy] is_data_page = (page_flags & 0x40) == 0. Pages with the bit set (flags 0x44,
    // 0x64: "strange"/index pages) hold no rows we decode.
    isData: (flags & 0x40) === 0,
    header: {
      index: slot,
      type,
      next: view.getUint32(start + 0x0c, true),
      sequence: view.getUint32(start + 0x10, true),
      numRowOffsets,
      flags,
      freeSize,
      usedSize,
    },
  };
}

/** How many slots at this size look like page starts: zero gap, matching index, sane type. */
function scorePageSize(view: DataView, length: number, size: number): number {
  let score = 0;
  for (let slot = 1; (slot + 1) * size <= length; slot++) {
    const at = slot * size;
    if (
      view.getUint32(at, true) === 0 &&
      view.getUint32(at + 4, true) === slot &&
      view.getUint32(at + 8, true) <= MAX_PAGE_TYPE
    ) {
      score++;
    }
  }
  return score;
}

function choosePageSize(view: DataView, length: number): { size: number; inferred: boolean } {
  const declared = length >= 8 ? view.getUint32(4, true) : 0;
  let best = 0;
  let bestScore = 0;
  for (const candidate of CANDIDATE_PAGE_SIZES) {
    const score = scorePageSize(view, length, candidate);
    if (score > bestScore) {
      best = candidate;
      bestScore = score;
    }
  }
  if (isPlausiblePageSize(declared)) {
    // A power of two in range can still be wrong if the header was damaged into one.
    // Keep it unless it finds no pages at all while another size finds some.
    if (bestScore === 0 || scorePageSize(view, length, declared) > 0) {
      return { size: declared, inferred: false };
    }
  }
  return { size: bestScore > 0 ? best : DEFAULT_PAGE_SIZE, inferred: true };
}

/* ------------------------------------------------------------ row decoding */

/**
 * DeviceSQL string. [ksy device_sql_string] as the existing parser and the fixture encoder
 * also read it: odd first byte = short ASCII (length = byte >> 1 counts the byte itself);
 * 0x40 = long ASCII; 0x90 = long UTF-16LE (u16 length at +1 counts the 4-byte header).
 * Bounded by `limit` and capped at MAX_STRING_BYTES. Returns '' for anything malformed.
 */
function readString(view: DataView, offset: number, limit: number): string {
  if (offset < 0 || offset + 1 > limit) return '';
  const kind = view.getUint8(offset);
  const base = view.byteOffset + offset;
  if (kind === 0x40 || kind === 0x90) {
    if (offset + 4 > limit) return '';
    const length = view.getUint16(offset + 1, true);
    if (length < 4 || offset + length > limit) return '';
    const payload = new Uint8Array(view.buffer, base + 4, Math.min(length - 4, MAX_STRING_BYTES));
    return (kind === 0x40 ? asciiDecoder : utf16Decoder).decode(payload);
  }
  if ((kind & 1) === 1) {
    const length = kind >> 1;
    if (length < 1 || offset + length > limit) return '';
    return asciiDecoder.decode(new Uint8Array(view.buffer, base + 1, Math.min(length - 1, MAX_STRING_BYTES)));
  }
  return '';
}

interface RawTrack {
  id: number;
  title: string;
  filePath: string;
  dateAdded: string;
  artistId: number;
  albumId: number;
  genreId: number;
  keyId: number;
  labelId: number;
  bpm100: number;
  bitrate: number;
  duration: number;
  year: number;
  rating: number;
}
interface RawNode {
  id: number;
  parentId: number;
  sortOrder: number;
  isFolder: boolean;
  name: string;
}
interface RawEntry {
  playlistId: number;
  trackId: number;
  index: number;
}
interface NamedRow {
  id: number;
  name: string;
}

/** Track row. Layout: [ksy track_row], same offsets the existing parser reads. */
function decodeTrack(view: DataView, row: number, limit: number): RawTrack | null {
  // 0x5e + 21 u16 string offsets = 0x88 bytes of fixed layout [ksy ofs_strings].
  if (row + 0x88 > limit) return null;
  const id = view.getUint32(row + 0x48, true);
  if (id === 0) return null;
  const str = (index: number): string => {
    const ofs = view.getUint16(row + 0x5e + index * 2, true);
    return ofs === 0 ? '' : readString(view, row + ofs, limit);
  };
  const tempo = view.getUint32(row + 0x38, true);
  const bitrate = view.getUint32(row + 0x30, true);
  return {
    id,
    // string slots: 10 = date added, 17 = title, 20 = file path (as the existing parser).
    title: str(17),
    filePath: str(20),
    dateAdded: str(10),
    artistId: view.getUint32(row + 0x44, true),
    albumId: view.getUint32(row + 0x40, true),
    genreId: view.getUint32(row + 0x3c, true),
    keyId: view.getUint32(row + 0x20, true),
    labelId: view.getUint32(row + 0x28, true),
    // An implausible number blanks that one field rather than dropping the track.
    bpm100: tempo > 100000 ? 0 : tempo,
    bitrate: bitrate > 100000 ? 0 : bitrate,
    duration: view.getUint16(row + 0x54, true),
    year: view.getUint16(row + 0x50, true),
    rating: view.getUint8(row + 0x59),
  };
}

/** [ksy artist_row] subtype u2, index_shift u2, id u4 @4, 0x03 @8, ofs_name_near u1 @9; far u2 @0x0a if subtype & 4. */
function decodeArtist(view: DataView, row: number, limit: number): NamedRow | null {
  if (row + 10 > limit) return null;
  const id = view.getUint32(row + 4, true);
  if (id === 0) return null;
  const far = (view.getUint16(row, true) & 0x04) !== 0;
  if (far && row + 0x0c > limit) return null;
  const ofs = far ? view.getUint16(row + 0x0a, true) : view.getUint8(row + 9);
  return { id, name: readString(view, row + ofs, limit) };
}

/**
 * [ksy album_row] id u4 @0x0c, ofs_name_near u1 @0x15, ofs_name_far u2 @0x16 when subtype & 4.
 * The existing parser also tries id @4 and name offset @0x11 and the 0x100 subtype bit
 * (copied here for parity; those are not in the spec).
 */
function decodeAlbum(view: DataView, row: number, limit: number): NamedRow | null {
  if (row + 0x16 > limit) return null;
  const subtype = view.getUint16(row, true);
  let id = view.getUint32(row + 0x0c, true);
  if (id === 0) id = view.getUint32(row + 4, true);
  if (id === 0) return null;
  const candidates: number[] = [];
  const far = row + 0x18 <= limit ? view.getUint16(row + 0x16, true) : 0;
  if ((subtype & 0x100) !== 0 && far > 0 && far < 1000) candidates.push(far);
  const near = view.getUint8(row + 0x15);
  if (near > 0 && near < 200) candidates.push(near);
  const legacy = view.getUint8(row + 0x11);
  if (legacy > 0 && legacy < 200) candidates.push(legacy);
  if ((subtype & 0x04) !== 0 && far > 0 && far < 1000) candidates.push(far);
  for (const ofs of candidates) {
    const name = readString(view, row + ofs, limit);
    if (name) return { id, name };
  }
  return { id, name: '' };
}

/** [ksy genre_row / label_row] id u4, name. */
function decodeIdName(view: DataView, row: number, limit: number): NamedRow | null {
  if (row + 4 > limit) return null;
  const id = view.getUint32(row, true);
  if (id === 0) return null;
  return { id, name: readString(view, row + 4, limit) };
}

/** [ksy key_row] id u4, id2 u4, name. */
function decodeKey(view: DataView, row: number, limit: number): NamedRow | null {
  if (row + 8 > limit) return null;
  const id = view.getUint32(row, true);
  if (id === 0) return null;
  return { id, name: readString(view, row + 8, limit) };
}

/** [ksy playlist_tree_row] parent_id @0, sort_order @8, id @0x0c, raw_is_folder @0x10, name @0x14. */
function decodeNode(view: DataView, row: number, limit: number): RawNode | null {
  if (row + 0x14 > limit) return null;
  const id = view.getUint32(row + 0x0c, true);
  if (id === 0) return null;
  return {
    id,
    parentId: view.getUint32(row, true),
    sortOrder: view.getUint32(row + 8, true),
    isFolder: view.getUint32(row + 0x10, true) !== 0,
    name: readString(view, row + 0x14, limit),
  };
}

/** [ksy playlist_entry_row] entry_index @0, track_id @4, playlist_id @8. */
function decodeEntry(view: DataView, row: number, limit: number): RawEntry | null {
  if (row + 12 > limit) return null;
  const trackId = view.getUint32(row + 4, true);
  const playlistId = view.getUint32(row + 8, true);
  if (trackId === 0 || playlistId === 0) return null;
  return { index: view.getUint32(row, true), trackId, playlistId };
}

/**
 * [ksy history_entry_row] track_id @0, playlist_id @4, entry_index @8 — NOTE the order
 * differs from playlist_entry_row.
 */
function decodeHistoryEntry(view: DataView, row: number, limit: number): RawEntry | null {
  if (row + 12 > limit) return null;
  const trackId = view.getUint32(row, true);
  const playlistId = view.getUint32(row + 4, true);
  if (trackId === 0 || playlistId === 0) return null;
  return { trackId, playlistId, index: view.getUint32(row + 8, true) };
}

/* ------------------------------------------------------- newest-copy keeper */

/**
 * Keeps one value per key: the one from the page with the highest sequence number.
 *
 * What the spec says about `sequence` [ksy page.sequence]: "Sequence number updated to
 * the value of sequence from the database header when this page is edited. The value is
 * copied before the value of sequence in the database header is incremented." So a page
 * edited later carries a larger number, and the header's own number is the next one.
 *
 * What is NOT known: whether it ever wraps; whether a page that was merely copied or
 * moved keeps its old number; whether a row deleted from the newest page (presence bit
 * cleared) should hide an older copy of the same row on a stale page. This module
 * treats absent rows as nonexistent, so an older stale copy of a deleted row WILL come
 * back. [inferred] That errs towards giving a DJ their track back. A tie on sequence is
 * broken by the later page, then the later row, which is the order the chain reader uses.
 */
class Newest<T> {
  readonly map = new Map<string | number, { value: T; sequence: number }>();
  superseded = 0;
  put(key: string | number, value: T, sequence: number): void {
    const existing = this.map.get(key);
    if (existing) {
      this.superseded++;
      if (sequence < existing.sequence) return;
    }
    this.map.set(key, { value, sequence });
  }
  values(): T[] {
    return Array.from(this.map.values(), (entry) => entry.value);
  }
}

/* --------------------------------------------------------------- chain walk */

/**
 * Walk the table chains the way the header describes them, but leniently (a bad link
 * just ends that chain), and return the page slots they reach. Used only to find out
 * how many valid pages the normal reader could not see.
 */
function walkChains(
  view: DataView,
  length: number,
  pageSize: number,
  pages: PageClass[],
  headerUsable: boolean
): Set<number> {
  const reached = new Set<number>();
  if (!headerUsable || length < 0x1c) return reached;
  // [ksy] header: num_tables u4 @8, then 16-byte table entries from 0x1c:
  // type u4, empty_candidate u4, first_page u4, last_page u4.
  const declared = view.getUint32(8, true);
  const count = Math.min(declared, MAX_TABLES, Math.floor((Math.min(length, pageSize) - 0x1c) / 16));
  const pageCount = Math.floor(length / pageSize); // slots; slot 0 is the file header
  const visited = new Set<number>();
  for (let t = 0; t < count; t++) {
    const at = 0x1c + t * 16;
    const type = view.getUint32(at, true);
    const first = view.getUint32(at + 8, true);
    const last = view.getUint32(at + 12, true);
    let p = first;
    // [ksy table.last_page] stop at last_page, or when the link leads to a page of a different type.
    while (p >= 1 && p < pageCount && !visited.has(p)) {
      const page = pages[p - 1];
      if (!page || page.kind !== 'valid' || page.header.type !== type) break;
      visited.add(p);
      reached.add(p);
      if (p === last) break;
      p = page.header.next;
    }
  }
  return reached;
}

/* --------------------------------------------------------------------- main */

function emptyResult(pageSize: number, inferred: boolean, notes: string[]): SalvageResult {
  return {
    database: { tracks: [], playlists: [] },
    pages: { total: 0, valid: 0, blank: 0, unreadable: 0, byType: {}, reachedOnlyByScan: 0 },
    rows: { tracks: 0, playlists: 0, playlistEntries: 0, superseded: 0, undecodable: 0 },
    historyPlaylists: 0,
    pageSize,
    pageSizeInferred: inferred,
    notes,
  };
}

const plural = (n: number, one: string, many: string) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

export function salvagePdb(bytes: Uint8Array): SalvageResult {
  try {
    return salvage(bytes);
  } catch {
    // Never throw out of a recovery path. This is a last resort; every read below is bounded.
    return emptyResult(DEFAULT_PAGE_SIZE, true, [
      'This file could not be read as a rekordbox library. Nothing was found in it. Your drive was not changed.',
    ]);
  }
}

function salvage(bytes: Uint8Array): SalvageResult {
  const length = bytes.length;
  const view = new DataView(bytes.buffer, bytes.byteOffset, length);

  if (length < 512) {
    return emptyResult(DEFAULT_PAGE_SIZE, true, [
      length === 0
        ? 'The file is empty, so there is nothing to salvage.'
        : `The file is only ${plural(length, 'byte', 'bytes')} long, too small to hold a library. There is nothing to salvage.`,
    ]);
  }

  const { size: pageSize, inferred } = choosePageSize(view, length);
  const notes: string[] = [];

  // Slot 0 is the file header [ksy: "The first block has a header that establishes the block size"].
  const slots = Math.ceil(length / pageSize);
  const total = Math.max(0, slots - 1);
  const pages: PageClass[] = new Array(total);
  const stats: SalvagePageStats = { total, valid: 0, blank: 0, unreadable: 0, byType: {}, reachedOnlyByScan: 0 };

  for (let i = 0; i < total; i++) {
    const cls = classifyPage(bytes, view, (i + 1) * pageSize, pageSize);
    pages[i] = cls;
    if (cls.kind === 'valid') {
      stats.valid++;
      stats.byType[cls.header.type] = (stats.byType[cls.header.type] ?? 0) + 1;
    } else if (cls.kind === 'blank') stats.blank++;
    else stats.unreadable++;
  }

  // ---- rows
  const tracks = new Newest<RawTrack>();
  const artists = new Newest<NamedRow>();
  const albums = new Newest<NamedRow>();
  const genres = new Newest<NamedRow>();
  const keys = new Newest<NamedRow>();
  const labels = new Newest<NamedRow>();
  const nodes = new Newest<RawNode>();
  const entries = new Newest<RawEntry>();
  const historyLists = new Newest<NamedRow>();
  const historyEntries = new Newest<RawEntry>();
  let undecodable = 0;
  let decoded = 0;
  let rowCapHit = false;

  for (let i = 0; i < total && !rowCapHit; i++) {
    const page = pages[i];
    if (page.kind !== 'valid' || !page.isData) continue;
    const { header } = page;
    const type = header.type;
    if (type > TYPE_HISTORY_ENTRIES || type === 6 || type === 9 || type === 10) continue; // no decoder
    const start = (i + 1) * pageSize;
    const groups = Math.ceil(header.numRowOffsets / ROWS_PER_GROUP);
    const heap = start + PAGE_HEADER_SIZE;
    // Rows live below the row index [ksy: the index "builds backwards from the end of the page"].
    const limit = start + pageSize - groups * ROW_GROUP_SIZE;
    for (let g = 0; g < groups; g++) {
      const base = start + pageSize - g * ROW_GROUP_SIZE;
      // [ksy row_group] presence bits at base-4: low bit = first offset, which sits at base-6.
      const present = view.getUint16(base - 4, true);
      for (let r = 0; r < ROWS_PER_GROUP; r++) {
        if (((present >> r) & 1) === 0) continue; // absent bit = deleted row, never decoded
        if (g * ROWS_PER_GROUP + r >= header.numRowOffsets) continue;
        if (++decoded > MAX_ROWS_TOTAL) {
          rowCapHit = true;
          break;
        }
        const ofs = view.getUint16(base - 6 - r * 2, true);
        const row = heap + ofs;
        if (row >= limit) {
          undecodable++;
          continue;
        }
        const seq = header.sequence;
        let ok = true;
        switch (type) {
          case TYPE_TRACKS: {
            const v = decodeTrack(view, row, limit);
            if (v) tracks.put(v.id, v, seq);
            else ok = false;
            break;
          }
          case TYPE_ARTISTS: {
            const v = decodeArtist(view, row, limit);
            if (v) artists.put(v.id, v, seq);
            else ok = false;
            break;
          }
          case TYPE_ALBUMS: {
            const v = decodeAlbum(view, row, limit);
            if (v) albums.put(v.id, v, seq);
            else ok = false;
            break;
          }
          case TYPE_GENRES: {
            const v = decodeIdName(view, row, limit);
            if (v) genres.put(v.id, v, seq);
            else ok = false;
            break;
          }
          case TYPE_LABELS: {
            const v = decodeIdName(view, row, limit);
            if (v) labels.put(v.id, v, seq);
            else ok = false;
            break;
          }
          case TYPE_KEYS: {
            const v = decodeKey(view, row, limit);
            if (v) keys.put(v.id, v, seq);
            else ok = false;
            break;
          }
          case TYPE_PLAYLIST_TREE: {
            const v = decodeNode(view, row, limit);
            if (v) nodes.put(v.id, v, seq);
            else ok = false;
            break;
          }
          case TYPE_PLAYLIST_ENTRIES: {
            const v = decodeEntry(view, row, limit);
            if (v) entries.put(`${v.playlistId}:${v.index}`, v, seq);
            else ok = false;
            break;
          }
          case TYPE_HISTORY_PLAYLISTS: {
            // [ksy history_playlist_row] id u4, name.
            const v = decodeIdName(view, row, limit);
            if (v) historyLists.put(v.id, v, seq);
            else ok = false;
            break;
          }
          case TYPE_HISTORY_ENTRIES: {
            const v = decodeHistoryEntry(view, row, limit);
            if (v) historyEntries.put(`${v.playlistId}:${v.index}`, v, seq);
            else ok = false;
            break;
          }
        }
        if (!ok) undecodable++;
      }
      if (rowCapHit) break;
    }
  }

  // ---- chains the header describes, for the "only by scan" count
  const declaredTables = length >= 12 ? view.getUint32(8, true) : 0;
  const headerSane = !inferred && view.getUint32(0, true) === 0 && declaredTables >= 1 && declaredTables <= MAX_TABLES;
  const reached = walkChains(view, length, pageSize, pages, headerSane);
  for (let i = 0; i < total; i++) {
    if (pages[i].kind === 'valid' && !reached.has(i + 1)) stats.reachedOnlyByScan++;
  }

  // ---- assemble
  const artistName = (id: number) => artists.map.get(id)?.value.name ?? '';
  const albumName = (id: number) => albums.map.get(id)?.value.name ?? '';
  const genreName = (id: number) => genres.map.get(id)?.value.name ?? '';
  const keyName = (id: number) => keys.map.get(id)?.value.name ?? '';
  const labelName = (id: number) => labels.map.get(id)?.value.name ?? '';

  const outTracks: Track[] = tracks.values().map((t) => {
    const added = t.dateAdded ? new Date(t.dateAdded) : new Date();
    return {
      id: t.id,
      title: t.title || 'Unknown Title',
      // Blank when the lookup row did not survive: the track is still real, the name is just gone.
      artist: artistName(t.artistId),
      album: albumName(t.albumId),
      genre: genreName(t.genreId),
      duration: t.duration,
      bpm: t.bpm100 / 100,
      key: keyName(t.keyId),
      label: labelName(t.labelId),
      year: t.year,
      rating: t.rating,
      bitrate: t.bitrate,
      filePath: t.filePath,
      dateAdded: Number.isNaN(added.getTime()) ? new Date() : added,
    };
  });

  const entriesByPlaylist = new Map<number, RawEntry[]>();
  for (const e of entries.values()) {
    let list = entriesByPlaylist.get(e.playlistId);
    if (!list) entriesByPlaylist.set(e.playlistId, (list = []));
    list.push(e);
  }
  const trackIdsOf = (playlistId: number): number[] =>
    (entriesByPlaylist.get(playlistId) ?? []).sort((a, b) => a.index - b.index).map((e) => e.trackId);

  const sortOrder = new Map<number, number>();
  const playlistMap = new Map<number, Playlist>();
  for (const n of nodes.values()) {
    sortOrder.set(n.id, n.sortOrder);
    playlistMap.set(n.id, {
      id: n.id,
      name: n.name || 'Untitled',
      parentId: n.parentId === 0 ? null : n.parentId,
      isFolder: n.isFolder,
      children: [],
      trackIds: trackIdsOf(n.id),
    });
  }

  // Playlist rows whose own row is lost but whose entries survived: keep the tracks.
  const orphanEntryLists = Array.from(entriesByPlaylist.keys())
    .filter((id) => !playlistMap.has(id))
    .sort((a, b) => a - b);
  const synthesised: Playlist[] = orphanEntryLists.map((id) => ({
    id,
    name: `Playlist ${id} (name not recovered)`,
    parentId: null,
    isFolder: false,
    children: [],
    trackIds: trackIdsOf(id),
  }));

  // A playlist whose folder is missing goes to the top level, as the chain reader does.
  const roots: Playlist[] = [];
  playlistMap.forEach((playlist) => {
    const parent = playlist.parentId !== null ? playlistMap.get(playlist.parentId) : undefined;
    if (parent && parent !== playlist) parent.children.push(playlist);
    else {
      playlist.parentId = null;
      roots.push(playlist);
    }
  });
  const bySort = (a: Playlist, b: Playlist) => (sortOrder.get(a.id) ?? 0) - (sortOrder.get(b.id) ?? 0);
  roots.sort(bySort);
  playlistMap.forEach((p) => p.children.sort(bySort));

  // Folders that name each other as parent form a loop no root reaches. Break each loop.
  const seen = new Set<number>();
  const mark = (start: Playlist) => {
    const stack = [start];
    while (stack.length) {
      const p = stack.pop()!;
      if (seen.has(p.id)) continue;
      seen.add(p.id);
      stack.push(...p.children);
    }
  };
  roots.forEach(mark);
  let cycles = 0;
  playlistMap.forEach((p) => {
    if (seen.has(p.id)) return;
    const parent = p.parentId !== null ? playlistMap.get(p.parentId) : undefined;
    if (parent) parent.children = parent.children.filter((c) => c !== p);
    p.parentId = null;
    roots.push(p);
    cycles++;
    mark(p);
  });
  roots.push(...synthesised);

  // ---- HISTORY: [ksy] types 11 and 12. Playlist ids live in their own namespace, so they
  // are renumbered above every real playlist id to keep ids unique in one tree.
  let historyCount = 0;
  let historyOrphans = 0;
  if (historyLists.map.size > 0) {
    let nextId = 0;
    for (const id of playlistMap.keys()) nextId = Math.max(nextId, id);
    for (const p of synthesised) nextId = Math.max(nextId, p.id);
    const folder: Playlist = { id: ++nextId, name: 'HISTORY', parentId: null, isFolder: true, children: [], trackIds: [] };
    const byList = new Map<number, RawEntry[]>();
    for (const e of historyEntries.values()) {
      let list = byList.get(e.playlistId);
      if (!list) byList.set(e.playlistId, (list = []));
      list.push(e);
    }
    for (const list of historyLists.values().sort((a, b) => a.id - b.id)) {
      const items = (byList.get(list.id) ?? []).sort((a, b) => a.index - b.index);
      folder.children.push({
        id: ++nextId,
        name: list.name || `HISTORY ${list.id}`,
        parentId: folder.id,
        isFolder: false,
        children: [],
        trackIds: items.map((e) => e.trackId),
      });
    }
    for (const id of byList.keys()) if (!historyLists.map.has(id)) historyOrphans++;
    historyCount = folder.children.length;
    roots.push(folder);
  }

  const superseded =
    tracks.superseded + artists.superseded + albums.superseded + genres.superseded + keys.superseded +
    labels.superseded + nodes.superseded + entries.superseded + historyLists.superseded + historyEntries.superseded;

  const rows: SalvageRowStats = {
    tracks: outTracks.length,
    playlists: nodes.map.size,
    playlistEntries: entries.map.size,
    superseded,
    undecodable,
  };

  // ---- notes, in plain language
  const truncationNote = describeTruncation(view, length, pageSize, inferred, headerSane);
  const damagedInPlace = stats.unreadable - (length % pageSize !== 0 ? 1 : 0);

  if (stats.valid === 0) {
    notes.push(
      'No pages of a rekordbox library could be recognised in this file. Either it is not an export.pdb, or it is damaged too badly for salvage to find anything. Your drive was not changed.'
    );
  } else {
    notes.push(
      `${stats.valid.toLocaleString('en-US')} of ${stats.total.toLocaleString('en-US')} pages were readable` +
        (stats.blank > 0 ? `, and ${plural(stats.blank, 'more was', 'more were')} empty (never written)` : '') +
        (stats.unreadable > 0 ? `; ${plural(stats.unreadable, 'could not be read', 'could not be read')}` : '') +
        '.'
    );
    if (stats.reachedOnlyByScan > 0) {
      notes.push(
        `${plural(stats.reachedOnlyByScan, 'of them is', 'of them are')} not linked from the file's index, so the normal reader could not see ${stats.reachedOnlyByScan === 1 ? 'it' : 'them'}.`
      );
    }
  }
  if (inferred) {
    notes.push(
      `The file's header is damaged, so the page size (${pageSize.toLocaleString('en-US')} bytes) was worked out from the pages themselves.`
    );
  }
  if (truncationNote) notes.push(truncationNote);
  if (damagedInPlace > 0 && stats.valid > 0) {
    notes.push(
      `${plural(damagedInPlace, 'page was', 'pages were')} damaged where ${damagedInPlace === 1 ? 'it' : 'they'} sit in the file. Everything on ${damagedInPlace === 1 ? 'it' : 'them'} is lost from this copy, but the other pages were read normally. If an older backup or another copy of this file exists, it may still hold them.`
    );
  }
  if (superseded > 0) {
    notes.push(
      `${plural(superseded, 'row was', 'rows were')} found more than once (older copies left behind in the file). The newest copy of each was kept.`
    );
  }
  if (undecodable > 0) {
    notes.push(`${plural(undecodable, 'entry was', 'entries were')} listed in the file's index but its bytes could not be read, so it was skipped.`);
  }
  if (synthesised.length > 0) {
    notes.push(
      `${plural(synthesised.length, 'playlist has', 'playlists have')} tracks but ${synthesised.length === 1 ? 'its' : 'their'} name was on a page that could not be read, so ${synthesised.length === 1 ? 'it is' : 'they are'} listed as "Playlist <number> (name not recovered)".`
    );
  }
  if (cycles > 0) notes.push(`${plural(cycles, 'folder pointed', 'folders pointed')} at each other; they were placed at the top level.`);
  if (historyCount > 0) {
    notes.push(`${plural(historyCount, 'history playlist was', 'history playlists were')} recovered, under a folder named HISTORY.`);
  }
  if (historyOrphans > 0) {
    notes.push(`${plural(historyOrphans, 'history playlist', 'history playlists')} had track entries but no name or row survived, so ${historyOrphans === 1 ? 'it was' : 'they were'} left out.`);
  }
  if (rowCapHit) notes.push('The file holds an unusually large number of rows, so reading stopped early. Some rows are missing.');
  if (stats.valid > 0 && outTracks.length === 0) {
    notes.push('No tracks were found. The pages that hold them may be among the unreadable ones.');
  }
  if (outTracks.some((t) => !t.artist) && artists.map.size === 0 && outTracks.length > 0) {
    notes.push('The artist, album and other name lists were not found, so those columns are blank. The tracks themselves are intact.');
  }

  return {
    database: { tracks: outTracks, playlists: roots },
    pages: stats,
    rows,
    historyPlaylists: historyCount,
    pageSize,
    pageSizeInferred: inferred,
    notes,
  };
}

/**
 * Truncated (pages were never there) versus damaged in place (pages are there, broken).
 * Truncation can only be shown when the file header survives to say how long the file
 * should be: [ksy] `next_unused_page` "points past the end of the file", and each table's
 * `last_page` must be inside it. [inferred] A file whose length is not a whole number of
 * pages was also cut short.
 */
function describeTruncation(
  view: DataView,
  length: number,
  pageSize: number,
  inferred: boolean,
  headerSane: boolean
): string | null {
  const present = Math.floor(length / pageSize);
  let expected = 0;
  if (headerSane && !inferred) {
    const nextUnused = view.getUint32(0x0c, true);
    if (nextUnused > 0 && nextUnused <= 0xffffff) expected = nextUnused;
    const tables = Math.min(view.getUint32(8, true), MAX_TABLES, Math.floor((Math.min(length, pageSize) - 0x1c) / 16));
    for (let t = 0; t < tables; t++) {
      const last = view.getUint32(0x1c + t * 16 + 12, true);
      if (last <= 0xffffff) expected = Math.max(expected, last + 1);
    }
  }
  const partial = length % pageSize !== 0;
  if (expected > present || partial) {
    const missing = expected > present ? expected - present : 0;
    const head =
      expected > present
        ? `The file ends after ${present.toLocaleString('en-US')} pages, but its own header says it should have ${expected.toLocaleString('en-US')}. `
        : 'The file ends in the middle of a page. ';
    return (
      head +
      (missing > 0 ? `The last ${plural(missing, 'page is', 'pages are')} not in this copy of the file at all` : 'The end of the file is not there') +
      ' (the copy or the write was cut short). Salvage can only read what is present; it cannot bring back what was never written.'
    );
  }
  return null;
}
