/**
 * Read an Engine DJ library.
 *
 * Not because this app supports Denon gear, but because **a drive that carries
 * more than one library rarely loses both at once.** On the drive this module
 * was written for, all three rekordbox databases were 93–96% unwritten while
 * `Engine Library/Database2/m.db` was four pages short of six hundred and
 * twenty. Every playlist came back from it.
 *
 * Engine stores a plain, unencrypted SQLite database — no key, no WAL games —
 * which makes it the most salvageable thing on a typical dual-format stick.
 *
 * Layout, as of Engine DJ 3.x:
 *
 * ```
 * Engine Library/Database2/
 *   m.db     the library: Track, Playlist, PlaylistEntity
 *   hm.db    history
 *   sm.db    smartlists
 *   stm.db   smartlist state
 * ```
 *
 * `Track.path` is stored relative to the `Engine Library` folder, so a track at
 * `/Contents/A/B.aiff` on the drive appears here as `../Contents/A/B.aiff`.
 */

import { SQLiteDatabase } from '@/lib/onelibrary/sqlite';
import { findChild, entriesOf } from './anlz-files';
import type { Track, Playlist, RekordboxDatabase } from '@/types/rekordbox';
import {
  qUncompress,
  decodeQuickCues,
  decodeLoops,
  decodeBeatData,
  decodeTrackDataSampleRate,
  beatGridFromMarkers,
  cuesFromSlots,
  validSampleRate,
  type EngineSlot,
  type EngineBeatMarker,
} from './engine-blobs';

export const ENGINE_DB_RELPATH = ['Engine Library', 'Database2', 'm.db'] as const;

export class EngineError extends Error {}

/*
 * WHAT IS KNOWN AND WHAT IS GUESSED. Nobody who worked on this has an Engine
 * drive; every schema fact below is from the Mixxx wiki's "Engine Library
 * Format" page and libdjinterop. Each is tagged:
 *
 *   [documented]  stated by the wiki or libdjinterop
 *   [inferred]    reasoned from those, never seen in a real file
 *
 * Schema 2.x/3.x (Engine DJ 2/3, `Engine Library/Database2/m.db`):
 *   Track(id, path, filename, title, artist, album, genre, length, bpm, bpmAnalyzed, key, rating, ...)  [documented]
 *   Playlist(id, title, parentListId, isPersisted, nextListId, lastEditTime)                              [documented]
 *   PlaylistEntity(id, listId, trackId, databaseUuid, nextEntityId, membershipReference)                  [documented]
 *   nextListId / nextEntityId form singly linked lists, 0 ends one                                         [documented]
 *   the list is per parent / per playlist, not global                                                      [inferred]
 * Schema 1.x (Engine Prime 1.x, `Engine Library/m.db` in older layouts):
 *   PlaylistTrackList(playlistId, trackId, trackIdInOriginDatabase, databaseUuid, trackNumber)             [documented]
 *   Crate(id, title, path), CrateTrackList(crateId, trackId),
 *   CrateParentList(crateOriginId, crateParentId), CrateHierarchy(crateId, crateIdChild)                   [documented]
 *   CrateHierarchy lists every descendant, not only direct children                                        [inferred]
 *   a root crate's parent is 0 or itself                                                                   [inferred]
 *   `Engine Library/m.db` directly in the folder is the older location                                    [inferred]
 *   track paths on Windows may carry a drive letter, on macOS/Linux a mount point                          [inferred]
 *
 * Tables are detected by whether they exist in `sqlite_master`, never by a version
 * string, and columns are read BY NAME (the walker keys each row by the column names
 * in the table's own CREATE statement), so a missing or reordered column costs only
 * that field.
 */

type Row = Record<string, unknown>;

interface EngineLocatedFile {
  /** Names as found on the drive (letter case preserved). */
  path: string[];
  file: File;
}

