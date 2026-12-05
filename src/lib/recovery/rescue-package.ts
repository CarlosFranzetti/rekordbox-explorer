/**
 * The rescue, as files a DJ can keep: on the drive, or in one zip.
 *
 * A package is always the same set of files:
 *
 *   library.xml     the rescued library (rekordbox XML, see `xml.ts`)
 *   WHAT-TO-DO.txt  how to get it back onto a stick, for someone who has never
 *                   imported a file (CRLF, so Notepad shows it right)
 *   report.txt      the technical trail
 *   rescue.json     what this app needs to open the rescue again: the verdict,
 *                   the library, and the SHA-256 of every other file
 *
 * and, in the zip only, `damaged-library/<name>` — the library files exactly as
 * they were on the drive, when they fit under `DAMAGED_FILES_CAP`, so the zip
 * stands on its own.
 *
 * On the drive the package goes in `RBXPLORER_BACKUPS/RESCUE_<timestamp>/`,
 * inside the backup folder this app already writes, after a verified backup of
 * the current (damaged) library files is made with `createBackup` (label
 * "Before rescue"). Every file is read back and SHA-256 compared, like backups;
 * a package that does not verify is removed again.
 *
 * Nothing here writes a library a player reads (see `LibraryWriter` in
 * `rescue.ts`), and nothing here touches PIONEER/rekordbox except through
 * `createBackup`, which only reads it.
 */

import type { Playlist, RekordboxDatabase, Track, TrackCue, TrackTempo } from '@/types/rekordbox';
import { createZip, readStoredZip } from '@/lib/zip';
import { APP_NAME, APP_VERSION } from '@/lib/version';
import {
  UsbAccessError,
  describeDriveError,
  getDirectory,
  readFileBytes,
  removeEntry,
  sha256Hex,
  timestampSlug,
  writeFileBytes,
  classifyDriveError,
} from '@/lib/usb/fs';
import {
  DATABASE_DIR,
  DATABASE_FILES,
  PRIMARY_VAULT_PATH,
  RESCUE_FOLDER_PREFIX,
  createBackup,
  writeRecoveryNote,
} from '@/lib/usb/backup';
import { amountWords, type Amount, type RescueResult, type RescueVerdict } from './rescue';

export { RESCUE_FOLDER_PREFIX };
export const RESCUE_ZIP_PREFIX = 'rekordbox-rescue-';
export const RESCUE_MANIFEST = 'rescue.json';
export const RESCUE_FORMAT = 'rbxplorer-rescue';
export const RESCUE_FORMAT_VERSION = 1;
export const LIBRARY_XML = 'library.xml';
export const WHAT_TO_DO = 'WHAT-TO-DO.txt';
export const REPORT = 'report.txt';
export const DAMAGED_DIR = 'damaged-library';
/** The damaged library files go in the zip only up to this many bytes in all. */
export const DAMAGED_FILES_CAP = 64 * 1024 * 1024;
/** A rescue zip bigger than this is not read (it is the library and a few text files). */
export const RESCUE_ZIP_MAX_BYTES = 512 * 1024 * 1024;

const CRLF = '\r\n';
const MB = (bytes: number) => `${Math.round(bytes / (1024 * 1024))} MB`;

/** What a package holds, whether it came from a rescue just run or from a zip. */
export interface RescueContent {
  createdAt: string;
  volumeName: string;
  verdict: RescueVerdict;
  details: string[];
  library: RekordboxDatabase | null;
  xml: string | null;
}

export function contentFromResult(result: RescueResult): RescueContent {
  return {
    createdAt: result.createdAt,
    volumeName: result.volumeName,
    verdict: result.verdict,
    details: result.details,
    library: result.library,
    xml: result.xml,
  };
}

export interface RescueManifest {
  format: typeof RESCUE_FORMAT;
  formatVersion: number;
  appVersion: string;
  createdAt: string;
  volumeName: string;
  verdict: RescueVerdict;
  details: string[];
  /** Every other file in the package, with its checksum. */
  files: { name: string; size: number; sha256: string }[];
  library: RekordboxDatabase | null;
  /** The backup made of the drive's library files just before the rescue was saved there. */
  beforeRescueBackup?: string;
}

