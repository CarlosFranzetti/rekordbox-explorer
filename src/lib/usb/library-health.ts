/**
 * One place that says whether a library looks whole.
 *
 * Three callers need the same judgement and used to disagree about it:
 *
 *  - taking a snapshot (manual, automatic, or the one saved before a restore):
 *    if the live library looks wrong, nothing older may be rotated out to make
 *    room for a copy of it;
 *  - listing snapshots: each row says in words what library it holds;
 *  - restoring: a snapshot whose library is empty or damaged must not silently
 *    replace one that is better.
 *
 * A checksum proves a copy equals its source. It says nothing about whether the
 * source was any good - a zero-byte file copies perfectly. This module is the
 * missing half.
 *
 * What can and cannot be judged:
 *  - `export.pdb` / `exportExt.pdb` are read with `assessPdb`, and their track
 *    and playlist counts are read with the normal parser.
 *  - `exportLibrary.db` (OneLibrary) is SQLCipher-encrypted. Its bytes say
 *    nothing, so "not empty" is the only thing that can be said about it, and it
 *    is never described as checked.
 */

import { assessPdb, type Health } from '@/lib/recovery/assess';
import { parseRekordboxDatabaseFromFile } from '@/lib/rekordbox-parser';

export const LEGACY_MAIN = 'export.pdb';
export const LEGACY_EXT = 'exportExt.pdb';
export const ONELIBRARY = 'exportLibrary.db';

/** 0 = nothing usable, 1 = doubtful, 2 = sound. Compared as numbers. */
export type LibraryLevel = 0 | 1 | 2;
export const LEVEL_EMPTY = 0 as const;
export const LEVEL_DOUBTFUL = 1 as const;
export const LEVEL_SOUND = 2 as const;

export interface LibraryFileHealth {
  name: string;
  bytes: number;
  /** `assessPdb`'s verdict; only for the two .pdb files. */
  health?: Health;
  pagesPresent?: number;
  pagesExpected?: number;
  pagesBlank?: number;
  tracks?: number;
  playlists?: number;
}

/** What is written into `backup.json` as `health`, and recomputed for old snapshots. */
export interface LibraryVerdict {
  version: 1;
  level: LibraryLevel;
  files: LibraryFileHealth[];
  tracks?: number;
  playlists?: number;
}

export interface JudgeInput {
  name: string;
  bytes: ArrayBuffer | Uint8Array;
}

export interface JudgeOptions {
  /** Counts the person was looking at, used when the file's own cannot be read. */
  trackCount?: number;
  playlistCount?: number;
  /** false: skip reading counts (a recovery scan that must stay cheap). Default true. */
  readCounts?: boolean;
}

const isPdb = (name: string) => name === LEGACY_MAIN || name === LEGACY_EXT;

/** Count tracks and playlists the way the viewer does. Never throws. */
async function readCounts(bytes: Uint8Array): Promise<{ tracks: number; playlists: number } | null> {
  try {
    // The parser reads `size` and `arrayBuffer()` only; a thin stand-in avoids
    // depending on a File implementation.
    const copy = bytes.slice().buffer as ArrayBuffer;
    const file = { size: copy.byteLength, arrayBuffer: async () => copy } as unknown as File;
    const db = await parseRekordboxDatabaseFromFile(file);
    return { tracks: db.tracks.length, playlists: db.playlists.length };
  } catch {
    return null;
  }
}

function fileLevel(file: LibraryFileHealth): LibraryLevel {
  if (file.bytes === 0) return LEVEL_EMPTY;
  if (isPdb(file.name)) {
    if (file.health !== 'ok') return LEVEL_DOUBTFUL;
    if (file.name === LEGACY_MAIN && file.tracks === 0) return LEVEL_DOUBTFUL;
  }
  return LEVEL_SOUND;
}

/** The library as a whole is as good as its worst file; a library with no main file is partial. */
function overallLevel(files: LibraryFileHealth[]): LibraryLevel {
  const judged = files.filter((f) => isPdb(f.name) || f.name === ONELIBRARY);
  if (judged.length === 0) return LEVEL_EMPTY;
  let level: LibraryLevel = LEVEL_SOUND;
  for (const f of judged) level = Math.min(level, fileLevel(f)) as LibraryLevel;
  const hasMain = judged.some((f) => f.name === LEGACY_MAIN || f.name === ONELIBRARY);
  if (!hasMain) level = Math.min(level, LEVEL_DOUBTFUL) as LibraryLevel;
  return level;
}

