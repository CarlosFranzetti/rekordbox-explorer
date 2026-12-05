import { mergeAnlz, parseAnlz, type AnlzFile } from '@/lib/anlz';
import type { TrackCue, TrackTempo } from '@/types/rekordbox';

/**
 * The pieces of "find the analysis files on a rekordbox stick and read them"
 * that `rebuild.ts` (no database at all) and `attach-analysis.ts` (a database
 * without cues) both need. One copy, so the two cannot disagree about which
 * files count or how a path is compared. Read-only.
 */

export const MAX_DEPTH = 16;
export const MAX_ANLZ_DIRS = 200_000;
/** Real .DAT is a few KB and .EXT about 170 KB. Anything far past that is not one. */
export const MAX_ANLZ_BYTES = 4 * 1024 * 1024;
export const CONCURRENCY = 4;

/** .2EX is matched only so it is recognised; it is never read (its cues are in .DAT and .EXT). */
export const ANLZ_NAME = /^ANLZ\d{4}\.(DAT|EXT|2EX)$/i;

export interface DirLike {
  name: string;
  entries(): AsyncIterable<[string, FileSystemHandle]>;
  getDirectoryHandle(name: string): Promise<FileSystemDirectoryHandle>;
}

export interface AnlzEntry {
  /** Folder path from the drive root, for messages. */
  dir: string;
  dat?: FileSystemFileHandle;
  ext?: FileSystemFileHandle;
}

/** The key two paths are compared by: NFC, case-folded, forward slashes, leading slash. */
export function normalisePath(p: string): string {
  const slashed = p.normalize('NFC').toLowerCase().replace(/\\/g, '/').replace(/\/{2,}/g, '/');
  return slashed.startsWith('/') ? slashed : `/${slashed}`;
}

export function abortError(): DOMException {
  return new DOMException('Stopped.', 'AbortError');
}

export function checkAbort(signal?: AbortSignal): void {
  if (signal?.aborted) throw abortError();
}

export function isHidden(name: string): boolean {
  return name.startsWith('.');
}

export async function* entriesOf(dir: FileSystemDirectoryHandle): AsyncGenerator<[string, FileSystemHandle]> {
  for await (const entry of (dir as unknown as DirLike).entries()) yield entry;
}

export async function findChild(dir: FileSystemDirectoryHandle, wanted: string): Promise<FileSystemDirectoryHandle | null> {
  for await (const [name, handle] of entriesOf(dir)) {
    if (handle.kind === 'directory' && name.toLowerCase() === wanted.toLowerCase()) {
      return handle as FileSystemDirectoryHandle;
    }
  }
  return null;
}

/** PIONEER/USBANLZ if the drive has it (any letter case), with its path from the root. */
export async function findUsbAnlz(
  root: FileSystemDirectoryHandle
): Promise<{ dir: FileSystemDirectoryHandle; path: string } | null> {
  const pioneer = await findChild(root, 'PIONEER');
  const usbanlz = pioneer ? await findChild(pioneer, 'USBANLZ') : null;
  return pioneer && usbanlz ? { dir: usbanlz, path: `/${pioneer.name}/${usbanlz.name}` } : null;
}