export interface EngineLocation {
  /** The folder's real name, when an `Engine Library` folder exists at all. */
  folder: string | null;
  /** Every `m.db` found, `Database2/m.db` first. */
  candidates: EngineLocatedFile[];
  /** Names seen inside the folder (and `Database2`), to say what was there. */
  listing: string[];
}

const MAX_LISTING = 30;

/**
 * Where an Engine library's database is on this drive. Case-insensitive at every
 * level; looks at `Engine Library/Database2/m.db` and the older
 * `Engine Library/m.db`. Read-only, never throws.
 */
export async function locateEngineDatabases(root: FileSystemDirectoryHandle): Promise<EngineLocation> {
  const out: EngineLocation = { folder: null, candidates: [], listing: [] };
  try {
    const folder = await findChild(root, 'Engine Library');
    if (!folder) return out;
    out.folder = folder.name;
    const direct: EngineLocatedFile[] = [];
    const nested: EngineLocatedFile[] = [];
    const scan = async (dir: FileSystemDirectoryHandle, parents: string[], into: EngineLocatedFile[]) => {
      let found = false;
      const take = async (name: string, handle: FileSystemFileHandle) => {
        if (found) return;
        try {
          into.push({ path: [...parents, name], file: await handle.getFile() });
          found = true;
        } catch {
          // Unreadable right now; the listing still shows it was there.
        }
      };
      // The exact name first: a directory input wrapped by virtual-fs.ts answers
      // for `m.db` by path even when the picker named the file something else.
      try {
        await take('m.db', await dir.getFileHandle('m.db', { create: false }));
      } catch {
        // Not under that exact spelling; the scan below matches any letter case.
      }
      for await (const [name, handle] of entriesOf(dir)) {
        if (out.listing.length < MAX_LISTING) out.listing.push(`${[...parents, name].join('/')}${handle.kind === 'directory' ? '/' : ''}`);
        if (handle.kind === 'file' && name.toLowerCase() === 'm.db') {
          await take(name, handle as FileSystemFileHandle);
        } else if (handle.kind === 'directory' && parents.length === 1 && name.toLowerCase() === 'database2') {
          await scan(handle as FileSystemDirectoryHandle, [...parents, name], nested);
        }
      }
    };
    await scan(folder, [folder.name], direct);
    out.candidates = [...nested, ...direct];
  } catch {
    // A drive that fails to list is reported as "no Engine library"; nothing was written.
  }
  return out;
}

/** The sentence that says which file was looked at and what was wrong with it. */
export function describeEngineFile(path: string, size: number, what: string): string {
  return `Found ${path}, ${size} byte${size === 1 ? '' : 's'}: ${what}`;
}

/** Why no `m.db` could be used when an `Engine Library` folder exists. */
export function describeMissingEngineDb(folder: string, listing: string[]): string {
  const seen = listing.length ? `saw ${listing.join(', ')}` : 'the folder is empty';
  return `Found the ${folder} folder but no m.db inside it or in a Database2 folder (${seen}).`;
}

/**
 * Engine's `Track.path` is relative to `Engine Library/`; make it drive-relative.
 *
 * `../Contents/A/B.aiff` [documented] becomes `/Contents/A/B.aiff`. Also handled
 * [inferred]: repeated or interior `../` (clamped at the drive root, since a path
 * that climbs out of the drive cannot be on it), `./`, backslashes, a Windows
 * drive letter, and a macOS/Linux mount point (`/Volumes/NAME/...`).
 */
export function normaliseEnginePath(path: string | null): string {
  if (!path) return '';
  let p = path.trim().replace(/\\/g, '/').replace(/\/{2,}/g, '/');
  p = p.replace(/^[A-Za-z]:(?=\/|$)/, '');
  p = p.replace(/^\/(?:Volumes\/[^/]+|run\/media\/[^/]+\/[^/]+|media\/[^/]+\/[^/]+|mnt\/[^/]+)(?=\/|$)/i, '');
  const out: string[] = [];
  for (const seg of p.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      out.pop(); // At the root this does nothing, which is the clamp.
      continue;
    }
    out.push(seg);
  }
  return out.length ? `/${out.join('/')}` : '';
}