/** Judge the library files a snapshot holds, or the live ones. Never throws. */
export async function judgeLibrary(
  inputs: JudgeInput[],
  options: JudgeOptions = {}
): Promise<LibraryVerdict> {
  const files: LibraryFileHealth[] = [];
  for (const input of inputs) {
    const bytes = input.bytes instanceof Uint8Array ? input.bytes : new Uint8Array(input.bytes);
    const record: LibraryFileHealth = { name: input.name, bytes: bytes.byteLength };
    if (isPdb(input.name)) {
      if (bytes.byteLength === 0) {
        record.health = 'unreadable';
      } else {
        const assessment = assessPdb(bytes);
        record.health = assessment.health;
        record.pagesPresent = assessment.pagesPresent;
        record.pagesExpected = assessment.pagesExpected;
        record.pagesBlank = assessment.pagesBlank;
        if (input.name === LEGACY_MAIN && options.readCounts !== false && assessment.health === 'ok') {
          const counts = await readCounts(bytes);
          if (counts) {
            record.tracks = counts.tracks;
            record.playlists = counts.playlists;
          }
        }
      }
    }
    files.push(record);
  }

  // What the person was looking at wins over what the parser found: it is what
  // they will compare against. It is only trusted for a library that is sound.
  const main = files.find((f) => f.name === LEGACY_MAIN);
  if (main && main.health === 'ok' && options.trackCount !== undefined) {
    main.tracks = options.trackCount;
    if (options.playlistCount !== undefined) main.playlists = options.playlistCount;
  }

  const verdict: LibraryVerdict = { version: 1, level: LEVEL_SOUND, files };
  verdict.level = overallLevel(files);
  if (main?.tracks !== undefined) verdict.tracks = main.tracks;
  else if (!main && options.trackCount !== undefined && verdict.level === LEVEL_SOUND) {
    // OneLibrary only: the count on screen is all there is.
    verdict.tracks = options.trackCount;
  }
  if (main?.playlists !== undefined) verdict.playlists = main.playlists;
  else if (!main && options.playlistCount !== undefined && verdict.level === LEVEL_SOUND) {
    verdict.playlists = options.playlistCount;
  }
  return verdict;
}

/** Narrow a manifest's `health` field; anything else is treated as absent. */
export function readRecordedVerdict(value: unknown): LibraryVerdict | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Partial<LibraryVerdict>;
  if (v.version !== 1 || !(v.level === 0 || v.level === 1 || v.level === 2) || !Array.isArray(v.files)) {
    return null;
  }
  const files = v.files.filter(
    (f): f is LibraryFileHealth =>
      typeof f === 'object' && f !== null && typeof f.name === 'string' && typeof f.bytes === 'number'
  );
  if (files.length !== v.files.length) return null;
  return { ...(v as LibraryVerdict), files };
}

/* ------------------------------------------------------------ doubt */

export interface DoubtContext {
  /** Track count of the library being backed up, when the caller knows it. */
  trackCount?: number;
  /** Track count of the last backup known to be sound. */
  baselineTracks?: number;
}

/**
 * The one rule for "is there any reason to distrust this library?". A string
 * means yes, and reads as a clause: "export.pdb is empty (0 bytes)". `null`
 * means no reason was found.
 *
 * Every snapshot is judged by this, whoever asked for it. A doubtful library is
 * still copied (a copy of a damaged file can be evidence) but nothing older is
 * deleted to make room, because the older copies may be the only good ones.
 */
export function doubtAbout(verdict: LibraryVerdict, context: DoubtContext = {}): string | null {
  const byName = (name: string) => verdict.files.find((f) => f.name === name);
  const main = byName(LEGACY_MAIN);
  const ext = byName(LEGACY_EXT);
  const one = byName(ONELIBRARY);

  if (main) {
    if (main.bytes === 0) return 'export.pdb is empty (0 bytes)';
    if (main.health !== 'ok') return `export.pdb looks ${main.health}`;
  } else if (one) {
    // A modern export has OneLibrary and no export.pdb: a whole library, not a
    // partial one. Its bytes say nothing about its health.
    if (one.bytes === 0) return 'exportLibrary.db is empty';
  } else {
    return 'export.pdb is missing, so only a partial library is on the drive';
  }
  // The legacy file is fine, but a present-and-empty OneLibrary is not.
  if (main && one && one.bytes === 0) return 'exportLibrary.db is empty';
  if (ext) {
    if (ext.bytes === 0) return 'exportExt.pdb is empty (0 bytes)';
    if (ext.health !== 'ok') return `exportExt.pdb looks ${ext.health}`;
  }

  const tracks = context.trackCount ?? main?.tracks;
  if (tracks === 0) return 'the library has no tracks';
  const before = context.baselineTracks;
  if (tracks !== undefined && typeof before === 'number' && before > 0 && tracks < before * 0.5) {
    return `the library has ${tracks} tracks where the last backup had ${before}`;
  }
  return null;
}

