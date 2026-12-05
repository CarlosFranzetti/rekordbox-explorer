/**
 * Cue points and beat grids, kept cheaply.
 *
 * rekordbox stores a track's beat grid and cue points in analysis files under
 * `PIONEER/USBANLZ/Pxxx/xxxxxxxx/`, not in `export.pdb`. A restored library with
 * no cues is a library a DJ has to re-prepare, so a snapshot may carry them.
 * Full analysis is far too big to copy twice (waveforms make a track's three
 * files about 350 KB, and every snapshot is stored in two vaults), so:
 *
 *   - `ANLZ0000.DAT` is kept IN FULL. It is small (path, beat grid, basic cues
 *     and a waveform preview) and it is the file players read first.
 *   - `ANLZ0000.EXT` is cut down to ONLY its cue sections (`PCO2`: coloured cues,
 *     comments, hot cues D-H, quantised loops). Its waveforms and phrase data
 *     are what make it big, and a library can be re-analysed to get them back.
 *   - `.2EX` (3-band waveforms) is not kept at all.
 *
 * CONTAINER. Everything goes into ONE stored-only ZIP per snapshot
 * (`analysis.zip`, written with `src/lib/zip.ts`) rather than thousands of
 * small files per vault. A ZIP is the one container every operating system can
 * open with nothing installed, which is the point of a backup, and one file is
 * one hash, one read-back and one thing to delete when a drive is full. Each
 * entry keeps its ORIGINAL path, and a cut-down `.EXT` entry is itself a valid
 * ANLZ file (the original `PMAI` header with its length patched, then the
 * unmodified `PCO2` sections), so `parseAnlz` / `mergeAnlz` in `src/lib/anlz/`
 * read the archive's entries exactly as they read the drive's. A first entry,
 * `RBXPLORER-ANALYSIS.json`, says what the archive is. Nothing here is ever
 * decompressed or interpreted by a future reader beyond ordinary ZIP.
 *
 * This archive is NOT restored onto the drive by this version. It exists so
 * the cues can be read out of it later.
 *
 * Everything here is read-only against the drive, bounded by the bytes that
 * are actually present, and never throws out of the parsing helpers.
 */

import { crc32, createZip, type ZipEntry } from '@/lib/zip';
import { DRIVE_GONE_MESSAGE, classifyDriveError, describeDriveError, getDirectory } from './fs';

export const ANALYSIS_DIR = ['PIONEER', 'USBANLZ'];
export const ANALYSIS_ARCHIVE_NAME = 'analysis.zip';
export const ANALYSIS_INDEX_ENTRY = 'RBXPLORER-ANALYSIS.json';
export const ANALYSIS_FORMAT_VERSION = 1;

/**
 * The most analysis payload one snapshot will hold. The archive is built, hashed
 * and read back in memory, so this bounds the tab at a few times this number.
 * A bigger library is skipped with a note; it never fails the library backup.
 */
export const ANALYSIS_MAX_BYTES = 128 * 1024 * 1024;

/**
 * What one cut-down `.EXT` is assumed to weigh, for the estimate shown before a
 * backup starts. Real cue sections are a few hundred bytes to a few KB; this is
 * deliberately on the high side so the estimate errs towards "bigger than it
 * turned out".
 */
export const ANALYSIS_EXT_ESTIMATE_BYTES = 2048;

const MAX_DEPTH = 6;
const MAX_FILES = 200_000;
const PROGRESS_EVERY = 25;

/* ----------------------------------------------------------- ANLZ sections */

export interface AnlzSectionSlice {
  tag: string;
  /** Offset of the section's first byte, and one past its last. */
  start: number;
  end: number;
}

const u32be = (b: Uint8Array, at: number) =>
  ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;

const isTagChar = (c: number) => c >= 0x20 && c < 0x7f;

/**
 * Where each section of an ANLZ file starts and ends.
 *
 * `PMAI`, u32be header length, u32be file length, then sections that each begin
 * `tag(4) header_len(4) total_len(4)`. Every length is checked against the bytes
 * actually present: a section that claims to run past the end, a zero length
 * (which would loop forever) and a non-text tag all END the walk, and what came
 * before is kept. `ok` is false only when this is not an ANLZ file at all.
 */
