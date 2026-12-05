/**
 * Pieces of an old library that a disk check left behind.
 *
 * When Windows chkdsk or fsck "repairs" a stick it moves the clusters it could not place
 * into nameless files: `FOUND.000/FILE0000.CHK`, `FSCK0000.REC`, `LOST.DIR/`, `lost+found/`.
 * File-carving tools (PhotoRec, TestDisk) write a folder of fragments, `recup_dir.1/f123.dat`.
 * Pieces of the old `export.pdb` can be among them. This reads them, read-only, and feeds
 * what it finds to the same page-scan salvage the damaged `export.pdb` itself goes through
 * (`pdb-salvage.ts`), where the library has nothing better.
 *
 * What a piece lacks: the file header, a start on a page boundary, a table directory. What
 * it keeps: pages whose own layout is checkable (see `strongPageAt`). Rows are read by page
 * type and checked strictly. They can include rows the DJ had deleted: a piece is whatever
 * was in those clusters, so everything that came only from a piece is labelled as such.
 *
 * LIMITS (all stated here, none hidden):
 *  - at most MAX_FILES files are looked at, in path order;
 *  - at most MAX_FILE_SCAN bytes of one file are scanned (the first 256 MiB);
 *  - at most MAX_TOTAL_READ bytes are read from the drive in all (1 GiB);
 *  - reading is in windows of WINDOW bytes: no file is ever held whole in memory;
 *  - at most MAX_PAGES pages (4096 bytes each, about 80 MB) are kept;
 *  - a file above PROBE_ABOVE bytes is first sampled in three windows of PROBE bytes
 *    (start, middle, end) and rejected when none holds a page, so a folder of music costs
 *    about 400 KB per file, not the file;
 *  - a file under MIN_STRONG_PAGES pages long is not looked at.
 * When a limit stops the work, the notes say so.
 */

import {
  FRAGMENT_PAGE_SIZE,
  salvageFragmentPages,
  scanFragmentWindow,
  type FragmentWindow,
} from './pdb-salvage';
import type { Playlist, RekordboxDatabase, Track } from '@/types/rekordbox';

/**
 * A leftover is kept only if it holds at least this many strong pages (full, self-consistent
 * rekordbox data pages; see `strongPageAt` in pdb-salvage.ts) on one alignment.
 *
 * One page is not enough: a strong page passes about 60 independent bits of structure, so by
 * chance alone it is vanishingly rare, but a single page that is not part of a library
 * (a stray copy, a page of exportExt) is not worth presenting as a find, and the probe of a
 * large file is a sample, not a proof. Two pages on the same alignment cannot be chance.
 * Two pages is also the least that real fragments reach: chkdsk and carving work in
 * clusters of 4096 bytes or more, and a lone page of rows is a few tracks at best.
 */
export const MIN_STRONG_PAGES = 2;

export const MAX_FILES = 400;
export const MAX_FILE_SCAN = 256 * 1024 * 1024;
export const MAX_TOTAL_READ = 1024 * 1024 * 1024;
export const MAX_PAGES = 20_000;
export const WINDOW = 4 * 1024 * 1024;
export const PROBE = 128 * 1024;
export const PROBE_ABOVE = 1024 * 1024;
const MAX_ENTRIES_PER_FOLDER = 3000;

/** Names that cannot be a library piece; skipped without being opened. */
const NOT_A_PDB = /\.(mp3|wav|aiff?|flac|m4a|aac|ogg|wma|mp4|mov|jpe?g|png|gif|bmp|pdf|zip|exe|dll|txt)$/i;

export interface LeftoverPiece {
  /** Slash path on the drive, or the picked name. */
  path: string;
  /** The folder it sat in ('' at the root), for the sentence that says where. */
  folder: string;
  bytes: number;
  /** Strong pages kept from it. */
  strong: number;
  /** Strong pages' copies, 4096 bytes each. */
  pages: Uint8Array[];
  /** True when only the first MAX_FILE_SCAN bytes were scanned. */
  scanLimited: boolean;
}

export interface LeftoverSearch {
  pieces: LeftoverPiece[];
  /** Files opened (including those rejected). */
  examined: number;
  /** Plain-language notes: limits that stopped the search. Empty when none did. */
  notes: string[];
}

interface Range {
  arrayBuffer(): Promise<ArrayBuffer>;
}

async function readRange(file: File, from: number, to: number): Promise<Uint8Array> {
  const end = Math.min(to, file.size);
  if (end <= from) return new Uint8Array(0);
  const part: Range =
    typeof file.slice === 'function' ? (file.slice(from, end) as unknown as Range) : { arrayBuffer: async () => (await file.arrayBuffer()).slice(from, end) };
  return new Uint8Array(await part.arrayBuffer());
}

