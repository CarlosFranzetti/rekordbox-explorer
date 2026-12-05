import type { AnlzFile } from '@/lib/anlz';
import { isAudioFileName } from '@/lib/audio/folder-tracks';
import type { Playlist, Track } from '@/types/rekordbox';
import {
  CONCURRENCY,
  MAX_DEPTH,
  checkAbort,
  cuesToTrackCues,
  entriesOf,
  findChild,
  findUsbAnlz,
  gridToTempos,
  isHidden,
  normalisePath,
  pool,
  readAnlzEntry,
  walkAnlzTree,
  type AnlzEntry,
} from './anlz-files';

// Still exported from here: callers and tests import them from this module.
export { normalisePath, gridToTempos, cuesToTrackCues };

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

const MAX_FILES = 200_000;

interface AudioEntry {
  /** From the drive root, with a leading slash. */
  path: string;
  handle: FileSystemFileHandle;
}

interface AnalysisHit {
  dir: string;
  parsed: AnlzFile;
  datBytes: number;
}

async function listDrive(root: FileSystemDirectoryHandle, opts: ScanOptions, report: RebuildReport) {
  const audio: AudioEntry[] = [];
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

  const contents = await findChild(root, 'Contents');
  if (contents) await walkContents(contents, '/' + contents.name, 1);
  else report.warnings.push('There is no Contents folder on this drive, so there are no audio files to read.');

  const found = await findUsbAnlz(root);
  let anlz: AnlzEntry[] = [];
  if (found) {
    const walked = await walkAnlzTree(found.dir, found.path, opts.signal);
    anlz = walked.entries;
    if (walked.hitLimit) hitLimit = true;
  } else report.warnings.push('There is no PIONEER/USBANLZ folder, so there are no cue points or beat grids to bring back.');

  if (hitLimit) report.warnings.push('The drive is larger than this tool will walk; some folders or files were left out.');
  opts.onProgress?.({ phase: 'listing', done: seen, total: seen, current: '' });

  audio.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return { audio, anlz };
}

const errorMessage = (e: unknown) => (e instanceof Error && e.message ? e.message : String(e));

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
      const read = await readAnlzEntry(entry);
      report.bytesRead += read.bytesRead;
      report.warnings.push(...read.warnings);
      const datBytes = read.datBytes;
      const merged = read.merged;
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