export function walkAnlzSections(bytes: Uint8Array): {
  ok: boolean;
  headerEnd: number;
  sections: AnlzSectionSlice[];
  truncated: boolean;
} {
  const none = { ok: false, headerEnd: 0, sections: [] as AnlzSectionSlice[], truncated: false };
  if (bytes.length < 12) return none;
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4d || bytes[2] !== 0x41 || bytes[3] !== 0x49) return none;
  const headerEnd = u32be(bytes, 4);
  if (headerEnd < 12 || headerEnd > bytes.length) return none;

  const sections: AnlzSectionSlice[] = [];
  let truncated = false;
  let pos = headerEnd;
  while (pos < bytes.length) {
    if (pos + 12 > bytes.length) {
      truncated = true;
      break;
    }
    const lenHeader = u32be(bytes, pos + 4);
    const lenTag = u32be(bytes, pos + 8);
    const textual =
      isTagChar(bytes[pos]) &&
      isTagChar(bytes[pos + 1]) &&
      isTagChar(bytes[pos + 2]) &&
      isTagChar(bytes[pos + 3]);
    if (!textual || lenTag < 12 || lenHeader < 12 || lenHeader > lenTag || pos + lenTag > bytes.length) {
      truncated = true;
      break;
    }
    sections.push({
      tag: String.fromCharCode(bytes[pos], bytes[pos + 1], bytes[pos + 2], bytes[pos + 3]),
      start: pos,
      end: pos + lenTag,
    });
    pos += lenTag;
  }
  return { ok: true, headerEnd, sections, truncated };
}

/**
 * Cut an `.EXT` file down to its cue sections (`PCO2`).
 *
 * The result is still a valid ANLZ file: the original header, its file-length
 * field patched to the new size, then each `PCO2` section byte for byte.
 * Returns null when the input is not an ANLZ file.
 */
export function extractCueSections(
  bytes: Uint8Array
): { data: Uint8Array; cueSections: number } | null {
  const walk = walkAnlzSections(bytes);
  if (!walk.ok) return null;
  const cues = walk.sections.filter((s) => s.tag === 'PCO2');
  const total = walk.headerEnd + cues.reduce((sum, s) => sum + (s.end - s.start), 0);
  const out = new Uint8Array(total);
  out.set(bytes.subarray(0, walk.headerEnd), 0);
  let at = walk.headerEnd;
  for (const s of cues) {
    out.set(bytes.subarray(s.start, s.end), at);
    at += s.end - s.start;
  }
  new DataView(out.buffer).setUint32(8, total, false); // len_file, big-endian
  return { data: out, cueSections: cues.length };
}

/* -------------------------------------------------------------- the drive */

interface FoundFile {
  /** Path from the drive root, e.g. PIONEER/USBANLZ/P01F/0001A2B3/ANLZ0000.DAT */
  path: string;
  kind: 'dat' | 'ext';
  handle: FileSystemFileHandle;
}

interface Scan {
  present: boolean;
  files: FoundFile[];
  /** More files than we will look at; the rest were not listed. */
  limited: boolean;
}

export interface AnalysisProgress {
  phase: 'scanning' | 'reading';
  done: number;
  total: number;
}

interface PassOptions {
  signal?: AbortSignal;
  onProgress?: (progress: AnalysisProgress) => void;
}

class AnalysisStop extends Error {
  constructor(
    readonly code: 'cancelled' | 'too-large',
    message: string
  ) {
    super(message);
  }
}

function throwIfCancelled(signal?: AbortSignal): void {
  if (signal?.aborted) throw new AnalysisStop('cancelled', 'Cancelled.');
}

