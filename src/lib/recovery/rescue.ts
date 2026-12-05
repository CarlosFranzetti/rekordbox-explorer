/**
 * "Rescue this drive" — every recovery route, run for the DJ, merged into one answer.
 *
 * The routes already exist and each answers a question a DJ should not have to
 * ask ("is it the pdb, the OneLibrary, the Engine database, or a backup?"). This
 * runs them in order, each isolated so one failing never stops the rest:
 *
 *   1. `attemptRecovery` — every library on the drive (and anything other code
 *      adds to it later), page-scan salvage, this app's own backups, cue points
 *      from the analysis files. Its report is passed through untouched, so
 *      sources and sentences this file has never heard of still reach the screen.
 *   2. Only when that gave no playlists or no tracks: rebuild from the music
 *      files (`rebuild.ts`): tracks from their tags, cue points from USBANLZ.
 *
 * and merges: the richest library supplies the playlists; tracks only the music
 * files know about are added; cue points and beat grids fill gaps and never
 * overwrite what a library already had.
 *
 * The answer is ONE result: the library, its XML, a three-line verdict in
 * everyday words, and a `details` list for the technical trail.
 *
 * Read-only. Nothing here writes anywhere; saving is `rescue-package.ts`.
 */

import type { RekordboxDatabase, Track } from '@/types/rekordbox';
import { attemptRecovery, type RecoveryReport, type RecoverySource } from './index';
import { scanDrive, type RebuildReport, type ScanResult, type TagReader } from './rebuild';
import { defaultTagReader } from './rebuild-tags';
import { normalisePath } from './anlz-files';
import { toRekordboxXml, countEntries } from './xml';

/* --------------------------------------------------------------- progress */

export type RescueStepId = 'copies' | 'cues' | 'music' | 'combine';

/** The steps, in the words a DJ sees while they run. */
export const RESCUE_STEP_LABEL: Record<RescueStepId, string> = {
  copies: 'Looking for copies of your library',
  cues: 'Reading cue points',
  music: 'Reading your music files',
  combine: 'Putting it together',
};

export interface RescueProgress {
  step: RescueStepId;
  label: string;
  /** 0 with `total` 0 while the amount is not known yet. */
  done: number;
  total: number;
}

/* ---------------------------------------------------------------- verdict */

export type Amount = { kind: 'all'; n: number } | { kind: 'some'; n: number; of: number } | { kind: 'none' };

/** "all 6", "some (2 of 3)", "none"; `unit` goes inside the brackets ("some (2 of 6 tracks)"). */
export function amountWords(a: Amount, unit = ''): string {
  if (a.kind === 'all') return `all ${a.n.toLocaleString('en-US')}${unit ? ` ${unit}` : ''}`;
  if (a.kind === 'some') return `some (${a.n.toLocaleString('en-US')} of ${a.of.toLocaleString('en-US')}${unit ? ` ${unit}` : ''})`;
  return 'none';
}

export interface RescueVerdict {
  tracks: Amount;
  playlists: Amount;
  /** Tracks with at least one cue point, out of all tracks. */
  cues: Amount;
  /** Line 1: what came back, e.g. "Tracks: all 6. Playlists: some (2 of 3). Cue points: none." */
  cameBack: string;
  /** Line 2: where it came from, in everyday words. */
  from: string;
  /** Line 3: what did not come back. */
  missing: string;
  /** A quicker fix than importing, when there is one (a complete backup on the drive). */
  tip?: string;
  /** True when anything at all came back. */
  recovered: boolean;
}

export interface RescueResult {
  createdAt: string;
  /** The drive name written into every track's location in the XML. */
  volumeName: string;
  library: RekordboxDatabase | null;
  xml: string | null;
  verdict: RescueVerdict;
  /** The technical trail, one sentence or fact per entry. */
  details: string[];
  /** What `attemptRecovery` said, untouched; null when it could not run. */
  recovery: RecoveryReport | null;
  /** What the rebuild said; null when it was not needed or could not run. */
  rebuild: RebuildReport | null;
}

export interface RescueOptions {
  signal?: AbortSignal;
  onProgress?: (p: RescueProgress) => void;
  /** The tag reader for the music files. Injectable for tests. */
  readTags?: TagReader;
  /** The routes themselves. Injectable so a test can make one fail. */
  routes?: {
    attemptRecovery?: typeof attemptRecovery;
    scanDrive?: typeof scanDrive;
  };
}

/* ------------------------------------------------------------- the seam */

/**
 * SEAM FOR LATER: something that writes a library a player reads directly
 * (a rebuilt export.pdb, say). Writing one is deliberately NOT built here: the
 * format is being researched separately and nothing can be checked without a
 * player. Rescue only ever produces rekordbox XML (see `xml.ts`).
 *
 * The Rescue window renders one extra action per registered writer whose
 * `canWrite` says ok. Nothing is registered.
 */