interface Budget {
  read: number;
  signal?: AbortSignal;
  hitTotal: boolean;
}

/**
 * Decide whether one file is a piece of a library, reading as little as possible.
 * Never throws: an unreadable file is simply not a piece.
 */
export async function readLeftover(
  file: File,
  path: string,
  folder: string,
  budget: Budget = { read: 0, hitTotal: false }
): Promise<LeftoverPiece | null> {
  try {
    const size = file.size;
    if (!Number.isFinite(size) || size < MIN_STRONG_PAGES * FRAGMENT_PAGE_SIZE) return null;

    // 1. A sample. Music is turned away here.
    if (size > PROBE_ABOVE) {
      const spots = [0, Math.max(0, Math.floor(size / 2) - PROBE / 2), Math.max(0, size - PROBE)];
      let found = false;
      for (const at of spots) {
        if (budget.read + PROBE > MAX_TOTAL_READ) {
          budget.hitTotal = true;
          return null;
        }
        const bytes = await readRange(file, at, at + PROBE);
        budget.read += bytes.length;
        const w = scanFragmentWindow(bytes, 0, bytes.length);
        if (w.pages.length > 0) {
          found = true;
          break;
        }
      }
      if (!found) return null;
    }

    // 2. A full pass, a window at a time, up to the per-file cap.
    const limit = Math.min(size, MAX_FILE_SCAN);
    const pages: Uint8Array[] = [];
    let exportEvidence = 0;
    let extEvidence = 0;
    for (let at = 0; at < limit; at += WINDOW) {
      if (budget.signal?.aborted) return null;
      const want = Math.min(WINDOW + FRAGMENT_PAGE_SIZE, size - at);
      if (budget.read + want > MAX_TOTAL_READ) {
        budget.hitTotal = true;
        break;
      }
      const bytes = await readRange(file, at, at + want);
      budget.read += bytes.length;
      const w: FragmentWindow = scanFragmentWindow(bytes, 0, Math.min(WINDOW, limit - at) - 1);
      exportEvidence += w.exportEvidence;
      extEvidence += w.extEvidence;
      pages.push(...w.pages);
    }

    // Two files, and the ones that are only exportExt.pdb's tag tables, are not export rows.
    if (pages.length < MIN_STRONG_PAGES) return null;
    if (exportEvidence === 0 || extEvidence > exportEvidence) return null;
    return { path, folder, bytes: size, strong: pages.length, pages, scanLimited: size > MAX_FILE_SCAN };
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ the walk */

const CONTAINER_DIR = /^(found\.\d{3}|lost\.dir|lost\+found|recup_dir\.\d+|fsck\d{4}\.rec)$/i;
const ROOT_FILE = /^(.*\.chk|fsck\d{4}\.rec)$/i;

type Entry = FileSystemFileHandle | FileSystemDirectoryHandle;

async function list(dir: FileSystemDirectoryHandle): Promise<[string, Entry][]> {
  const out: [string, Entry][] = [];
  try {
    for await (const pair of (dir as unknown as { entries(): AsyncIterable<[string, Entry]> }).entries()) {
      out.push(pair);
      if (out.length >= MAX_ENTRIES_PER_FOLDER) break;
    }
  } catch {
    // An unreadable folder is an empty one.
  }
  return out.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

/**
 * Find the pieces of a library in the places a disk check or a carving tool leaves them.
 * Read-only; never throws; bounded (see the limits at the top of this file).
 */
export async function findLeftovers(
  root: FileSystemDirectoryHandle,
  options: { signal?: AbortSignal } = {}
): Promise<LeftoverSearch> {
  const result: LeftoverSearch = { pieces: [], examined: 0, notes: [] };
  const budget: Budget = { read: 0, signal: options.signal, hitTotal: false };
  let kept = 0;
  let stoppedByCount = false;
  const seenPages = new Set<string>();

  const candidates: { name: string; folder: string; handle: FileSystemFileHandle }[] = [];
  const collect = async (dir: FileSystemDirectoryHandle, folder: string, depth: number): Promise<void> => {
    for (const [name, handle] of await list(dir)) {
      if (handle.kind === 'file') {
        if (folder === '' ? ROOT_FILE.test(name) : !NOT_A_PDB.test(name)) {
          candidates.push({ name, folder, handle: handle as FileSystemFileHandle });
        }
      } else if (depth < 2 && (folder !== '' || CONTAINER_DIR.test(name))) {
        await collect(handle as FileSystemDirectoryHandle, folder === '' ? name : `${folder}/${name}`, depth + 1);
      }
    }
  };
  try {
    await collect(root, '', 0);
  } catch {
    // Whatever was listed so far is searched.
  }

  for (const c of candidates) {
    if (options.signal?.aborted) break;
    if (result.examined >= MAX_FILES) {
      stoppedByCount = true;
      break;
    }
    if (budget.hitTotal) break;
    if (kept >= MAX_PAGES) break;
    let file: File;
    try {
      file = await c.handle.getFile();
    } catch {
      continue;
    }
    result.examined++;
    const piece = await readLeftover(file, c.folder ? `${c.folder}/${c.name}` : c.name, c.folder, budget);
    if (!piece) continue;
    // The same page twice (overlapping pieces) is kept once.
    const fresh = piece.pages.filter((p) => {
      const key = pageKey(p);
      if (seenPages.has(key)) return false;
      seenPages.add(key);
      return true;
    });
    const room = MAX_PAGES - kept;
    piece.pages = fresh.slice(0, room);
    kept += piece.pages.length;
    if (fresh.length > room) stoppedByCount = true;
    result.pieces.push(piece);
  }

  if (budget.hitTotal) {
    result.notes.push('Reading stopped after about 1 GB of leftover files; the rest were not looked at.');
  }
  if (stoppedByCount) {
    result.notes.push(`Only the first ${MAX_FILES} leftover files (or ${MAX_PAGES.toLocaleString('en-US')} pages) were read; there are more.`);
  }
  if (result.pieces.some((p) => p.scanLimited)) {
    result.notes.push('A very large leftover file was read only as far as its first 256 MB.');
  }
  return result;
}

function pageKey(p: Uint8Array): string {
  const v = new DataView(p.buffer, p.byteOffset, p.byteLength);
  return `${v.getUint32(4, true)}:${v.getUint32(8, true)}:${v.getUint32(0x10, true)}:${v.getUint32(0x18, true)}:${v.getUint32(0x1c, true)}:${v.getUint32(0x28, true)}:${v.getUint32(0x30, true)}`;
}

/* ----------------------------------------------------------------- the merge */

export interface LeftoverMerge {
  db: RekordboxDatabase;
  addedTracks: number;
  /** Playlists, not folders. */
  addedPlaylists: number;
  /** Playlist entries dropped because their track was not recovered. */
  droppedEntries: number;
  /** Playlists left out because none of their tracks were recovered. */
  skippedPlaylists: number;
  /** Rows the library or an earlier piece already had. */
  alreadyKnown: number;
  /** Plain language, one line each: what came from the pieces and what did not. */
  notes: string[];
}

const normPath = (p: string) => p.normalize('NFC').toLowerCase();
const plural = (n: number, one: string, many: string) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

function cloneTree(list: Playlist[], parentId: number | null): Playlist[] {
  return list.map((p) => {
    const copy: Playlist = { ...p, parentId, trackIds: [...p.trackIds], children: [] };
    copy.children = cloneTree(p.children, p.id);
    return copy;
  });
}

function maxPlaylistId(list: Playlist[]): number {
  let m = 0;
  for (const p of list) m = Math.max(m, p.id, maxPlaylistId(p.children));
  return m;
}

/**
 * Add what the pieces hold and the library lacks. Never changes or removes anything the
 * library has: a track whose id or file path is already there, and a playlist or folder of
 * the same name in the same place, are left exactly as they were. A playlist entry that
 * points at a track nobody recovered is dropped, and counted.
 */
export function mergeLeftovers(base: RekordboxDatabase | undefined, pieces: LeftoverPiece[]): LeftoverMerge {
  const pages: Uint8Array[] = [];
  const seen = new Set<string>();
  for (const piece of pieces) {
    for (const p of piece.pages) {
      const key = pageKey(p);
      if (!seen.has(key)) {
        seen.add(key);
        pages.push(p);
      }
    }
  }
  const found = salvageFragmentPages(pages).database;

  const tracks: Track[] = base ? [...base.tracks] : [];
  const ids = new Set(tracks.map((t) => t.id));
  const paths = new Set(tracks.filter((t) => t.filePath).map((t) => normPath(t.filePath)));
  let addedTracks = 0;
  let alreadyKnown = 0;
  for (const t of [...found.tracks].sort((a, b) => a.id - b.id)) {
    if (ids.has(t.id) || (t.filePath && paths.has(normPath(t.filePath)))) {
      alreadyKnown++;
      continue;
    }
    ids.add(t.id);
    if (t.filePath) paths.add(normPath(t.filePath));
    tracks.push(t);
    addedTracks++;
  }

  const playlists = cloneTree(base?.playlists ?? [], null);
  const usedIds = new Set<number>();
  const collectIds = (l: Playlist[]) => l.forEach((p) => (usedIds.add(p.id), collectIds(p.children)));
  collectIds(playlists);
  let nextId = maxPlaylistId(playlists);
  let addedPlaylists = 0;
  let droppedEntries = 0;
  let skippedPlaylists = 0;

  /** Place one fragment node under `into`; returns true if it (or something under it) was added. */
  const place = (node: Playlist, into: Playlist[], parentId: number | null): boolean => {
    const same = into.find((p) => p.name === node.name && p.isFolder === node.isFolder);
    if (node.isFolder) {
      const target = same ?? { id: usedIds.has(node.id) ? ++nextId : node.id, name: node.name, parentId, isFolder: true, children: [], trackIds: [] };
      let any = false;
      for (const child of node.children) any = place(child, target.children, target.id) || any;
      if (!same && any) {
        usedIds.add(target.id);
        nextId = Math.max(nextId, target.id);
        into.push(target);
      }
      return any;
    }
    if (same) {
      alreadyKnown++;
      return false;
    }
    const resolved = node.trackIds.filter((id) => ids.has(id));
    droppedEntries += node.trackIds.length - resolved.length;
    if (node.trackIds.length > 0 && resolved.length === 0) {
      skippedPlaylists++;
      return false;
    }
    const id = usedIds.has(node.id) ? ++nextId : node.id;
    usedIds.add(id);
    nextId = Math.max(nextId, id);
    into.push({ id, name: node.name, parentId, isFolder: false, children: [], trackIds: resolved });
    addedPlaylists++;
    return true;
  };
  for (const node of found.playlists) place(node, playlists, null);

  const notes: string[] = [];
  if (addedTracks > 0 || addedPlaylists > 0) {
    notes.push(
      `From pieces left by a disk check: ${plural(addedTracks, 'track', 'tracks')} and ${plural(addedPlaylists, 'playlist', 'playlists')} that the library did not have. ` +
        'They may include things you had deleted: those pieces are whatever was in the drive\'s unplaced clusters.'
    );
  }
  if (droppedEntries > 0) {
    notes.push(
      `${plural(droppedEntries, 'playlist entry', 'playlist entries')} in those pieces pointed at tracks that were not recovered, so ${droppedEntries === 1 ? 'it was' : 'they were'} left out.`
    );
  }
  if (skippedPlaylists > 0) {
    notes.push(
      `${plural(skippedPlaylists, 'playlist', 'playlists')} found in the pieces ${skippedPlaylists === 1 ? 'was' : 'were'} not added because none of ${skippedPlaylists === 1 ? 'its' : 'their'} tracks were recovered.`
    );
  }
  return { db: { ...(base ?? { tracks: [], playlists: [] }), tracks, playlists }, addedTracks, addedPlaylists, droppedEntries, skippedPlaylists, alreadyKnown, notes };
}

/** "FOUND.000", "FOUND.000 and LOST.DIR", "the top of the drive" — where the pieces were. */
export function describeWhere(pieces: LeftoverPiece[]): { where: string; byDiskCheck: boolean } {
  const folders = [...new Set(pieces.map((p) => p.folder.split('/')[0]))];
  const names = folders.map((f) => f || 'the top of the drive');
  const where =
    names.length <= 2 ? names.join(' and ') : `${names.slice(0, 2).join(', ')} and ${names.length - 2} more ${names.length - 2 === 1 ? 'folder' : 'folders'}`;
  return { where, byDiskCheck: folders.some((f) => !/^recup_dir\./i.test(f)) };
}

/** The one sentence the summary carries. */
export function leftoverSentence(m: Pick<LeftoverMerge, 'addedTracks' | 'addedPlaylists'>, pieces: LeftoverPiece[]): string {
  const parts: string[] = [];
  if (m.addedTracks > 0) parts.push(plural(m.addedTracks, 'track', 'tracks'));
  if (m.addedPlaylists > 0) parts.push(plural(m.addedPlaylists, 'playlist', 'playlists'));
  const { where, byDiskCheck } = describeWhere(pieces);
  return `${parts.join(' and ')} ${m.addedTracks + m.addedPlaylists === 1 ? 'was' : 'were'} read from pieces ${byDiskCheck ? 'a disk check' : 'a file-recovery program'} left in ${where}; they may include things you had deleted.`;
}