/**
 * Put rows in the order of a singly linked list ([documented]: Engine's
 * `nextListId` / `nextEntityId`; 0 or a missing id ends it).
 *
 * The head is the row no other row points to. Rows the chain never reaches (a
 * second head, a cycle with no head, a link to a deleted row) are appended in row
 * order rather than dropped. A visited set and a step cap mean a cyclic or hostile
 * chain cannot loop. `linked` is false when no row points at another, so the caller
 * can fall back to its own order.
 */
export function orderByChain<T>(
  rows: T[],
  idOf: (r: T) => number | null,
  nextOf: (r: T) => number | null
): { ordered: T[]; linked: boolean } {
  const byId = new Map<number, T>();
  for (const r of rows) {
    const id = idOf(r);
    if (id != null && !byId.has(id)) byId.set(id, r);
  }
  const target = (r: T): T | undefined => {
    const n = nextOf(r);
    if (n == null || n === 0) return undefined;
    const t = byId.get(n);
    return t === r ? undefined : t;
  };
  const pointedAt = new Set<T>();
  for (const r of rows) {
    const t = target(r);
    if (t) pointedAt.add(t);
  }
  const ordered: T[] = [];
  const seen = new Set<T>();
  let steps = 0;
  const cap = rows.length;
  for (const head of rows) {
    if (pointedAt.has(head)) continue;
    let cur: T | undefined = head;
    while (cur && !seen.has(cur) && steps++ < cap) {
      seen.add(cur);
      ordered.push(cur);
      cur = target(cur);
    }
  }
  for (const r of rows) if (!seen.has(r)) ordered.push(r);
  return { ordered, linked: pointedAt.size > 0 };
}

const num = (v: unknown): number | null => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
};
const text = (v: unknown): string | null => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : null);

interface EngineNode {
  id: number;
  name: string;
  parent: number | null;
  /** Singly linked sibling order, when the table has one. */
  next: number | null;
  members: number[];
}

/** Offset so a crate id can never equal a playlist id. */
const CRATE_ID_BASE = 1_000_000_000;

export interface EngineLibrary extends RekordboxDatabase {
  /**
   * The `export.pdb` sequence this library was imported from. When it matches
   * the sequence in a damaged `export.pdb`, the two are provably the same
   * library — which is how we know a salvage is not somebody else's music.
   */
  pdbImportKey?: number;
  /**
   * Why cues or beat grids could not be read, if any. Only set by
   * {@link readEngineLibraryWithCues}. Never fatal: the playlists are intact.
   */
  cueWarnings?: string[];
  /** What the reader saw, for the report's details. Never fatal. */
  notes?: string[];
  /** Set when nothing usable came out: says what was in the file instead. */
  problem?: string;
}

/**
 * Parse `m.db` into the app's model.
 *
 * Uses the forgiving b-tree walker rather than a real SQLite engine on purpose:
 * a truncated database is rejected outright by SQLite (`database disk image is
 * malformed`) while the walker simply reads the pages that survived. That
 * difference is what made the original recovery possible.
 *
 * Throws only {@link EngineError}, and only when the file cannot be read as a database.
 */
export function readEngineLibrary(image: Uint8Array): EngineLibrary {
  return readCore(image).library;
}

function readCore(image: Uint8Array): { library: EngineLibrary; db: SQLiteDatabase } {
  let db: SQLiteDatabase;
  try {
    db = new SQLiteDatabase(image);
  } catch (err) {
    throw new EngineError(`This Engine library could not be read (${(err as Error).message}).`);
  }
  try {
    return { library: buildLibrary(db), db };
  } catch (err) {
    // The walker is forgiving but not infallible on hostile bytes.
    throw new EngineError(`This Engine library could not be read (${(err as Error).message}).`);
  }
}