export interface LibraryWriter {
  id: string;
  /** The button text, in a DJ's words. */
  label: string;
  canWrite(result: RescueResult, root: FileSystemDirectoryHandle | null): Promise<{ ok: boolean; why?: string }>;
  write(
    result: RescueResult,
    root: FileSystemDirectoryHandle,
    opts: { signal?: AbortSignal }
  ): Promise<{ written: string[]; message: string }>;
}

export const LIBRARY_WRITERS: LibraryWriter[] = [];

/* ---------------------------------------------------------------- helpers */

function isAbort(error: unknown): boolean {
  return !!error && typeof error === 'object' && (error as { name?: unknown }).name === 'AbortError';
}

function checkAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DOMException('Stopped.', 'AbortError');
}

const message = (error: unknown) => (error instanceof Error && error.message ? error.message : String(error));

function countPlaylists(db: RekordboxDatabase): number {
  let n = 0;
  const walk = (list: RekordboxDatabase['playlists'], depth: number) => {
    if (depth > 64) return;
    for (const p of list) {
      if (!p.isFolder) n++;
      walk(p.children, depth + 1);
    }
  };
  walk(db.playlists, 0);
  return n;
}

const hasCues = (t: Track) => !!t.cues && t.cues.length > 0;
const hasGrid = (t: Track) => !!t.beatGrid && t.beatGrid.length > 0;

function amount(n: number, of: number): Amount {
  if (n <= 0) return { kind: 'none' };
  if (n >= of) return { kind: 'all', n };
  return { kind: 'some', n, of };
}

const HEALTH_WORD: Record<string, string> = {
  ok: 'complete',
  damaged: 'damaged',
  truncated: 'incomplete',
  unwritten: 'never finished being written',
  unreadable: 'unreadable',
};

/** Where a library came from, said without file names or formats. */
export function describeOrigin(source: Pick<RecoverySource, 'kind' | 'label' | 'path' | 'assessment'>): string {
  switch (source.kind) {
    case 'legacy':
      if (/exportext\.pdb$/i.test(source.path)) return 'the second library file rekordbox keeps on the drive';
      if (/page scan/i.test(source.label)) return 'what could still be read of the damaged library on the drive, read piece by piece';
      return source.assessment?.health === 'ok'
        ? 'the library on the drive itself, which is readable'
        : 'what could still be read of the library on the drive';
    case 'onelibrary':
      return 'the copy of your library that newer players read, which was still on the drive';
    case 'engine':
      return 'a copy of your library made by other DJ software, which was still on the drive';
    case 'backup':
      return /^backup made by this app/i.test(source.label) ? `a ${source.label}` : 'a backup this app made on this drive';
    case 'leftover':
      return 'pieces of your library that a disk check or repair tool left on the drive';
    default:
      return 'an older copy of your library that was still on the drive';
  }
}

/* ------------------------------------------------------------------ merge */

export interface MergeOutcome {
  library: RekordboxDatabase | null;
  /** Tracks only the music files knew about. */
  addedFromMusic: number;
  /** Library tracks given cue points / a beat grid they did not have. */
  cuesFilled: number;
  gridsFilled: number;
}

/**
 * The richest library keeps its playlists and everything it says about a track.
 * The music files add tracks it did not know (matched by path) and fill cue
 * points and beat grids it lacked. Never overwrites.
 */
export function mergeRescue(base: RekordboxDatabase | null | undefined, rebuilt: Track[] | null | undefined): MergeOutcome {
  const music = rebuilt ?? [];
  if (!base) {
    return music.length
      ? { library: { tracks: music.map((t) => ({ ...t })), playlists: [] }, addedFromMusic: music.length, cuesFilled: 0, gridsFilled: 0 }
      : { library: null, addedFromMusic: 0, cuesFilled: 0, gridsFilled: 0 };
  }
  if (music.length === 0) return { library: base, addedFromMusic: 0, cuesFilled: 0, gridsFilled: 0 };

  const tracks = base.tracks.map((t) => ({ ...t }));
  const byPath = new Map<string, Track>();
  for (const t of tracks) if (t.filePath) byPath.set(normalisePath(t.filePath), t);
  let nextId = tracks.reduce((max, t) => (Number.isFinite(t.id) && t.id > max ? t.id : max), 0);
  let addedFromMusic = 0;
  let cuesFilled = 0;
  let gridsFilled = 0;

  for (const found of music) {
    const known = found.filePath ? byPath.get(normalisePath(found.filePath)) : undefined;
    if (known) {
      if (!hasCues(known) && hasCues(found)) {
        known.cues = found.cues;
        cuesFilled++;
      }
      if (!hasGrid(known) && hasGrid(found)) {
        known.beatGrid = found.beatGrid;
        gridsFilled++;
      }
      continue;
    }
    const added = { ...found, id: ++nextId };
    tracks.push(added);
    if (added.filePath) byPath.set(normalisePath(added.filePath), added);
    addedFromMusic++;
  }
  return { library: { tracks, playlists: base.playlists }, addedFromMusic, cuesFilled, gridsFilled };
}