/** Run `work` over `items`, a few at a time. Never rejects; stops starting new items on abort. */
export async function pool<T>(items: T[], limit: number, signal: AbortSignal | undefined, work: (item: T, i: number) => Promise<void>) {
  let next = 0;
  const worker = async () => {
    while (next < items.length && !signal?.aborted) {
      const i = next++;
      try {
        await work(items[i], i);
      } catch {
        // work() records its own failures; this keeps one bad file from ending the others.
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

/**
 * Walk a USBANLZ folder and group its .DAT/.EXT files by the folder they sit in
 * (one folder is one track's analysis). Throws AbortError on abort.
 */
export async function walkAnlzTree(
  usbanlz: FileSystemDirectoryHandle,
  path: string,
  signal?: AbortSignal
): Promise<{ entries: AnlzEntry[]; hitLimit: boolean }> {
  const found = new Map<string, AnlzEntry>();
  let hitLimit = false;
  const walk = async (dir: FileSystemDirectoryHandle, here: string, depth: number) => {
    checkAbort(signal);
    if (depth > MAX_DEPTH) {
      hitLimit = true;
      return;
    }
    for await (const [name, handle] of entriesOf(dir)) {
      if (isHidden(name)) continue;
      checkAbort(signal);
      if (handle.kind === 'directory') {
        await walk(handle as FileSystemDirectoryHandle, `${here}/${name}`, depth + 1);
        continue;
      }
      const m = ANLZ_NAME.exec(name);
      if (!m) continue;
      if (!found.has(here) && found.size >= MAX_ANLZ_DIRS) {
        hitLimit = true;
        continue;
      }
      const entry = found.get(here) ?? { dir: here };
      const kind = m[1].toUpperCase();
      // .2EX is skipped on purpose: its cues are all in .DAT and .EXT.
      if (kind === 'DAT') entry.dat = handle as FileSystemFileHandle;
      else if (kind === 'EXT') entry.ext = handle as FileSystemFileHandle;
      found.set(here, entry);
    }
  };
  await walk(usbanlz, path, 1);
  return { entries: [...found.values()].filter((e) => e.dat || e.ext), hitLimit };
}

async function readBytes(h: FileSystemFileHandle): Promise<Uint8Array | null> {
  const file = await h.getFile();
  if (file.size > MAX_ANLZ_BYTES) return null;
  return new Uint8Array(await file.arrayBuffer());
}

export interface ReadAnlz {
  merged: AnlzFile;
  datBytes: number;
  bytesRead: number;
  /** Files skipped for size. */
  warnings: string[];
}

/** Read and merge one folder's .DAT and .EXT. Throws if a file cannot be read or parsed. */
export async function readAnlzEntry(entry: AnlzEntry): Promise<ReadAnlz> {
  let dat: AnlzFile | undefined;
  let ext: AnlzFile | undefined;
  let datBytes = 0;
  let bytesRead = 0;
  const warnings: string[] = [];
  if (entry.dat) {
    const bytes = await readBytes(entry.dat);
    if (bytes) {
      bytesRead += bytes.length;
      datBytes = bytes.length;
      dat = parseAnlz(bytes);
    } else warnings.push(`${entry.dir}: the .DAT file is too large to be an analysis file; skipped.`);
  }
  if (entry.ext) {
    const bytes = await readBytes(entry.ext);
    if (bytes) {
      bytesRead += bytes.length;
      ext = parseAnlz(bytes);
    } else warnings.push(`${entry.dir}: the .EXT file is too large to be an analysis file; skipped.`);
  }
  return { merged: mergeAnlz(dat, ext), datBytes, bytesRead, warnings };
}

/** Fold the per-beat grid down to the points where the tempo is (re)stated. */
export function gridToTempos(grid: AnlzFile['beatGrid']): TrackTempo[] {
  const out: TrackTempo[] = [];
  let lastBpm = NaN;
  for (const b of grid) {
    if (out.length === 0 || Math.abs(b.tempo - lastBpm) > 0.005) {
      out.push({ timeMs: b.timeMs, bpm: b.tempo, beatInBar: b.beatNumber });
      lastBpm = b.tempo;
    }
  }
  return out;
}

export function cuesToTrackCues(cues: AnlzFile['cues']): TrackCue[] {
  return cues.map((c) => {
    const out: TrackCue = { kind: c.kind, timeMs: c.timeMs };
    if (c.hotCueNumber !== undefined) out.hotCueNumber = c.hotCueNumber;
    if (c.loopEndMs !== undefined) out.loopEndMs = c.loopEndMs;
    if (c.rgb) out.rgb = c.rgb;
    if (c.comment) out.comment = c.comment;
    return out;
  });
}