function buildLibrary(db: SQLiteDatabase): EngineLibrary {
  const notes: string[] = [];
  let names: string[] = [];
  try {
    names = db.tableNames?.() ?? [];
  } catch {
    names = [];
  }
  const sawTables = () => (names.length ? `saw tables ${names.join(', ')}` : 'saw no tables');

  /** Rows of a table, or null if it is absent or did not survive. */
  const table = (name: string): Row[] | null => {
    try {
      return db.select(name) as Row[];
    } catch {
      // A damaged file may lose one table and keep the rest. Losing the
      // playlists is survivable; losing the tracks is not, and the caller
      // notices that from an empty result.
      return null;
    }
  };

  const trackRows = table('Track');
  const tracks: Track[] = [];
  let pdbImportKey: number | undefined;
  for (const t of trackRows ?? []) {
    const id = num(t.id);
    if (id == null) continue;
    const path = text(t.path);
    const analysed = num(t.bpmAnalyzed);
    const added = num(t.dateAdded) ?? num(t.dateCreated);
    tracks.push({
      id,
      title: text(t.title) ?? '',
      artist: text(t.artist) ?? '',
      album: text(t.album) ?? '',
      genre: text(t.genre) ?? '',
      duration: Math.round(num(t.length) ?? 0),
      bpm: analysed && analysed > 0 ? analysed : (num(t.bpm) ?? 0),
      // Engine stores key as an index into its own table, not a name; leaving it
      // blank is more honest than emitting a number a DJ cannot read.
      key: typeof t.key === 'string' ? t.key : '',
      rating: num(t.rating) ?? 0,
      bitrate: num(t.bitrate) ?? 0,
      // Some builds store `path` and `filename` separately [inferred].
      filePath: normaliseEnginePath(path) || normaliseEnginePath(text(t.filename)),
      dateAdded: added && added > 1e9 && added < 1e11 ? new Date(added * 1000) : new Date(0),
      year: num(t.year) ?? undefined,
    });
    pdbImportKey ??= num(t.pdbImportKey) || undefined;
  }
  const known = new Set(tracks.map((t) => t.id));
  const memberOf = (id: number | null) => (id != null && known.has(id) ? id : null); // Never point a playlist at a missing track.
  const group = <T,>(into: Map<number, T[]>, key: number, item: T) => {
    const list = into.get(key);
    if (list) list.push(item);
    else into.set(key, [item]);
  };

  // ---- Playlists (every schema) -------------------------------------------
  const nodes: EngineNode[] = [];
  const playlistRows = table('Playlist');
  const entityRows = table('PlaylistEntity'); // schema 2.x/3.x
  const trackListRows = table('PlaylistTrackList'); // schema 1.x

  if (playlistRows) {
    const byList = new Map<number, Row[]>();
    for (const e of entityRows ?? []) {
      const list = num(e.listId);
      if (list != null) group(byList, list, e);
    }
    const byOldList = new Map<number, { row: Row; at: number }[]>();
    (trackListRows ?? []).forEach((e, at) => {
      const list = num(e.playlistId);
      if (list != null) group(byOldList, list, { row: e, at });
    });
    for (const p of playlistRows) {
      const id = num(p.id);
      if (id == null) continue;
      let members: number[] = [];
      const entities = byList.get(id);
      if (entities?.length) {
        members = orderByChain(entities, (e) => num(e.id), (e) => num(e.nextEntityId))
          .ordered.map((e) => memberOf(num(e.trackId)))
          .filter((x): x is number => x != null);
      } else {
        const old = byOldList.get(id) ?? [];
        old.sort((a, b) => (num(a.row.trackNumber) ?? Infinity) - (num(b.row.trackNumber) ?? Infinity) || a.at - b.at);
        members = old.map((e) => memberOf(num(e.row.trackId))).filter((x): x is number => x != null);
      }
      const parent = num(p.parentListId);
      nodes.push({ id, name: text(p.title) ?? '', parent: parent && parent !== id ? parent : null, next: num(p.nextListId), members });
    }
    if (!entityRows && !trackListRows) {
      notes.push('This library has a Playlist table but none saying which tracks are in each playlist, so its playlists come back empty.');
    }
  }

  // ---- Crates (schema 1.x) ------------------------------------------------
  const crateRows = table('Crate');
  if (crateRows) {
    const crateMembers = new Map<number, number[]>();
    for (const m of table('CrateTrackList') ?? []) {
      const c = num(m.crateId);
      const t = memberOf(num(m.trackId));
      if (c != null && t != null) group(crateMembers, c, t);
    }
    const parentOf = new Map<number, number>();
    const direct = table('CrateParentList');
    if (direct) {
      for (const r of direct) {
        const child = num(r.crateOriginId);
        const parent = num(r.crateParentId);
        if (child != null && parent != null && parent !== 0 && parent !== child) parentOf.set(child, parent);
      }
    } else {
      // CrateHierarchy lists descendants [inferred]; a crate's direct parent is its
      // deepest ancestor, the one with the most ancestors of its own.
      const ancestors = new Map<number, Set<number>>();
      for (const r of table('CrateHierarchy') ?? []) {
        const a = num(r.crateId);
        const d = num(r.crateIdChild);
        if (a == null || d == null || a === d) continue;
        const set = ancestors.get(d);
        if (set) set.add(a);
        else ancestors.set(d, new Set([a]));
      }
      for (const [child, set] of ancestors) {
        let best: number | null = null;
        let depth = -1;
        for (const a of set) {
          const n = ancestors.get(a)?.size ?? 0;
          if (n > depth) {
            depth = n;
            best = a;
          }
        }
        if (best != null) parentOf.set(child, best);
      }
    }
    for (const c of crateRows) {
      const id = num(c.id);
      if (id == null) continue;
      const parent = parentOf.get(id);
      nodes.push({
        id: CRATE_ID_BASE + id,
        name: text(c.title) ?? '',
        parent: parent != null ? CRATE_ID_BASE + parent : null,
        next: null,
        members: crateMembers.get(id) ?? [],
      });
    }
  }

  const playlists = nestNodes(nodes);

  if (!playlistRows && !crateRows) {
    notes.push(`No playlist tables this version understands: ${sawTables()}. The tracks (if any) came back; the playlists did not.`);
  }

  const library: EngineLibrary = { tracks, playlists, pdbImportKey };
  if (notes.length) library.notes = notes;
  if (tracks.length === 0 && playlists.length === 0) {
    library.problem = !trackRows
      ? `no Track table in this database (${sawTables()}).`
      : `the Track table has no rows that could be read. ${notes.join(' ')}`.trim();
  }
  return library;
}