/* -------------------------------------------------------------- the texts */

function day(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
}

function verdictLines(v: RescueVerdict): string[] {
  return [
    `  Tracks:      ${amountWords(v.tracks)}`,
    `  Playlists:   ${amountWords(v.playlists)}`,
    `  Cue points:  ${amountWords(v.cues, 'tracks')}`,
    '',
    `  ${v.from}`,
    `  ${v.missing}`,
  ];
}

/**
 * WHAT-TO-DO.txt. Plain text, CRLF, under one screen. No promise that anything
 * works on a player: nothing here has been checked on one.
 */
export function buildWhatToDo(content: Pick<RescueContent, 'createdAt' | 'verdict'>, opts: { damagedIncluded?: boolean } = {}): string {
  const v = content.verdict;
  const lines = [
    'WHAT TO DO WITH THIS RESCUE',
    `Made by ${APP_NAME} on ${day(content.createdAt)}.`,
    '',
    'WHAT CAME BACK',
    ...verdictLines(v),
    '',
  ];
  if (v.recovered) {
    lines.push(
      'library.xml is your rescued library. Your music is not in it: the music',
      'files stay where they are, on the USB drive.',
      '',
      'GET IT BACK ONTO A USB STICK (rekordbox on a computer)',
      ' 1. Plug in the USB drive that has your music on it.',
      ' 2. In rekordbox open Preferences > Advanced > Database. Under',
      '    "rekordbox xml", next to Imported Library, click Browse and pick',
      '    library.xml.',
      ' 3. In Preferences > View, tick "rekordbox xml" so it shows in the',
      '    tree on the left.',
      ' 4. Open "rekordbox xml" in that tree. Right-click a playlist and choose',
      '    Import Playlist, or drag tracks into Collection.',
      ' 5. Export to your USB stick the way you normally do.',
      '',
      'TRACKS MARKED "FILE MISSING"',
      'rekordbox is looking for the music on a drive with another name. Open',
      `${APP_NAME}, choose "Point an XML at a new drive" (Moved your music?),`,
      'give it library.xml and where the music is now, then import the new file.',
      '',
      'CUE POINTS',
      'Cue points and beat grids are in library.xml in the format rekordbox',
      'documents, but this app has not checked that rekordbox reads them back.',
      'Look at a few tracks before you play out.',
      ''
    );
  } else {
    lines.push(
      'Nothing could be rescued. Stop using the drive and keep it as it is:',
      'every write risks covering what is left of the old library.',
      ''
    );
  }
  if (v.tip) lines.push(v.tip, '');
  lines.push(
    'OTHER FILES HERE',
    ' report.txt   - the technical details of what was found.',
    ` rescue.json  - lets ${APP_NAME} open this rescue again.`
  );
  if (opts.damagedIncluded) lines.push(` ${DAMAGED_DIR}/ - the library files as they were on the drive.`);
  return lines.join(CRLF) + CRLF;
}

export function buildReportText(content: RescueContent, extra: string[] = []): string {
  const lines = [
    `${APP_NAME} ${APP_VERSION} - rescue report`,
    `Made: ${content.createdAt}`,
    `Drive name: ${content.volumeName}`,
    '',
    ...verdictLines(content.verdict).map((l) => l.trimStart()),
    ...(content.verdict.tip ? ['', content.verdict.tip] : []),
    '',
    'DETAILS',
    ...content.details.map((d) => `- ${d}`),
    ...extra.map((d) => `- ${d}`),
  ];
  return lines.join(CRLF) + CRLF;
}

/* ------------------------------------------------------------ the entries */

interface Entry {
  path: string;
  data: Uint8Array;
}

const encode = (s: string) => new TextEncoder().encode(s);

