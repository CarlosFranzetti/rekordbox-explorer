import { mergeAnlz, parseAnlz, type AnlzFile } from '@/lib/anlz';
import { isAudioFileName } from '@/lib/audio/folder-tracks';
import type { Playlist, Track, TrackCue, TrackTempo } from '@/types/rekordbox';

/**
 * Rebuild a collection from what is on the stick when export.pdb is gone.
 *
 * The audio files carry their own tags; PIONEER/USBANLZ carries the cue points,
 * hot cues, loops and beat grid, each stamped with the path of the audio file it
 * belongs to. Joining the two gives a library minus the playlists, which only
 * ever lived in the database. Read-only: nothing here writes to the drive.
 *
 * The tag reader is a parameter. It keeps the tests fast and keeps this file
 * independent of how tags are parsed.
 */

/** The subset of a tag reader's result this file uses. `TrackTags` fits it. */
export interface TagInfo {
  title?: string;
  artist?: string;
  album?: string;
  genre?: string;
  year?: number;
  bpm?: number;
  key?: string;
  label?: string;
  durationSeconds?: number;
  bitrateKbps?: number;
  bytesRead?: number;
  warnings?: string[];
}
export type TagReader = (file: Blob, name?: string) => Promise<TagInfo>;

export type ScanPhase = 'listing' | 'analysis' | 'tags';
export interface ScanProgress {
  phase: ScanPhase;
  done: number;
  /** 0 while still unknown (listing). */
  total: number;
  /** Drive path of the item being worked on. */
  current: string;
}

export interface ScanOptions {
  readTags: TagReader;
  onProgress?: (p: ScanProgress) => void;
  signal?: AbortSignal;
}

export interface RebuildReport {
  audioFiles: number;
  withTags: number;
  /** Tracks where the title, artist or album had to be guessed from names. */
  withGuessedNames: number;
  guessedTitles: number;
  guessedFolders: number;
  withCues: number;
  withGrid: number;
  totalCues: number;
  analysisFolders: number;
  /** Analysis folders whose audio file is not on the drive. */
  unmatchedAnalysis: string[];
  /** Audio files that no analysis folder claims. */
  unmatchedAudio: string[];
  /** Audio paths claimed by more than one analysis folder (extras counted). */
  collisions: number;
  failedReads: { path: string; message: string }[];
  bytesRead: number;
  elapsedMs: number;
  warnings: string[];
}

export interface ScanResult {
  tracks: Track[];
  report: RebuildReport;
}

const MAX_DEPTH = 16;
const MAX_FILES = 200_000;
const MAX_ANLZ_DIRS = 200_000;
/** Real .DAT is a few KB and .EXT about 170 KB. Anything far past that is not one. */
const MAX_ANLZ_BYTES = 4 * 1024 * 1024;
const CONCURRENCY = 4;

interface DirLike {
  name: string;
  entries(): AsyncIterable<[string, FileSystemHandle]>;
  getDirectoryHandle(name: string): Promise<FileSystemDirectoryHandle>;
}

interface AudioEntry {
  /** From the drive root, with a leading slash. */
  path: string;
  handle: FileSystemFileHandle;
}

interface AnlzEntry {
  /** Folder path from the drive root, for messages. */
  dir: string;
  dat?: FileSystemFileHandle;
  ext?: FileSystemFileHandle;
}

interface AnalysisHit {
  dir: string;
  parsed: AnlzFile;
  datBytes: number;
}

/** The key two paths are compared by: NFC, case-folded, forward slashes, leading slash. */
export function normalisePath(p: string): string {
  const slashed = p.normalize('NFC').toLowerCase().replace(/\\/g, '/').replace(/\/{2,}/g, '/');
  return slashed.startsWith('/') ? slashed : `/${slashed}`;
}

function abortError(): DOMException {
  return new DOMException('Stopped.', 'AbortError');
}

function checkAbort(signal?: AbortSignal): void {
  if (signal?.aborted) throw abortError();
}

function isHidden(name: string): boolean {
  return name.startsWith('.');
}

async function* entriesOf(dir: FileSystemDirectoryHandle): AsyncGenerator<[string, FileSystemHandle]> {
  for await (const entry of (dir as unknown as DirLike).entries()) yield entry;
}