/** Build the tree: parents from `parent`, siblings in chain order, cycles broken. */
function nestNodes(nodes: EngineNode[]): Playlist[] {
  const byId = new Map<number, EngineNode>();
  for (const n of nodes) if (!byId.has(n.id)) byId.set(n.id, n);

  // A parent chain that comes back on itself would hide every playlist in it.
  // Cut the link at the first node seen twice so they become top-level lists.
  for (const n of byId.values()) {
    const seen = new Set<number>();
    let cur: EngineNode | undefined = n;
    let steps = 0;
    while (cur && cur.parent != null && steps++ <= byId.size) {
      if (seen.has(cur.id)) {
        cur.parent = null;
        break;
      }
      seen.add(cur.id);
      cur = byId.get(cur.parent);
    }
  }

  const parentOf = (n: EngineNode) => (n.parent != null && byId.has(n.parent) ? n.parent : null);
  const parentIds = new Set<number>();
  for (const n of byId.values()) {
    const p = parentOf(n);
    if (p != null) parentIds.add(p);
  }

  const made = new Map<number, Playlist>();
  for (const n of byId.values()) {
    made.set(n.id, {
      id: n.id,
      name: n.name,
      parentListId: undefined,
      parentId: parentOf(n),
      // Engine has no folder flag: a list with children behaves as one.
      isFolder: parentIds.has(n.id),
      children: [],
      trackIds: n.members,
    } as Playlist);
  }

  const groups = new Map<number | null, EngineNode[]>();
  for (const n of byId.values()) {
    const key = parentOf(n);
    const list = groups.get(key);
    if (list) list.push(n);
    else groups.set(key, [n]);
  }
  const arrange = (siblings: EngineNode[]): Playlist[] => {
    const chained = orderByChain(siblings, (n) => n.id, (n) => n.next);
    // No order recorded among these: by name, as before.
    const ordered = chained.linked ? chained.ordered : [...siblings].sort((a, b) => a.name.localeCompare(b.name));
    return ordered.map((n) => made.get(n.id)!);
  };
  for (const [key, siblings] of groups) {
    if (key != null) made.get(key)!.children = arrange(siblings);
  }
  return arrange(groups.get(null) ?? []);
}