async function packageEntries(
  content: RescueContent,
  opts: { damaged?: Entry[]; extraDetails?: string[]; beforeRescueBackup?: string }
): Promise<Entry[]> {
  const damaged = opts.damaged ?? [];
  const entries: Entry[] = [];
  if (content.xml) entries.push({ path: LIBRARY_XML, data: encode(content.xml) });
  entries.push({ path: WHAT_TO_DO, data: encode(buildWhatToDo(content, { damagedIncluded: damaged.length > 0 })) });
  entries.push({ path: REPORT, data: encode(buildReportText(content, opts.extraDetails)) });
  entries.push(...damaged.map((d) => ({ path: `${DAMAGED_DIR}/${d.path}`, data: d.data })));

  const manifest: RescueManifest = {
    format: RESCUE_FORMAT,
    formatVersion: RESCUE_FORMAT_VERSION,
    appVersion: APP_VERSION,
    createdAt: content.createdAt,
    volumeName: content.volumeName,
    verdict: content.verdict,
    details: [...content.details, ...(opts.extraDetails ?? [])],
    files: await Promise.all(entries.map(async (e) => ({ name: e.path, size: e.data.length, sha256: await sha256Hex(e.data) }))),
    library: content.library,
    ...(opts.beforeRescueBackup ? { beforeRescueBackup: opts.beforeRescueBackup } : {}),
  };
  entries.push({ path: RESCUE_MANIFEST, data: encode(JSON.stringify(manifest)) });
  return entries;
}

/* -------------------------------------------------------------- the zip */

/**
 * The library files on the drive, as they are, for the zip. Never throws; files
 * that do not fit under the cap together are left out and named.
 */
export async function collectDamagedFiles(
  root: FileSystemDirectoryHandle | null
): Promise<{ files: Entry[]; leftOut: string[] }> {
  const files: Entry[] = [];
  const leftOut: string[] = [];
  if (!root) return { files, leftOut };
  let total = 0;
  try {
    const dir = await getDirectory(root, DATABASE_DIR);
    if (!dir) return { files, leftOut };
    for (const name of DATABASE_FILES) {
      let bytes: ArrayBuffer | null = null;
      try {
        bytes = await readFileBytes(dir, name);
      } catch {
        continue;
      }
      if (!bytes) continue;
      if (total + bytes.byteLength > DAMAGED_FILES_CAP) {
        leftOut.push(name);
        continue;
      }
      total += bytes.byteLength;
      files.push({ path: name, data: new Uint8Array(bytes) });
    }
  } catch {
    // A drive that cannot be read gives a zip without them; the rescue stands.
  }
  return { files, leftOut };
}

export function rescueZipName(createdAt: string): string {
  const d = new Date(createdAt);
  const stamp = Number.isNaN(d.getTime()) ? 'undated' : timestampSlug(d).slice(0, 19);
  return `${RESCUE_ZIP_PREFIX}${stamp}.zip`;
}

/** The whole rescue in one stored-only zip, with the damaged files when they fit. */
export async function buildRescueZip(
  content: RescueContent,
  damaged: { files: Entry[]; leftOut: string[] } = { files: [], leftOut: [] }
): Promise<{ bytes: Uint8Array; name: string; damagedIncluded: string[]; damagedLeftOut: string[] }> {
  const extra: string[] = [];
  if (damaged.files.length > 0) {
    extra.push(`The library files as they were on the drive are in ${DAMAGED_DIR}/: ${damaged.files.map((f) => f.path).join(', ')}.`);
  }
  if (damaged.leftOut.length > 0) {
    extra.push(
      `Left out of this zip because together they are larger than ${MB(DAMAGED_FILES_CAP)}: ${damaged.leftOut.join(', ')}. They are still on the drive.`
    );
  }
  const entries = await packageEntries(content, { damaged: damaged.files, extraDetails: extra });
  const when = new Date(content.createdAt);
  return {
    bytes: createZip(entries.map((e) => ({ ...e, modified: Number.isNaN(when.getTime()) ? undefined : when }))),
    name: rescueZipName(content.createdAt),
    damagedIncluded: damaged.files.map((f) => f.path),
    damagedLeftOut: damaged.leftOut,
  };
}

/* ------------------------------------------------------------ the drive */

export interface SavedRescue {
  /** Drive path of the package folder, e.g. `RBXPLORER_BACKUPS/RESCUE_2026-...`. */
  folder: string;
  files: string[];
  /** The backup of the drive's library made first, when one could be made. */
  backupId: string | null;
  /** One sentence on that backup, for the screen. */
  backupNote: string;
}