/** Find every ANLZ0000.DAT and ANLZ0000.EXT under PIONEER/USBANLZ. */
async function scanAnalysisFiles(root: FileSystemDirectoryHandle, options: PassOptions): Promise<Scan> {
  const top = await getDirectory(root, ANALYSIS_DIR);
  if (!top) return { present: false, files: [], limited: false };

  const files: FoundFile[] = [];
  let limited = false;
  let dirs = 0;

  const visit = async (dir: FileSystemDirectoryHandle, path: string[], depth: number): Promise<void> => {
    throwIfCancelled(options.signal);
    const children: [string, FileSystemHandle][] = [];
    for await (const entry of dir.entries()) children.push(entry as [string, FileSystemHandle]);
    children.sort((a, b) => a[0].localeCompare(b[0]));
    dirs++;
    if (dirs % PROGRESS_EVERY === 0) {
      options.onProgress?.({ phase: 'scanning', done: files.length, total: 0 });
    }

    for (const [name, handle] of children) {
      if (limited) return;
      if (handle.kind === 'directory') {
        if (depth < MAX_DEPTH) await visit(handle as FileSystemDirectoryHandle, [...path, name], depth + 1);
        continue;
      }
      const upper = name.toUpperCase();
      const kind = upper === 'ANLZ0000.DAT' ? 'dat' : upper === 'ANLZ0000.EXT' ? 'ext' : null;
      if (!kind) continue;
      if (files.length >= MAX_FILES) {
        limited = true;
        return;
      }
      files.push({ path: [...path, name].join('/'), kind, handle: handle as FileSystemFileHandle });
    }
  };

  await visit(top, [...ANALYSIS_DIR], 0);
  return { present: true, files, limited };
}

export type AnalysisEstimate =
  | { status: 'absent' }
  | { status: 'error'; message: string }
  | {
      status: 'ok';
      datCount: number;
      extCount: number;
      /** Bytes of one copy (the archive is written to both vaults). */
      estimatedBytes: number;
      tooLarge: boolean;
    };

/**
 * How big would the cue-point archive be? Lists the folders and measures each
 * `.DAT` (exact); each `.EXT` is assumed to be `ANALYSIS_EXT_ESTIMATE_BYTES`
 * because its cue sections are only known once it is read. Read-only, and it
 * never throws.
 */
export async function estimateAnalysis(
  root: FileSystemDirectoryHandle,
  options: PassOptions = {}
): Promise<AnalysisEstimate> {
  try {
    const scan = await scanAnalysisFiles(root, options);
    if (!scan.present) return { status: 'absent' };
    let datBytes = 0;
    let datCount = 0;
    let extCount = 0;
    let measured = 0;
    for (const file of scan.files) {
      throwIfCancelled(options.signal);
      if (file.kind === 'ext') {
        extCount++;
        continue;
      }
      datCount++;
      datBytes += (await file.handle.getFile()).size;
      measured++;
      if (measured % PROGRESS_EVERY === 0) {
        options.onProgress?.({ phase: 'scanning', done: measured, total: scan.files.length });
      }
    }
    const estimatedBytes = datBytes + extCount * ANALYSIS_EXT_ESTIMATE_BYTES;
    return { status: 'ok', datCount, extCount, estimatedBytes, tooLarge: estimatedBytes > ANALYSIS_MAX_BYTES };
  } catch (error) {
    if (error instanceof AnalysisStop) return { status: 'error', message: 'Counting was cancelled.' };
    return { status: 'error', message: describeDriveError(error) };
  }
}

export interface AnalysisStats {
  /** ANLZ0000.DAT files kept whole - one per analysed track. */
  datFiles: number;
  /** ANLZ0000.EXT files reduced to their cue sections. */
  extFiles: number;
  /** PCO2 sections found across all of them. */
  cueSections: number;
  /** .EXT files that were not valid ANLZ and so were left out. */
  extSkipped: number;
  /** Bytes of every entry before the ZIP wrapper. */
  payloadBytes: number;
}

export type AnalysisCollection =
  | { status: 'captured'; zip: Uint8Array; stats: AnalysisStats }
  | {
      status: 'skipped';
      code: 'absent' | 'empty' | 'too-large' | 'cancelled' | 'failed';
      reason: string;
    };

/**
 * Read the drive's analysis files and pack the cue-point archive in memory.
 *
 * All or nothing: a file that cannot be read stops the pass, and the result says
 * why. A half-complete archive that looked complete would be worse than none.
 * Never throws.
 */