async function findChild(dir: FileSystemDirectoryHandle, wanted: string): Promise<FileSystemDirectoryHandle | null> {
  for await (const [name, handle] of entriesOf(dir)) {
    if (handle.kind === 'directory' && name.toLowerCase() === wanted.toLowerCase()) {
      return handle as FileSystemDirectoryHandle;
    }
  }
  return null;
}

/** Run `work` over `items`, a few at a time. Never rejects; stops starting new items on abort. */
async function pool<T>(items: T[], limit: number, signal: AbortSignal | undefined, work: (item: T, i: number) => Promise<void>) {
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

const ANLZ_NAME = /^ANLZ\d{4}\.(DAT|EXT|2EX)$/i;

async function listDrive(root: FileSystemDirectoryHandle, opts: ScanOptions, report: RebuildReport) {
  const audio: AudioEntry[] = [];
  const anlz = new Map<string, AnlzEntry>();
  let seen = 0;
  let hitLimit = false;

  const tick = (current: string) => {
    if (seen % 50 === 0) opts.onProgress?.({ phase: 'listing', done: seen, total: 0, current });
  };

  const walkContents = async (dir: FileSystemDirectoryHandle, path: string, depth: number) => {
    checkAbort(opts.signal);
    if (depth > MAX_DEPTH) {
      hitLimit = true;
      return;
    }
    for await (const [name, handle] of entriesOf(dir)) {
      if (isHidden(name)) continue;
      checkAbort(opts.signal);
      const here = `${path}/${name}`;
      if (handle.kind === 'directory') {
        await walkContents(handle as FileSystemDirectoryHandle, here, depth + 1);
      } else if (isAudioFileName(name)) {
        if (audio.length >= MAX_FILES) {
          hitLimit = true;
          continue;
        }
        audio.push({ path: here, handle: handle as FileSystemFileHandle });
        seen++;
        tick(here);
      }
    }
  };

  const walkAnlz = async (dir: FileSystemDirectoryHandle, path: string, depth: number) => {
    checkAbort(opts.signal);
    if (depth > MAX_DEPTH) {
      hitLimit = true;
      return;
    }
    for await (const [name, handle] of entriesOf(dir)) {
      if (isHidden(name)) continue;
      checkAbort(opts.signal);
      if (handle.kind === 'directory') {
        await walkAnlz(handle as FileSystemDirectoryHandle, `${path}/${name}`, depth + 1);
        continue;
      }
      const m = ANLZ_NAME.exec(name);
      if (!m) continue;
      if (!anlz.has(path) && anlz.size >= MAX_ANLZ_DIRS) {
        hitLimit = true;
        continue;
      }
      const entry = anlz.get(path) ?? { dir: path };
      const kind = m[1].toUpperCase();
      // .2EX is skipped on purpose: its cues are all in .DAT and .EXT.
      if (kind === 'DAT') entry.dat = handle as FileSystemFileHandle;
      else if (kind === 'EXT') entry.ext = handle as FileSystemFileHandle;
      anlz.set(path, entry);
    }
  };

  const contents = await findChild(root, 'Contents');
  if (contents) await walkContents(contents, '/' + contents.name, 1);
  else report.warnings.push('There is no Contents folder on this drive, so there are no audio files to read.');

  const pioneer = await findChild(root, 'PIONEER');
  const usbanlz = pioneer ? await findChild(pioneer, 'USBANLZ') : null;
  if (usbanlz) await walkAnlz(usbanlz, `/${pioneer!.name}/${usbanlz.name}`, 1);
  else report.warnings.push('There is no PIONEER/USBANLZ folder, so there are no cue points or beat grids to bring back.');

  if (hitLimit) report.warnings.push('The drive is larger than this tool will walk; some folders or files were left out.');
  opts.onProgress?.({ phase: 'listing', done: seen, total: seen, current: '' });

  audio.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return { audio, anlz: [...anlz.values()].filter((e) => e.dat || e.ext) };
}

async function readBytes(h: FileSystemFileHandle): Promise<Uint8Array | null> {
  const file = await h.getFile();
  if (file.size > MAX_ANLZ_BYTES) return null;
  return new Uint8Array(await file.arrayBuffer());
}

const errorMessage = (e: unknown) => (e instanceof Error && e.message ? e.message : String(e));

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

function fileStem(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) : name;
}