async function uniqueFolderName(vault: FileSystemDirectoryHandle, base: string): Promise<string> {
  const taken = new Set<string>();
  try {
    for await (const [name] of (vault as unknown as { entries(): AsyncIterable<[string, unknown]> }).entries()) taken.add(name);
  } catch {
    // Listing failed: the create below will say why.
  }
  if (!taken.has(base)) return base;
  for (let n = 2; n < 100; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
  throw new UsbAccessError('Could not find a free name for the rescue folder.');
}

/**
 * Save the package to the drive. The caller has already asked for write
 * permission (on the click). Throws a `UsbAccessError` whose message says what
 * happened and what state the drive is in; a package that did not verify has
 * been removed by then.
 */
export async function saveRescueToDrive(
  root: FileSystemDirectoryHandle,
  content: RescueContent,
  opts: { backup?: boolean } = {}
): Promise<SavedRescue> {
  // 1. Keep what is on the drive now. A doubtful library is still copied (that
  // is `createBackup`'s own rule), and nothing older is rotated out.
  let backupId: string | null = null;
  let backupNote = '';
  if (opts.backup !== false) {
    const dbDir = await getDirectory(root, DATABASE_DIR).catch(() => null);
    if (!dbDir) {
      backupNote = 'There were no library files on the drive to back up first.';
    } else {
      try {
        const made = await createBackup(root, { reason: 'manual', label: 'Before rescue' });
        backupId = made.set.id;
        backupNote = `The library files that were on the drive were backed up first, as they were (backup ${made.set.id}).`;
      } catch (error) {
        if (classifyDriveError(error) === 'unplugged') {
          throw new UsbAccessError(`Nothing was saved. ${describeDriveError(error)}`, error);
        }
        backupNote = `The library files on the drive could not be backed up first (${error instanceof Error ? error.message : String(error)}). Nothing on the drive was deleted.`;
      }
    }
  }

  // 2. The package, written, read back and compared.
  const entries = await packageEntries(content, {
    extraDetails: backupNote ? [backupNote] : [],
    beforeRescueBackup: backupId ?? undefined,
  });
  let vault: FileSystemDirectoryHandle | null = null;
  let name = '';
  try {
    vault = await getDirectory(root, PRIMARY_VAULT_PATH, { create: true });
    if (!vault) throw new UsbAccessError('The backup folder could not be made on the drive.');
    name = await uniqueFolderName(vault, `${RESCUE_FOLDER_PREFIX}${timestampSlug(new Date(content.createdAt))}`);
    const dir = await getDirectory(vault, [name], { create: true });
    if (!dir) throw new UsbAccessError('The rescue folder could not be made on the drive.');
    for (const e of entries) await writeFileBytes(dir, e.path, e.data);
    for (const e of entries) {
      const back = await readFileBytes(dir, e.path);
      if (!back || back.byteLength !== e.data.length || (await sha256Hex(back)) !== (await sha256Hex(e.data))) {
        throw new UsbAccessError(`"${e.path}" did not read back the same as it was written.`);
      }
    }
  } catch (error) {
    if (vault && name) {
      try {
        await removeEntry(vault, name, { recursive: true });
      } catch {
        // Nothing more can be done; a folder with no rescue.json is never read as one.
      }
    }
    const why = classifyDriveError(error) === 'other' ? (error instanceof Error ? error.message : String(error)) : describeDriveError(error);
    throw new UsbAccessError(
      `The rescue could not be saved on the drive, and the unfinished folder was removed. Your library files on the drive were not changed. ${why} Download the rescue as a zip instead.`,
      error
    );
  }

  await writeRecoveryNote(root);
  return {
    folder: `${PRIMARY_VAULT_PATH.join('/')}/${name}`,
    files: entries.map((e) => e.path),
    backupId,
    backupNote,
  };
}

/* ------------------------------------------------------ reading a zip back */

/** `ok` with `content`, or not with a `reason` in a sentence. One shape, so callers need no narrowing. */
export interface RescueZipRead {
  ok: boolean;
  reason: string;
  content: RescueContent | null;
  manifest: RescueManifest | null;
}

const refuse = (reason: string): RescueZipRead => ({ ok: false, reason, content: null, manifest: null });

const NOT_OURS =
  'This zip was not made by the rescue in this app, so it cannot be opened here. Nothing was changed. Pick the file named rekordbox-rescue-… that the rescue saved.';
const DAMAGED =
  'This rescue zip is damaged: part of it does not match the checksum it was saved with, so it was not opened. Nothing was changed. If the rescue was also saved on the drive, the copy in RBXPLORER_BACKUPS is another way in.';

const MAX_TRACKS = 1_000_000;
const MAX_PLAYLISTS = 200_000;

const str = (v: unknown) => (typeof v === 'string' ? v : '');
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

function reviveCues(v: unknown): TrackCue[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out: TrackCue[] = [];
  for (const c of v.slice(0, 1000)) {
    if (!c || typeof c !== 'object') continue;
    const o = c as Record<string, unknown>;
    const cue: TrackCue = { kind: o.kind === 'hot' ? 'hot' : 'memory', timeMs: num(o.timeMs) };
    if (typeof o.hotCueNumber === 'number') cue.hotCueNumber = num(o.hotCueNumber);
    if (typeof o.loopEndMs === 'number') cue.loopEndMs = num(o.loopEndMs);
    if (Array.isArray(o.rgb) && o.rgb.length === 3) cue.rgb = [num(o.rgb[0]), num(o.rgb[1]), num(o.rgb[2])];
    if (typeof o.comment === 'string') cue.comment = o.comment;
    out.push(cue);
  }
  return out.length ? out : undefined;
}

function reviveGrid(v: unknown): TrackTempo[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out: TrackTempo[] = [];
  for (const g of v.slice(0, 100_000)) {
    if (!g || typeof g !== 'object') continue;
    const o = g as Record<string, unknown>;
    const beat = num(o.beatInBar);
    out.push({ timeMs: num(o.timeMs), bpm: num(o.bpm), beatInBar: (beat >= 1 && beat <= 4 ? beat : 1) as 1 | 2 | 3 | 4 });
  }
  return out.length ? out : undefined;
}

function reviveTrack(v: unknown): Track | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const date = new Date(str(o.dateAdded) || 0);
  const t: Track = {
    id: num(o.id),
    title: str(o.title),
    artist: str(o.artist),
    album: str(o.album),
    genre: str(o.genre),
    duration: num(o.duration),
    bpm: num(o.bpm),
    key: str(o.key),
    rating: num(o.rating),
    bitrate: num(o.bitrate),
    filePath: str(o.filePath),
    dateAdded: Number.isNaN(date.getTime()) ? new Date(0) : date,
  };
  if (typeof o.label === 'string') t.label = o.label;
  if (typeof o.year === 'number') t.year = num(o.year);
  const cues = reviveCues(o.cues);
  if (cues) t.cues = cues;
  const grid = reviveGrid(o.beatGrid);
  if (grid) t.beatGrid = grid;
  return t;
}