/* ---------------------------------------------------------------- details */

function sourceDetail(s: RecoverySource): string {
  const parts = [`${s.label} (${s.path}): ${HEALTH_WORD[s.assessment?.health] ?? s.assessment?.health ?? 'not assessed'}.`];
  if (s.assessment?.summary) parts.push(s.assessment.summary);
  if ((s.trackCount ?? 0) > 0 || (s.playlistCount ?? 0) > 0) {
    parts.push(`Readable: ${s.trackCount ?? 0} tracks, ${s.playlistCount ?? 0} playlists.`);
  }
  if (s.error) parts.push(`Could not read: ${s.error}`);
  for (const n of s.sidecarNotes ?? []) parts.push(n);
  return parts.join(' ');
}

function rebuildDetail(r: RebuildReport): string[] {
  const out = [
    `Music files: ${r.audioFiles} audio files read, ${r.withTags} with tags; cue points for ${r.withCues}, beat grids for ${r.withGrid}, from ${r.analysisFolders} analysis folders.`,
  ];
  if (r.withGuessedNames > 0) out.push(`${r.withGuessedNames} tracks had no tags, so their names were taken from the file and folder names.`);
  if (r.unmatchedAnalysis.length > 0) out.push(`${r.unmatchedAnalysis.length} analysis folders belong to music that is no longer on the drive.`);
  if (r.failedReads.length > 0) out.push(`${r.failedReads.length} music files could not be read.`);
  for (const w of r.warnings.slice(0, 20)) out.push(w);
  if (r.warnings.length > 20) out.push(`…and ${r.warnings.length - 20} more notes from reading the music files.`);
  return out;
}

/* -------------------------------------------------------------- the run */

/**
 * Run every route against `root` and return one answer. Never throws, except
 * an AbortError when `signal` is aborted.
 */