/* ------------------------------------------------------------ words */

export type Subject = 'backup' | 'drive';

const where = (subject: Subject) => (subject === 'backup' ? 'in this backup' : 'on the drive');

function pdbProblem(file: LibraryFileHealth): string | null {
  if (file.bytes === 0) return 'is empty';
  switch (file.health) {
    case 'ok':
      return file.name === LEGACY_MAIN && file.tracks === 0 ? 'has no tracks in it' : null;
    case 'truncated':
      return file.pagesExpected
        ? `is cut short: ${file.pagesPresent ?? 0} of ${file.pagesExpected} pages`
        : 'is cut short';
    case 'unwritten':
      return `is mostly blank: ${file.pagesBlank ?? 0} of ${file.pagesPresent ?? 0} pages were never written`;
    case 'damaged':
      return 'has damaged pages';
    default:
      return 'cannot be read as a rekordbox library';
  }
}

export interface LibraryWords {
  level: LibraryLevel;
  /** One line for a row: "Library looks complete · 3,180 tracks". */
  headline: string;
  /** Each thing that looks wrong, as a sentence without a full stop. */
  problems: string[];
  /** What cannot be checked, when it matters. */
  caveat: string | null;
}

/** Say, in words a DJ can act on, what library this is. */
export function describeLibrary(verdict: LibraryVerdict, subject: Subject): LibraryWords {
  const w = where(subject);
  const main = verdict.files.find((f) => f.name === LEGACY_MAIN);
  const ext = verdict.files.find((f) => f.name === LEGACY_EXT);
  const one = verdict.files.find((f) => f.name === ONELIBRARY);
  const problems: string[] = [];

  const mainName = one ? 'The library for older players' : 'The library';
  if (main) {
    const p = pdbProblem(main);
    if (p) problems.push(`${mainName} ${w} ${p}`);
  } else if (!one && verdict.files.length > 0) {
    problems.push(`The library ${w} has no export.pdb, so only part of a library is there`);
  }
  if (ext) {
    const p = pdbProblem(ext);
    if (p) problems.push(`The extra library file (exportExt.pdb) ${w} ${p}`);
  }
  if (one && one.bytes === 0) problems.push(`The OneLibrary file ${w} is empty`);
  if (verdict.files.length === 0) problems.push(`There is no library ${w}`);

  const caveat =
    one && one.bytes > 0
      ? 'OneLibrary is encrypted, so only that the file is not empty can be checked here.'
      : null;

  if (problems.length > 0) {
    return { level: verdict.level, headline: problems.join('. '), problems, caveat };
  }
  const count = verdict.tracks !== undefined ? ` · ${verdict.tracks.toLocaleString()} tracks` : '';
  if (!main && one) {
    return {
      level: verdict.level,
      headline: `OneLibrary only: not empty, but its contents cannot be checked here${count}`,
      problems,
      caveat,
    };
  }
  return { level: verdict.level, headline: `Library looks complete${count}`, problems, caveat };
}

/* ------------------------------------------------------------ restore */

export interface RestoreComparison {
  /** True when restoring would leave at least one library file in worse shape. */
  worse: boolean;
  /** True when the backup holds something empty or damaged, whatever the drive has. */
  backupDoubtful: boolean;
  /** Plain-language, for the refusal and for the confirm text. */
  backupWords: LibraryWords;
  liveWords: LibraryWords;
  /** The files that would get worse, by name. */
  worseFiles: string[];
}

/**
 * Compare the library a restore would write with the one it would replace,
 * file by file, because a restore is file by file: an empty export.pdb is a
 * loss even when the backup's OneLibrary is fine.
 *
 * Only files the backup actually writes are compared; a file the drive has and
 * the backup does not is left alone by a restore.
 */
export function compareForRestore(backup: LibraryVerdict, live: LibraryVerdict): RestoreComparison {
  const worseFiles: string[] = [];
  for (const file of backup.files) {
    if (!isPdb(file.name) && file.name !== ONELIBRARY) continue;
    const there = live.files.find((f) => f.name === file.name);
    if (!there) continue; // nothing on the drive to lose
    if (fileLevel(file) < fileLevel(there)) worseFiles.push(file.name);
  }
  return {
    worse: worseFiles.length > 0,
    backupDoubtful: backup.level < LEVEL_SOUND,
    backupWords: describeLibrary(backup, 'backup'),
    liveWords: describeLibrary(live, 'drive'),
    worseFiles,
  };
}