/** Folders between Contents/ and the file. */
function folderSegments(path: string): string[] {
  const parts = path.split('/').filter(Boolean);
  return parts.slice(1, -1);
}

const tagFields = (t: TagInfo) => !!(t.title || t.artist || t.album || t.genre || t.bpm || t.durationSeconds);

export async function scanDrive(root: FileSystemDirectoryHandle, opts: ScanOptions): Promise<ScanResult> {
  const started = Date.now();
  const report: RebuildReport = {
    audioFiles: 0,
    withTags: 0,
    withGuessedNames: 0,
    guessedTitles: 0,
    guessedFolders: 0,
    withCues: 0,
    withGrid: 0,
    totalCues: 0,
    analysisFolders: 0,
    unmatchedAnalysis: [],
    unmatchedAudio: [],
    collisions: 0,
    failedReads: [],
    bytesRead: 0,
    elapsedMs: 0,
    warnings: [],
  };

  const { audio, anlz } = await listDrive(root, opts, report);
  report.audioFiles = audio.length;
  report.analysisFolders = anlz.length;

  // ---- analysis -----------------------------------------------------------
  const claims = new Map<string, AnalysisHit>();
  const pathless: string[] = [];
  let analysisDone = 0;
  await pool(anlz, CONCURRENCY, opts.signal, async (entry) => {
    opts.onProgress?.({ phase: 'analysis', done: analysisDone, total: anlz.length, current: entry.dir });
    try {
      let dat: AnlzFile | undefined;
      let ext: AnlzFile | undefined;
      let datBytes = 0;
      if (entry.dat) {
        const bytes = await readBytes(entry.dat);
        if (bytes) {
          report.bytesRead += bytes.length;
          datBytes = bytes.length;
          dat = parseAnlz(bytes);
        } else report.warnings.push(`${entry.dir}: the .DAT file is too large to be an analysis file; skipped.`);
      }
      if (entry.ext) {
        const bytes = await readBytes(entry.ext);
        if (bytes) {
          report.bytesRead += bytes.length;
          ext = parseAnlz(bytes);
        } else report.warnings.push(`${entry.dir}: the .EXT file is too large to be an analysis file; skipped.`);
      }
      const merged = mergeAnlz(dat, ext);
      if (!merged.path) {
        pathless.push(entry.dir);
        return;
      }
      const key = normalisePath(merged.path);
      const hit: AnalysisHit = { dir: entry.dir, parsed: merged, datBytes };
      const prior = claims.get(key);
      if (!prior) claims.set(key, hit);
      else {
        report.collisions++;
        const better =
          hit.parsed.cues.length !== prior.parsed.cues.length
            ? hit.parsed.cues.length > prior.parsed.cues.length
            : hit.datBytes !== prior.datBytes
              ? hit.datBytes > prior.datBytes
              : hit.dir < prior.dir; // a stable last resort, so the result does not depend on read order
        if (better) claims.set(key, hit);
      }
    } catch (e) {
      report.warnings.push(`${entry.dir}: could not read analysis (${errorMessage(e)}).`);
    } finally {
      analysisDone++;
    }
  });
  checkAbort(opts.signal);
  opts.onProgress?.({ phase: 'analysis', done: anlz.length, total: anlz.length, current: '' });

  const audioKeys = new Set(audio.map((a) => normalisePath(a.path)));
  for (const [key, hit] of claims) if (!audioKeys.has(key)) report.unmatchedAnalysis.push(hit.parsed.path ?? key);
  for (const dir of pathless) report.unmatchedAnalysis.push(`${dir} (no audio path inside)`);
  report.unmatchedAnalysis.sort();

  // ---- tags ---------------------------------------------------------------
  const tags: (TagInfo | null)[] = new Array(audio.length).fill(null);
  const modified: number[] = new Array(audio.length).fill(0);
  let tagsDone = 0;
  await pool(audio, CONCURRENCY, opts.signal, async (entry, i) => {
    opts.onProgress?.({ phase: 'tags', done: tagsDone, total: audio.length, current: entry.path.replace(/^\//, '') });
    try {
      const file = await entry.handle.getFile();
      modified[i] = file.lastModified;
      const t = await opts.readTags(file, file.name);
      tags[i] = t;
      report.bytesRead += t.bytesRead ?? 0;
    } catch (e) {
      report.failedReads.push({ path: entry.path, message: errorMessage(e) });
    } finally {
      tagsDone++;
    }
  });
  checkAbort(opts.signal);
  opts.onProgress?.({ phase: 'tags', done: audio.length, total: audio.length, current: '' });
  report.failedReads.sort((a, b) => (a.path < b.path ? -1 : 1));

  // ---- tracks -------------------------------------------------------------
  const tracks: Track[] = [];
  audio.forEach((entry, i) => {
    const t = tags[i] ?? {};
    const hit = claims.get(normalisePath(entry.path));
    const name = entry.path.slice(entry.path.lastIndexOf('/') + 1);
    const folders = folderSegments(entry.path);

    const tagTitle = t.title?.trim();
    const title = tagTitle || fileStem(name).replace(/^\s*\d{1,3}\s*[-._]\s*/, '').trim() || fileStem(name);
    const tagArtist = t.artist?.trim();
    const tagAlbum = t.album?.trim();
    const artist = tagArtist || folders[0] || '';
    const album = tagAlbum || (folders.length >= 2 ? folders[1] : '');
    const guessedTitle = !tagTitle;
    const guessedFolder = (!tagArtist && !!folders[0]) || (!tagAlbum && folders.length >= 2);

    const grid = hit ? gridToTempos(hit.parsed.beatGrid) : [];
    const cues = hit ? cuesToTrackCues(hit.parsed.cues) : [];

    const track: Track = {
      id: i + 1,
      title,
      artist,
      album,
      genre: t.genre?.trim() ?? '',
      duration: t.durationSeconds ?? 0,
      bpm: t.bpm && t.bpm > 0 ? t.bpm : grid[0]?.bpm ?? 0,
      key: t.key ?? '',
      rating: 0,
      bitrate: t.bitrateKbps ?? 0,
      filePath: entry.path,
      dateAdded: new Date(modified[i] || 0),
    };
    if (t.label) track.label = t.label;
    if (t.year) track.year = t.year;
    if (cues.length) track.cues = cues;
    if (grid.length) track.beatGrid = grid;
    tracks.push(track);

    if (tags[i] && tagFields(t)) report.withTags++;
    if (guessedTitle) report.guessedTitles++;
    if (guessedFolder) report.guessedFolders++;
    if (guessedTitle || guessedFolder) report.withGuessedNames++;
    if (cues.length) report.withCues++;
    if (grid.length) report.withGrid++;
    report.totalCues += cues.length;
    if (!hit) report.unmatchedAudio.push(entry.path);
  });

  report.elapsedMs = Date.now() - started;
  return { tracks, report };
}

/**
 * One folder per artist, a playlist per album inside it, from where the files
 * sit on the drive. Files directly in an artist folder get a playlist of that
 * name; files straight in Contents/ get none.
 */
export function playlistsFromFolders(tracks: Track[]): Playlist[] {
  let nextId = 1;
  const roots: Playlist[] = [];
  const artistFolders = new Map<string, Playlist>();
  const leaves = new Map<string, Playlist>();

  const sorted = [...tracks].sort((a, b) => (a.filePath < b.filePath ? -1 : a.filePath > b.filePath ? 1 : 0));
  for (const t of sorted) {
    const folders = folderSegments(t.filePath);
    if (folders.length === 0) continue;
    const [artist, ...rest] = folders;
    if (rest.length === 0) {
      const key = `p:${artist}`;
      let pl = leaves.get(key);
      if (!pl) {
        pl = { id: nextId++, name: artist, parentId: null, isFolder: false, children: [], trackIds: [] };
        leaves.set(key, pl);
        roots.push(pl);
      }
      pl.trackIds.push(t.id);
      continue;
    }
    let folder = artistFolders.get(artist);
    if (!folder) {
      folder = { id: nextId++, name: artist, parentId: null, isFolder: true, children: [], trackIds: [] };
      artistFolders.set(artist, folder);
      roots.push(folder);
    }
    const albumName = rest.join(' / ');
    const key = `${artist}\u0000${albumName}`;
    let pl = leaves.get(key);
    if (!pl) {
      pl = { id: nextId++, name: albumName, parentId: folder.id, isFolder: false, children: [], trackIds: [] };
      leaves.set(key, pl);
      folder.children.push(pl);
    }
    pl.trackIds.push(t.id);
  }
  return roots;
}
