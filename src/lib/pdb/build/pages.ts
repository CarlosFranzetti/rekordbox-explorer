/**
 * Page encoders for the whole-file builder: a fresh data page from rows, and the
 * index page every table opens with.
 *
 * Every constant here was read off `src/test/fixtures/real/export.pdb` (a file
 * rekordbox wrote). Where Deep Symmetry's analysis and that file disagree, the
 * file wins, and the comment says so.
 */

import { PAGE_HEADER_SIZE, ROWS_PER_GROUP, ROW_GROUP_SIZE } from '../structure';

export const LEN_PAGE = 4096;

/** A data page written once and never edited since. Pages with deleted rows read 0x34. */
export const DATA_PAGE_FLAGS = 0x24;
/** Index page flags, on the first page of every table in the fixture. */
export const INDEX_PAGE_FLAGS = 0x64;

/**
 * Rows per page are capped at 255. The fixture never has more than 27 on a page,
 * so it cannot show how rekordbox counts past 255; rekordcrate reads 0x18 as an
 * 8-bit `num_rows_small` and 0x22 as `num_rows_large`, Deep Symmetry as a 13-bit
 * and an 11-bit field. At 255 or fewer the two readings agree on every byte.
 */
export const MAX_ROWS_PER_PAGE = 255;

/** Index page body (fixture, every table): capacity of the entry array. */
const INDEX_CAPACITY = 0x3ec;
const INDEX_EMPTY_ENTRY = 0x1ffffff8;
/** Index body `next_page` when the table has no data page (fixture page 3). */
export const INDEX_NO_PAGE = 0x03ffffff;

export const ROW_ALIGN = 4;

export function align4(n: number): number {
  return Math.ceil(n / ROW_ALIGN) * ROW_ALIGN;
}

export interface PageRow {
  /** Row bytes, already padded to the length the row occupies in the heap. */
  bytes: Uint8Array;
}

/** Bytes of heap plus row index `count` rows of `used` heap bytes need. */
function spaceNeeded(used: number, count: number): number {
  const groups = Math.max(1, Math.ceil(count / ROWS_PER_GROUP));
  return PAGE_HEADER_SIZE + used + groups * ROW_GROUP_SIZE;
}

/**
 * Split padded rows into page-sized runs. Returns `null` when one row cannot fit
 * on an empty page (the caller refuses with a reason).
 */
export function packRows(rows: Uint8Array[]): Uint8Array[][] | null {
  const pages: Uint8Array[][] = [];
  let current: Uint8Array[] = [];
  let used = 0;
  for (const row of rows) {
    if (spaceNeeded(row.length, 1) > LEN_PAGE) return null;
    if (
      current.length > 0 &&
      (current.length >= MAX_ROWS_PER_PAGE || spaceNeeded(used + row.length, current.length + 1) > LEN_PAGE)
    ) {
      pages.push(current);
      current = [];
      used = 0;
    }
    current.push(row);
    used += row.length;
  }
  if (current.length > 0) pages.push(current);
  return pages;
}

/**
 * A data page as rekordbox leaves one it wrote in a single transaction and never
 * touched again (fixture pages 10, 12, 14, 34, 36, 38):
 *
 *   0x18  num_row_offsets = num_rows = n (13 + 11 bits), flags 0x24
 *   0x1c  free_size = len - 0x28 - used - (2n + 4·groups)   — only the slots in use
 *         are counted, not whole 0x24-byte groups (checked on every fixture page)
 *   0x1e  used_size = sum of padded row lengths
 *   0x20  transaction_row_count = n, 0x22 transaction_row_index = 0
 *   group footer: row_present_flags = transaction_row_flags = one bit per row
 */
export function encodeDataPage(
  rows: Uint8Array[],
  type: number,
  index: number,
  nextPage: number,
  sequence: number
): Uint8Array {
  const page = new Uint8Array(LEN_PAGE);
  const view = new DataView(page.buffer);
  const n = rows.length;
  let used = 0;
  for (let i = 0; i < n; i++) {
    const offset = used;
    page.set(rows[i], PAGE_HEADER_SIZE + offset);
    used += rows[i].length;
    const group = Math.floor(i / ROWS_PER_GROUP);
    const within = i % ROWS_PER_GROUP;
    const base = LEN_PAGE - group * ROW_GROUP_SIZE;
    view.setUint16(base - 6 - within * 2, offset, true);
    view.setUint16(base - 4, view.getUint16(base - 4, true) | (1 << within), true);
    view.setUint16(base - 2, view.getUint16(base - 2, true) | (1 << within), true);
  }
  const groups = Math.max(1, Math.ceil(n / ROWS_PER_GROUP));
  view.setUint32(0x04, index, true);
  view.setUint32(0x08, type, true);
  view.setUint32(0x0c, nextPage, true);
  view.setUint32(0x10, sequence, true);
  view.setUint32(0x18, (n & 0x1fff) | ((n & 0x7ff) << 13) | (DATA_PAGE_FLAGS << 24), true);
  view.setUint16(0x1c, LEN_PAGE - PAGE_HEADER_SIZE - used - (2 * n + 4 * groups), true);
  view.setUint16(0x1e, used, true);
  view.setUint16(0x20, n, true);
  view.setUint16(0x22, 0, true);
  return page;
}

/**
 * The index page that opens every table, in the form the fixture has for a table
 * with no deleted rows (pages 3, 9, 11, 13, 33, 35, 37):
 *
 *   header  next_page = first data page, or the empty candidate when there is none
 *           0x18 = 0 rows, flags 0x64; free = used = 0
 *           0x20 = 0x1fff, 0x22 = 0x1fff, 0x24 = 0x03ec, 0x26 = 0 (entry count)
 *   body    0x28 page index, 0x2c first data page or 0x03ffffff,
 *           0x30 0x03ffffff, 0x34 0, 0x38 u16 entries = 0, 0x3a u16 0x1fff,
 *           0x3c 1004 entries of 0x1ffffff8, then 20 zero bytes.
 *
 * The fixture's tables with deleted rows (0, 2, 7, 8, 19) carry one entry,
 * `16 * (type + 1)`, and 0x26 = entry count = 1. A freshly built table has no
 * deleted rows, so it gets none.
 */
export function encodeIndexPage(
  type: number,
  index: number,
  headerNext: number,
  firstDataPage: number | null,
  sequence: number
): Uint8Array {
  const page = new Uint8Array(LEN_PAGE);
  const view = new DataView(page.buffer);
  view.setUint32(0x04, index, true);
  view.setUint32(0x08, type, true);
  view.setUint32(0x0c, headerNext, true);
  view.setUint32(0x10, sequence, true);
  view.setUint32(0x18, INDEX_PAGE_FLAGS << 24, true);
  view.setUint16(0x20, 0x1fff, true);
  view.setUint16(0x22, 0x1fff, true);
  view.setUint16(0x24, INDEX_CAPACITY, true);
  view.setUint16(0x26, 0, true);
  view.setUint32(0x28, index, true);
  view.setUint32(0x2c, firstDataPage ?? INDEX_NO_PAGE, true);
  view.setUint32(0x30, INDEX_NO_PAGE, true);
  view.setUint32(0x34, 0, true);
  view.setUint16(0x38, 0, true);
  view.setUint16(0x3a, 0x1fff, true);
  for (let i = 0; i < INDEX_CAPACITY; i++) view.setUint32(0x3c + i * 4, INDEX_EMPTY_ENTRY, true);
  return page;
}