interface PerfRow {
  trackId: number;
  trackData: Uint8Array | null;
  quickCues: Uint8Array | null;
  loops: Uint8Array | null;
  beatData: Uint8Array | null;
}

const isBytes = (v: unknown): v is Uint8Array => v instanceof Uint8Array && v.length > 0;

/**
 * As {@link readEngineLibrary}, then fills `cues` and `beatGrid` from the
 * `PerformanceData` table (decoders and sources: `engine-blobs.ts`). Async because
 * inflating uses `DecompressionStream`.
 *
 * Never throws for anything cue-related: a track whose blobs cannot be read comes
 * back without cues and a note in `cueWarnings`. Playlists are not affected.
 * `readEngineLibrary` itself is unchanged and stays synchronous.
 */
export async function readEngineLibraryWithCues(image: Uint8Array): Promise<EngineLibrary> {
  const { library, db } = readCore(image);
  const warnings: string[] = [];
  const warn = (m: string) => {
    if (warnings.length < 20 && !warnings.includes(m)) warnings.push(m);
  };

  let rows: PerfRow[];
  try {
    rows = db.select('PerformanceData') as unknown as PerfRow[];
  } catch {
    return library; // No such table (or it did not survive): nothing to add, nothing to report.
  }
  if (rows.length > 0 && typeof DecompressionStream === 'undefined') {
    warn('This browser cannot decompress Engine performance data, so cue points and beat grids were not read.');
    library.cueWarnings = warnings;
    return library;
  }

  const byId = new Map(library.tracks.map((t) => [t.id, t]));
  let failed = 0;
  const inflate = async <T,>(blob: unknown, decode: (b: Uint8Array) => T): Promise<T | undefined> => {
    if (!isBytes(blob)) return undefined;
    try {
      return decode(await qUncompress(blob));
    } catch {
      failed++;
      return undefined;
    }
  };

  for (const row of rows) {
    const track = byId.get(row?.trackId);
    if (!track) continue;
    try {
      const grid = await inflate(row.beatData, decodeBeatData);
      let rate = (await inflate(row.trackData, decodeTrackDataSampleRate)) ?? 0;
      if (!validSampleRate(rate) && grid) rate = grid.sampleRate;
      if (!validSampleRate(rate)) continue;

      const hot: EngineSlot[] = (await inflate(row.quickCues, decodeQuickCues)) ?? [];
      let loops: EngineSlot[] = [];
      if (isBytes(row.loops)) {
        try {
          loops = decodeLoops(row.loops);
        } catch {
          // Documented as uncompressed; if a writer compressed them after all, try that.
          loops = (await inflate(row.loops, decodeLoops)) ?? [];
        }
      }
      const cues = cuesFromSlots(hot, loops, rate);
      if (cues.length > 0) track.cues = cues;
      const markers: EngineBeatMarker[] = grid?.markers ?? [];
      const tempos = beatGridFromMarkers(markers, rate);
      if (tempos.length > 0) track.beatGrid = tempos;
    } catch {
      failed++;
    }
  }
  if (failed > 0) {
    warn(`Some cue point or beat grid data could not be read (${failed} unreadable); those tracks come back without it.`);
  }
  if (warnings.length > 0) library.cueWarnings = warnings;
  return library;
}