export async function collectAnalysis(
  root: FileSystemDirectoryHandle,
  options: PassOptions = {}
): Promise<AnalysisCollection> {
  let current = '';
  try {
    const scan = await scanAnalysisFiles(root, options);
    if (!scan.present) {
      return {
        status: 'skipped',
        code: 'absent',
        reason: 'There is no PIONEER/USBANLZ folder on this drive, so there were no cue points or beat grids to keep.',
      };
    }
    if (scan.files.length === 0) {
      return {
        status: 'skipped',
        code: 'empty',
        reason: 'PIONEER/USBANLZ holds no ANLZ0000.DAT or ANLZ0000.EXT files, so there were no cue points or beat grids to keep.',
      };
    }

    const entries: ZipEntry[] = [];
    const stats: AnalysisStats = { datFiles: 0, extFiles: 0, cueSections: 0, extSkipped: 0, payloadBytes: 0 };
    const total = scan.files.length;
    const modified = new Date(0);

    for (let i = 0; i < scan.files.length; i++) {
      throwIfCancelled(options.signal);
      const found = scan.files[i];
      current = found.path;
      const file = await found.handle.getFile();
      const bytes = new Uint8Array(await file.arrayBuffer());

      if (found.kind === 'dat') {
        entries.push({ path: found.path, data: bytes, modified });
        stats.datFiles++;
        stats.payloadBytes += bytes.length;
      } else {
        const cut = extractCueSections(bytes);
        if (!cut) {
          stats.extSkipped++;
        } else {
          entries.push({ path: found.path, data: cut.data, modified });
          stats.extFiles++;
          stats.cueSections += cut.cueSections;
          stats.payloadBytes += cut.data.length;
        }
      }
      if (stats.payloadBytes > ANALYSIS_MAX_BYTES) {
        throw new AnalysisStop(
          'too-large',
          `The cue points and beat grids on this drive come to more than ${Math.round(
            ANALYSIS_MAX_BYTES / (1024 * 1024)
          )} MB, which is more than one backup keeps.`
        );
      }
      if ((i + 1) % PROGRESS_EVERY === 0 || i + 1 === total) {
        options.onProgress?.({ phase: 'reading', done: i + 1, total });
      }
    }
    current = '';

    if (stats.datFiles === 0 && stats.extFiles === 0) {
      return {
        status: 'skipped',
        code: 'empty',
        reason: 'None of the analysis files on this drive could be read as analysis data.',
      };
    }

    entries.unshift({
      path: ANALYSIS_INDEX_ENTRY,
      modified,
      data: new TextEncoder().encode(
        JSON.stringify(
          {
            format: 'rbxplorer-analysis',
            version: ANALYSIS_FORMAT_VERSION,
            note:
              'ANLZ0000.DAT files are complete. ANLZ0000.EXT files hold ONLY their cue sections (PCO2), ' +
              'rebuilt as valid ANLZ files at the original path. Waveforms and phrase data are not kept. ' +
              'Not restored onto the drive by Rekordbox Explorer; it exists so cue points can be read out later.',
            ...stats,
          },
          null,
          2
        )
      ),
    });

    return { status: 'captured', zip: createZip(entries), stats };
  } catch (error) {
    if (error instanceof AnalysisStop) {
      return { status: 'skipped', code: error.code, reason: error.message };
    }
    const kind = classifyDriveError(error);
    const detail = kind === 'unplugged' ? DRIVE_GONE_MESSAGE : describeDriveError(error);
    return {
      status: 'skipped',
      code: 'failed',
      reason: `Reading ${current ? `"${current}"` : 'the analysis files'} failed, so no cue points were kept. ${detail}`.trim(),
    };
  }
}

/* ------------------------------------------------------------- ZIP reading */

/**
 * Read the entries of a stored-only ZIP, from its central directory.
 *
 * What `createZip` writes, nothing more: stored entries, no ZIP64. Every offset
 * is checked against the bytes present, an entry whose CRC does not match is
 * left out and reported, and nothing here throws. This is how the archive is
 * read back - by the tests now, and by whatever reads cues out of it later.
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