function revivePlaylists(v: unknown, depth: number, budget: { left: number }): Playlist[] {
  if (!Array.isArray(v) || depth > 64) return [];
  const out: Playlist[] = [];
  for (const p of v) {
    if (budget.left-- <= 0) break;
    if (!p || typeof p !== 'object') continue;
    const o = p as Record<string, unknown>;
    out.push({
      id: num(o.id),
      name: str(o.name),
      parentId: typeof o.parentId === 'number' ? o.parentId : null,
      isFolder: o.isFolder === true,
      children: revivePlaylists(o.children, depth + 1, budget),
      trackIds: Array.isArray(o.trackIds) ? o.trackIds.filter((id): id is number => typeof id === 'number') : [],
    });
  }
  return out;
}

function reviveLibrary(v: unknown): RekordboxDatabase | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  if (!Array.isArray(o.tracks) || !Array.isArray(o.playlists)) return null;
  const tracks = o.tracks
    .slice(0, MAX_TRACKS)
    .map(reviveTrack)
    .filter((t): t is Track => !!t);
  return { tracks, playlists: revivePlaylists(o.playlists, 0, { left: MAX_PLAYLISTS }) };
}

function isAmount(v: unknown): v is Amount {
  if (!v || typeof v !== 'object') return false;
  const k = (v as { kind?: unknown }).kind;
  return k === 'all' || k === 'some' || k === 'none';
}