export async function rescueDrive(root: FileSystemDirectoryHandle, options: RescueOptions = {}): Promise<RescueResult> {
  const { signal, onProgress } = options;
  const recover = options.routes?.attemptRecovery ?? attemptRecovery;
  const scan = options.routes?.scanDrive ?? scanDrive;
  const report = (step: RescueStepId, done = 0, total = 0) =>
    onProgress?.({ step, label: RESCUE_STEP_LABEL[step], done, total });
  const details: string[] = [];
  const volumeName = root.name || 'USB';

  checkAborted(signal);

  // 1. Every library on the drive, and the backups, and their cue points.
  report('copies');
  let recovery: RecoveryReport | null = null;
  try {
    recovery = await recover(root, {
      signal,
      onProgress: (p) => report('cues', p.done, p.total),
    });
  } catch (error) {
    if (isAbort(error) || signal?.aborted) throw new DOMException('Stopped.', 'AbortError');
    details.push(`Searching the drive for copies of the library failed: ${message(error)}`);
  }
  checkAborted(signal);

  const best = recovery?.best;
  const bestLibrary = best?.library ?? null;
  const bestTracks = bestLibrary?.tracks.length ?? 0;
  const bestPlaylists = bestLibrary ? countPlaylists(bestLibrary) : 0;

  // 2. Only when that left playlists or tracks missing: the music files.
  let scanned: ScanResult | null = null;
  if (!bestLibrary || bestTracks === 0 || bestPlaylists === 0) {
    report('music');
    try {
      scanned = await scan(root, {
        readTags: options.readTags ?? defaultTagReader,
        signal,
        onProgress: (p) => {
          if (p.phase === 'analysis') report('cues', p.done, p.total);
          else report('music', p.done, p.total);
        },
      });
    } catch (error) {
      if (isAbort(error) || signal?.aborted) throw new DOMException('Stopped.', 'AbortError');
      details.push(`Reading the music files failed: ${message(error)}`);
    }
  }
  checkAborted(signal);

  // 3. Merge.
  report('combine');
  const merged = mergeRescue(bestLibrary, scanned?.tracks);
  const library = merged.library;

  let xml: string | null = null;
  if (library) {
    try {
      xml = toRekordboxXml(library, { volumeName });
    } catch (error) {
      details.push(`The rescued library could not be written out as a file: ${message(error)}`);
    }
  }

  // ---- the verdict
  const tracksNow = library?.tracks.length ?? 0;
  const playlistsNow = library ? countPlaylists(library) : 0;
  const withCues = library ? library.tracks.filter(hasCues).length : 0;
  const sources = recovery?.sources ?? [];
  const tracksSeen = Math.max(tracksNow, ...sources.map((s) => s.trackCount ?? 0));
  const playlistsSeen = Math.max(playlistsNow, ...sources.map((s) => s.playlistCount ?? 0));

  const verdictTracks = amount(tracksNow, tracksSeen);
  const verdictPlaylists = amount(playlistsNow, playlistsSeen);
  const verdictCues = amount(withCues, tracksNow);
  const cameBack = `Tracks: ${amountWords(verdictTracks)}. Playlists: ${amountWords(verdictPlaylists)}. Cue points: ${amountWords(verdictCues, 'tracks')}.`;

  let from: string;
  if (!library) from = 'Nothing usable was found on the drive.';
  else if (bestLibrary) {
    from = `From ${describeOrigin(best!)}`;
    // Set lists other DJ software left on the stick are added by attemptRecovery
    // to the library but not to the source's own playlist count.
    const fromSetLists = Math.max(0, bestPlaylists - (best!.playlistCount ?? bestPlaylists));
    if (fromSetLists > 0) {
      from += `, plus ${fromSetLists} playlist${fromSetLists === 1 ? '' : 's'} found as set lists other DJ software left on the drive`;
    }
    if (merged.addedFromMusic > 0) {
      from += `, plus ${merged.addedFromMusic} track${merged.addedFromMusic === 1 ? '' : 's'} read from the music files themselves`;
    }
    from += '.';
  } else from = 'From your music files and the cue points saved beside them on the drive. No copy of the library itself could be read.';

  const missing: string[] = [];
  if (!library) {
    missing.push(
      'Nothing came back. Stop using this drive, and keep it as it is: a specialist can sometimes still find the old library on it, and every write risks covering it.'
    );
  } else {
    if (verdictTracks.kind === 'some') {
      const lost = tracksSeen - tracksNow;
      missing.push(`${lost} track${lost === 1 ? '' : 's'} that a damaged copy mentions did not come back.`);
    }
    if (verdictPlaylists.kind === 'none') {
      missing.push(
        bestLibrary
          ? 'No playlists: the copy that survived had none.'
          : 'No playlists: they only ever lived in the library files, and no readable copy was found.'
      );
    } else if (verdictPlaylists.kind === 'some') {
      const lost = playlistsSeen - playlistsNow;
      missing.push(`${lost} playlist${lost === 1 ? '' : 's'} that another copy has did not come back.`);
    }
    if (verdictCues.kind === 'none') missing.push('No cue points: rekordbox will analyse the tracks again.');
    else if (verdictCues.kind === 'some') {
      const lost = tracksNow - withCues;
      missing.push(`${lost} track${lost === 1 ? '' : 's'} came back without cue points.`);
    }
    if (missing.length === 0) missing.push('Nothing this app could find is missing.');
  }

  const tip =
    best?.kind === 'backup'
      ? 'Quickest fix: a complete backup this app made is on the drive. Restoring it from Backups puts the library back for the players directly, with no computer needed.'
      : undefined;

  // ---- the trail
  if (recovery) {
    details.unshift(`Searching the drive: ${recovery.summary}`);
    for (const s of sources) details.push(sourceDetail(s));
    if (sources.length === 0) details.push('No library files were found on the drive.');
    for (const a of recovery.advice) details.push(`Advice: ${a}`);
  }
  if (scanned) details.push(...rebuildDetail(scanned.report));
  else if (bestLibrary && bestTracks > 0 && bestPlaylists > 0) {
    details.push('The music files were not read: the library that came back already had tracks and playlists.');
  }
  if (merged.addedFromMusic > 0) details.push(`${merged.addedFromMusic} tracks found only as music files were added to the library.`);
  if (merged.cuesFilled > 0) details.push(`Cue points read from the music files' analysis were added to ${merged.cuesFilled} tracks that had none.`);
  if (merged.gridsFilled > 0) details.push(`Beat grids read from the music files' analysis were added to ${merged.gridsFilled} tracks that had none.`);
  if (library) {
    details.push(
      `Rescued library: ${tracksNow} tracks, ${playlistsNow} playlists (${countEntries(library.playlists)} entries), cue points on ${withCues} tracks. Drive name in the file: ${volumeName}.`
    );
  }

  return {
    createdAt: new Date().toISOString(),
    volumeName,
    library,
    xml,
    verdict: {
      tracks: verdictTracks,
      playlists: verdictPlaylists,
      cues: verdictCues,
      cameBack,
      from,
      missing: missing.join(' '),
      ...(tip ? { tip } : {}),
      recovered: !!library,
    },
    details,
    recovery,
    rebuild: scanned?.report ?? null,
  };
}
