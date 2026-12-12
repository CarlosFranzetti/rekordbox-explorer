/**
 * Reads the known-good export the builder copies from: its header, the order of
 * its tables, and the pages of every table that is copied rather than built.
 *
 * Strict on purpose. A template that does not walk cleanly is refused — copying
 * pages out of a damaged file would put the damage into the new one.
 */

import {
  FILE_HEADER_SIZE,
  PAGE_FLAG_NON_DATA,
  PAGE_HEADER_SIZE,
  TABLE_POINTER_SIZE,
  readPresentRowOffsets,
  readPageHeader,
} from '../structure';
import { LEN_PAGE } from './pages';

export interface TemplateTable {
  type: number;
  /** Every page of the chain, index page first, as bytes (copies). */
  pages: Uint8Array[];
  /** True when any data page of the chain holds a present row. */
  hasRows: boolean;
}

export interface Template {
  /** File header 0x10. 1 in the fixture; Deep Symmetry has no name for it. */
  headerUnknown10: number;
  tables: TemplateTable[];
  /** Track row 0x18..0x1b in the template's first present track, or 0. */
  trackU3U4: number;
}

const MAX_CHAIN = 100_000;

export function readTemplate(bytes: Uint8Array): { template?: Template; reason?: string } {
  if (bytes.byteLength < LEN_PAGE * 2 || bytes.byteLength % LEN_PAGE !== 0) {
    return { reason: 'The template is not a whole number of 4096-byte pages.' };
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== 0 || view.getUint32(4, true) !== LEN_PAGE) {
    return { reason: 'The template does not start like an export.pdb with 4096-byte pages.' };
  }
  const numTables = view.getUint32(8, true);
  if (numTables === 0 || FILE_HEADER_SIZE + numTables * TABLE_POINTER_SIZE > LEN_PAGE) {
    return { reason: `The template lists an implausible ${numTables} tables.` };
  }
  const pageCount = bytes.byteLength / LEN_PAGE;
  const tables: TemplateTable[] = [];
  const owner = new Map<number, number>();
  let trackU3U4 = 0;

  for (let t = 0; t < numTables; t++) {
    const at = FILE_HEADER_SIZE + t * TABLE_POINTER_SIZE;
    const type = view.getUint32(at, true);
    const first = view.getUint32(at + 8, true);
    const last = view.getUint32(at + 12, true);
    if (tables.some((x) => x.type === type)) return { reason: `The template lists table ${type} twice.` };
    if (first === 0 || first >= pageCount || last >= pageCount) {
      return { reason: `Table ${type} of the template points outside the file.` };
    }
    const pages: Uint8Array[] = [];
    let hasRows = false;
    let index = first;
    for (let guard = 0; ; guard++) {
      if (guard > MAX_CHAIN || owner.has(index)) {
        return { reason: `Table ${type} of the template loops or shares a page.` };
      }
      owner.set(index, type);
      const header = readPageHeader(view, LEN_PAGE, index);
      if (header.type !== type || view.getUint32(index * LEN_PAGE + 4, true) !== index) {
        return { reason: `Page ${index} of the template is not a page of table ${type}.` };
      }
      const isIndex = guard === 0;
      if (isIndex !== ((header.pageFlags & PAGE_FLAG_NON_DATA) !== 0)) {
        return { reason: `Table ${type} of the template does not open with an index page.` };
      }
      pages.push(bytes.slice(index * LEN_PAGE, (index + 1) * LEN_PAGE));
      if (!isIndex) {
        const rows = readPresentRowOffsets(view, LEN_PAGE, header);
        if (rows.length > 0) hasRows = true;
        if (type === 0 && trackU3U4 === 0) {
          for (const row of rows) {
            if (row + 0x1c <= header.offset + LEN_PAGE && row >= header.offset + PAGE_HEADER_SIZE) {
              trackU3U4 = view.getUint32(row + 0x18, true);
              break;
            }
          }
        }
      }
      if (index === last) break;
      const next = header.nextPage;
      if (next === 0 || next >= pageCount) {
        return { reason: `Table ${type} of the template ends before its last page.` };
      }
      index = next;
    }
    tables.push({ type, pages, hasRows });
  }

  return { template: { headerUnknown10: view.getUint32(0x10, true), tables, trackU3U4 } };
}