function reviveVerdict(v: unknown): RescueVerdict | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  if (!isAmount(o.tracks) || !isAmount(o.playlists) || !isAmount(o.cues)) return null;
  return {
    tracks: o.tracks,
    playlists: o.playlists,
    cues: o.cues,
    cameBack: str(o.cameBack),
    from: str(o.from),
    missing: str(o.missing),
    ...(typeof o.tip === 'string' ? { tip: o.tip } : {}),
    recovered: o.recovered === true,
  };
}

/**
 * Open a rescue zip. Never throws: a zip that is not one of ours, is damaged,
 * or was compressed again says so in `reason`.
 */
export async function readRescueZip(bytes: Uint8Array): Promise<RescueZipRead> {
  try {
    if (bytes.length > RESCUE_ZIP_MAX_BYTES) {
      return refuse(`This file is larger than ${MB(RESCUE_ZIP_MAX_BYTES)}, far bigger than a rescue zip. ${NOT_OURS}`);
    }
    const { entries, problems } = readStoredZip(bytes);
    if (problems.some((p) => /compressed/.test(p))) {
      return refuse(
          'This zip has been packed again with compression (some computers do that when a zip is re-zipped), and this app only reads the zip exactly as the rescue saved it. Nothing was changed. Use the original rekordbox-rescue zip, or unzip this one and import library.xml in rekordbox directly.'
      );
    }
    const manifestEntry = entries.find((e) => e.path === RESCUE_MANIFEST);
    if (!manifestEntry) {
      if (entries.length === 0 && problems.length > 0) {
        return refuse(problems.some((p) => /checksum|early|past the end|no data/.test(p)) ? DAMAGED : `This is not a zip file, or it was cut short. ${NOT_OURS}`);
      }
      return refuse(problems.length > 0 ? DAMAGED : NOT_OURS);
    }
    let raw: unknown;
    try {
      raw = JSON.parse(new TextDecoder().decode(manifestEntry.data));
    } catch {
      return refuse(DAMAGED);
    }
    const m = raw as Partial<RescueManifest> | null;
    if (!m || typeof m !== 'object' || m.format !== RESCUE_FORMAT) return refuse(NOT_OURS);
    if (typeof m.formatVersion !== 'number' || m.formatVersion > RESCUE_FORMAT_VERSION) {
      return refuse('This rescue zip was made by a newer version of this app. Reload the page to get the newest version, then try again. Nothing was changed.');
    }
    if (problems.length > 0) return refuse(DAMAGED);
    const verdict = reviveVerdict(m.verdict);
    if (!verdict || !Array.isArray(m.files)) return refuse(DAMAGED);

    // Every file the manifest lists must be there and match, byte for byte.
    for (const f of m.files.slice(0, 1000)) {
      const name = str((f as { name?: unknown })?.name);
      const entry = entries.find((e) => e.path === name);
      if (!entry || entry.data.length !== num((f as { size?: unknown }).size) || (await sha256Hex(entry.data)) !== str((f as { sha256?: unknown }).sha256)) {
        return refuse(DAMAGED);
      }
    }

    const xmlEntry = entries.find((e) => e.path === LIBRARY_XML);
    const library = reviveLibrary(m.library);
    const content: RescueContent = {
      createdAt: str(m.createdAt),
      volumeName: str(m.volumeName) || 'USB',
      verdict,
      details: Array.isArray(m.details) ? m.details.filter((d): d is string => typeof d === 'string').slice(0, 5000) : [],
      library,
      xml: xmlEntry ? new TextDecoder().decode(xmlEntry.data) : null,
    };
    return { ok: true, reason: '', content, manifest: { ...(m as RescueManifest), library } };
  } catch {
    return refuse(DAMAGED);
  }
}
