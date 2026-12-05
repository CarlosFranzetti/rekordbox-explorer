/**
 * Attempt USB recovery.
 *
 * The strategy, learned from an actual casualty rather than invented: **do not
 * try to repair a broken library. Find an intact one.**
 *
 * A rekordbox stick usually carries several databases, written at different
 * times by different software. When a drive is pulled mid-write, whichever file
 * was open loses its unflushed pages while the others are untouched. On the
 * drive this was built for, all three rekordbox databases were 93–96% unwritten
 * and the Engine DJ library — last written four days earlier — was 99.4%
 * intact. All 52 playlists came back from it.
 *
 * So this scans every library it can find, scores each by how much is genuinely
 * readable, and rebuilds from the healthiest. The output is a rekordbox XML,
 * never a hand-built device database — see `xml.ts` for why.
 *
 * Everything here is **read-only**. Recovery never writes to the drive.
 */

import { assessPdb, assessSqlite, describeSidecar, type Assessment } from './assess';
import {
  readEngineLibraryWithCues,
  locateEngineDatabases,
  describeEngineFile,
  describeMissingEngineDb,
  ENGINE_DB_RELPATH,
  type EngineLibrary,
} from './engine';
import { toRekordboxXml, countEntries } from './xml';
import { salvagePdb } from './pdb-salvage';
import { findLeftovers, mergeLeftovers, leftoverSentence, describeWhere } from './leftovers';
import { attachAnalysis, type AttachReport } from './attach-analysis';
import { openAnalysisArchive } from '@/lib/usb/backup';
import { findUsbAnlz } from './anlz-files';
import { recoverSetLists, type SetListOutcome } from './setlists';
import { findLibrariesInVaults } from '@/lib/usb/backup';
import { parseRekordboxDatabaseFromFile } from '@/lib/rekordbox-parser';
import { decrypt, DEFAULT_KEY } from '@/lib/onelibrary/sqlcipher';
import { readOneLibraryImage } from '@/lib/onelibrary/reader';
import type { RekordboxDatabase } from '@/types/rekordbox';

export type SourceKind = 'legacy' | 'onelibrary' | 'engine' | 'backup' | 'leftover';

export interface RecoverySource {
  kind: SourceKind;
  label: string;
  path: string;
  bytes: number;
  assessment: Assessment;
  /** Notes about a sibling `-journal` / `-wal`. */
  sidecarNotes: string[];
  /** Populated when the source could actually be read. */
  library?: RekordboxDatabase;
  trackCount?: number;
  playlistCount?: number;
  /** Why this source could not be read, when it could not. */
  error?: string;
}

export interface RecoveryReport {
  sources: RecoverySource[];
  /** The source with the most recoverable playlists, if any. */
  best?: RecoverySource;
  /** True when at least one source yielded playlists. */
  recovered: boolean;
  /** Ready-to-download rekordbox XML, when something was recovered. */
  xml?: string;
  summary: string;
  /** What the user should do next, in order. */
  advice: string[];
  /** Present only when the drive has PIONEER/USBANLZ and it was read for the best source. */
  analysis?: AttachReport;
}

export interface RecoveryOptions {
  /** Called while analysis files are read, which is the only long step on a big stick. */
  onProgress?: (p: RecoveryProgress) => void;
  signal?: AbortSignal;
}

export interface RecoveryProgress {
  phase: 'analysis';
  done: number;
  total: number;
}

const LEGACY_FILES = [
  { path: ['PIONEER', 'rekordbox', 'export.pdb'], label: 'rekordbox legacy library' },
  { path: ['PIONEER', 'rekordbox', 'EXPORT.PDB'], label: 'rekordbox legacy library' },
  { path: ['PIONEER', 'rekordbox', 'exportExt.pdb'], label: 'rekordbox extension library' },
];
const ONELIBRARY_FILES = [
  { path: ['PIONEER', 'rekordbox', 'exportLibrary.db'], label: 'OneLibrary database' },
];

async function getFile(
  root: FileSystemDirectoryHandle,
  parts: readonly string[]
): Promise<File | null> {
  const names = [...parts];
  const name = names.pop();
  if (!name) return null;
  let dir = root;
  for (const part of names) {
    try {
      dir = await dir.getDirectoryHandle(part, { create: false });
    } catch {
      return null;
    }
  }
  try {
    return await (await dir.getFileHandle(name, { create: false })).getFile();
  } catch {
    return null;
  }
}

async function sidecarNotes(
  root: FileSystemDirectoryHandle,
  parts: readonly string[]
): Promise<string[]> {
  const notes: string[] = [];
  for (const suffix of ['-journal', '-wal']) {
    const sibling = [...parts];
    sibling[sibling.length - 1] += suffix;
    const file = await getFile(root, sibling);
    if (!file) continue;
    const note = describeSidecar(sibling[sibling.length - 1], file.size);
    if (note) notes.push(note);
  }
  return notes;
}

function countPlaylists(db: RekordboxDatabase): number {
  let n = 0;
  const walk = (list: typeof db.playlists) => {
    for (const p of list) {
      if (!p.isFolder) n++;
      walk(p.children);
    }
  };
  walk(db.playlists);
  return n;
}

/**
 * Scan a drive for every library on it and try to read each one.
 *
 * Never throws for a damaged source — a source that cannot be read is reported
 * with its error so the user can see *all* the evidence, which is the point.
 */
/**
 * A second reading of export.pdb that ignores the file's own index.
 *
 * The ordinary reader follows each table's chain of pages from the header, so
 * one damaged link hides every intact page after it. The salvage reader finds
 * pages by scanning instead. It is used only where it brings back MORE — it can
 * also resurrect rows the DJ had deleted, from stale pages, so it is not the
 * default — except for the HISTORY set lists, which the ordinary reader does
 * not read at all and which are added whenever they are found.
 */
function applySalvage(source: RecoverySource, bytes: Uint8Array, fileName: string): void {
  // exportExt.pdb reuses the page-type numbers for different tables.
  if (fileName.toLowerCase() !== 'export.pdb') return;
  let salvage;
  try {
    salvage = salvagePdb(bytes);
  } catch {
    return; // It is written never to throw; if it does, the ordinary reading stands.
  }
  const found = salvage.database;
  const history = found.playlists.filter((p) => p.isFolder && p.name === 'HISTORY');
  const ordinaryLists = found.playlists.filter((p) => !history.includes(p));
  const foundPlaylists = countPlaylists({ tracks: [], playlists: ordinaryLists });
  const hadTracks = source.trackCount ?? 0;
  const hadPlaylists = source.playlistCount ?? 0;

  if (!source.library || foundPlaylists > hadPlaylists || (foundPlaylists === hadPlaylists && found.tracks.length > hadTracks)) {
    if (found.tracks.length === 0 && foundPlaylists === 0 && history.length === 0) return;
    source.library = found;
    source.trackCount = found.tracks.length;
    source.playlistCount = countPlaylists(found);
    source.error = undefined;
    source.label += ' (page scan)';
    source.sidecarNotes.push(
      `Read by scanning every page instead of following the file's index: ${found.tracks.length} tracks and ${foundPlaylists} playlists, ` +
        `against ${hadTracks} and ${hadPlaylists} the ordinary way. Playlists or tracks you had deleted may reappear.`,
      ...salvage.notes
    );
    return;
  }
  if (history.length > 0 && source.library) {
    const known = new Set(source.library.tracks.map((t) => t.id));
    const usable = history.filter((folder) => folder.children.some((p) => p.trackIds.some((id) => known.has(id))));
    if (usable.length > 0) {
      source.library = { ...source.library, playlists: [...source.library.playlists, ...usable] };
      source.playlistCount = countPlaylists(source.library);
      source.sidecarNotes.push(
        `${salvage.historyPlaylists} set list${salvage.historyPlaylists === 1 ? '' : 's'} recorded by the players were found and added under HISTORY.`
      );
    }
  }
}

export async function attemptRecovery(root: FileSystemDirectoryHandle, options: RecoveryOptions = {}): Promise<RecoveryReport> {
  const sources: RecoverySource[] = [];

  // 1. Legacy PDB databases.
  const seenLegacy = new Set<string>();
  for (const { path, label } of LEGACY_FILES) {
    const file = await getFile(root, path);
    if (!file) continue;
    // FAT and exFAT ignore case, so `export.pdb` and `EXPORT.PDB` are the same
    // file there and were being listed as two libraries.
    const sameFile = `${path.join('/').toLowerCase()}:${file.size}:${file.lastModified}`;
    if (seenLegacy.has(sameFile)) continue;
    seenLegacy.add(sameFile);
    const bytes = new Uint8Array(await file.arrayBuffer());
    const source: RecoverySource = {
      kind: 'legacy',
      label,
      path: path.join('/'),
      bytes: file.size,
      assessment: assessPdb(bytes),
      sidecarNotes: await sidecarNotes(root, path),
    };
    try {
      const db = await parseRekordboxDatabaseFromFile(file);
      source.library = db;
      source.trackCount = db.tracks.length;
      source.playlistCount = countPlaylists(db);
    } catch (err) {
      source.error = err instanceof Error ? err.message : 'Could not be parsed.';
    }
    applySalvage(source, bytes, path[path.length - 1]);
    sources.push(source);
  }

  // 2. OneLibrary — decrypt, then walk whatever survived.
  for (const { path, label } of ONELIBRARY_FILES) {
    const file = await getFile(root, path);
    if (!file) continue;
    const encrypted = new Uint8Array(await file.arrayBuffer());
    const source: RecoverySource = {
      kind: 'onelibrary',
      label,
      path: path.join('/'),
      bytes: file.size,
      assessment: {
        health: 'unreadable',
        completeness: 0,
        pagesPresent: 0,
        pagesExpected: 0,
        pagesBlank: 0,
        summary: 'Not yet assessed.',
        detail: [],
      },
      sidecarNotes: await sidecarNotes(root, path),
    };
    try {
      const image = await decrypt(encrypted, DEFAULT_KEY);
      // Assess the *decrypted* image: encryption hides blank pages entirely.
      source.assessment = assessSqlite(image);
      const db = readOneLibraryImage(image);
      source.library = db;
      source.trackCount = db.tracks.length;
      source.playlistCount = countPlaylists(db);
    } catch (err) {
      source.error = err instanceof Error ? err.message : 'Could not be read.';
    }
    sources.push(source);
  }

  // 3. Engine DJ — the one that saved the drive this was written for. Looked for
  // in `Engine Library/Database2/m.db` and the older `Engine Library/m.db`, in
  // any letter case; if both are there the better reading is kept.
  {
    const found = await locateEngineDatabases(root);
    let chosen: RecoverySource | undefined;
    const others: string[] = [];
    const score = (s: RecoverySource) => [s.playlistCount ?? -1, s.trackCount ?? -1];
    for (const candidate of found.candidates) {
      const bytes = new Uint8Array(await candidate.file.arrayBuffer());
      const shown = candidate.path.join('/');
      const source: RecoverySource = {
        kind: 'engine',
        label: 'Engine DJ library',
        path: shown,
        bytes: candidate.file.size,
        assessment: assessSqlite(bytes),
        sidecarNotes: await sidecarNotes(root, candidate.path),
      };
      if (candidate.file.size === 0) {
        source.error = describeEngineFile(shown, 0, 'the file is empty, so nothing was ever saved in it.');
      } else {
        try {
          // With cue points where they can be read. Failing to read them costs
          // only the cues; the playlists come back either way.
          const db: EngineLibrary = await readEngineLibraryWithCues(bytes);
          source.library = db;
          source.trackCount = db.tracks.length;
          source.playlistCount = countPlaylists(db);
          if (db.notes) source.sidecarNotes.push(...db.notes);
          if (db.problem) source.error = describeEngineFile(shown, candidate.file.size, db.problem);
        } catch (err) {
          const why = err instanceof Error ? err.message : 'Could not be read.';
          source.error = describeEngineFile(shown, candidate.file.size, why);
        }
      }
      if (!chosen) {
        chosen = source;
        continue;
      }
      const [pa, ta] = score(chosen);
      const [pb, tb] = score(source);
      const [winner, loser] = pb > pa || (pb === pa && tb > ta) ? [source, chosen] : [chosen, source];
      others.push(
        loser.library
          ? `${loser.path} was also read: ${loser.playlistCount} playlists, ${loser.trackCount} tracks. It had less, so this copy was used.`
          : `${loser.path} was also found but not used: ${loser.error ?? 'it could not be read'}`
      );
      chosen = winner;
    }
    if (chosen) {
      chosen.sidecarNotes.push(...others);
      sources.push(chosen);
    } else if (found.folder) {
      // The folder is there and no database in it: say so rather than saying nothing.
      sources.push({
        kind: 'engine',
        label: 'Engine DJ library',
        path: found.folder,
        bytes: 0,
        assessment: {
          health: 'unreadable',
          completeness: 0,
          pagesPresent: 0,
          pagesExpected: 0,
          pagesBlank: 0,
          summary: 'No database file was found in the Engine folder.',
          detail: [],
        },
        sidecarNotes: [],
        error: describeMissingEngineDb(found.folder, found.listing),
      });
    }
  }

  // 4. Backups this app made, in its two folders on the same drive. A verified
  // copy from last week is a complete library — every playlist, exactly as it
  // was — and it used to sit unmentioned while recovery reported failure.
  // Reading them needs no write access, so this works wherever the drive opens.
  try {
    const vault = await findLibrariesInVaults(root);
    // The newest few are enough: older ones only matter if these are damaged
    // too, and each one is a whole library to parse.
    for (const snapshot of vault.slice(0, 4)) {
      const file = await snapshot.getFile('export.pdb');
      if (!file) continue;
      const bytes = new Uint8Array(await file.arrayBuffer());
      const when = new Date(snapshot.createdAt);
      const day = Number.isNaN(when.getTime()) ? snapshot.id : when.toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
      const source: RecoverySource = {
        kind: 'backup',
        label: `backup made by this app on ${day}`,
        path: `RBXPLORER_BACKUPS/${snapshot.id}/export.pdb`,
        bytes: file.size,
        assessment: assessPdb(bytes),
        sidecarNotes: [
          'This copy was checked against its checksum when it was read. It can also be put back on the drive from Backups, which restores it for the players directly.',
        ],
      };
      try {
        const db = await parseRekordboxDatabaseFromFile(file);
        if (db.tracks.length === 0) continue; // A backup of an already-broken library helps nobody.
        source.library = db;
        source.trackCount = db.tracks.length;
        source.playlistCount = countPlaylists(db);
      } catch {
        continue;
      }
      sources.push(source);
    }
  } catch {
    // No vaults, or they cannot be read. Recovery carries on without them.
  }

  // Rank by playlists recovered, then tracks. Playlists are what cannot be
  // rebuilt by re-scanning a folder of audio; tracks can.
  const usable = sources.filter((s) => (s.playlistCount ?? 0) > 0 || (s.trackCount ?? 0) > 0);
  usable.sort(
    (a, b) => (b.playlistCount ?? 0) - (a.playlistCount ?? 0) || (b.trackCount ?? 0) - (a.trackCount ?? 0)
  );
  let best = usable[0];

  // 5. Pieces a disk check or a carving tool left in FOUND.000, LOST.DIR and the like. Used the
  // way the page scan is: only for rows the chosen library lacks, labelled as coming from there.
  // Only a library in export.pdb's own numbering can take them (track ids mean something else in
  // OneLibrary and Engine). Nothing here may make recovery fail.
  let leftoverText = '';
  try {
    const search = await findLeftovers(root, { signal: options.signal });
    if (search.pieces.length > 0) {
      const pdbNumbering = !best || best.kind === 'legacy' || best.kind === 'backup';
      const merged = mergeLeftovers(pdbNumbering ? best?.library : undefined, search.pieces);
      if (!pdbNumbering) {
        best!.sidecarNotes.push(
          'Pieces of a rekordbox library were also found in files a disk check left on the drive, but they were not mixed into this library, which came from another program.'
        );
      } else if (merged.addedTracks > 0 || merged.addedPlaylists > 0) {
        const where = describeWhere(search.pieces).where;
        leftoverText = leftoverSentence(merged, search.pieces);
        const notes = [...merged.notes, ...search.notes];
        if (best) {
          best.library = merged.db;
          best.trackCount = merged.db.tracks.length;
          best.playlistCount = countPlaylists(merged.db);
          best.sidecarNotes.push(...notes);
        } else {
          const source: RecoverySource = {
            kind: 'leftover',
            label: `pieces left in ${where}`,
            path: search.pieces.map((p) => p.path).slice(0, 3).join(', '),
            bytes: search.pieces.reduce((n, p) => n + p.bytes, 0),
            assessment: {
              health: 'damaged',
              completeness: 0,
              pagesPresent: search.pieces.reduce((n, p) => n + p.strong, 0),
              pagesExpected: 0,
              pagesBlank: 0,
              summary: 'Only pieces of a library were found, not a whole one.',
              detail: [],
            },
            sidecarNotes: notes,
            library: merged.db,
            trackCount: merged.db.tracks.length,
            playlistCount: countPlaylists(merged.db),
          };
          sources.push(source);
          best = source;
        }
      }
    }
  } catch {
    // Leftovers are a bonus. Recovery stands without them.
  }

  // export.pdb and OneLibrary carry no cues; they sit in USBANLZ beside them.
  // Only the winning library is read against it (thousands of small files), and
  // nothing in here may make recovery fail: on any error the library stays as it was.
  let analysis: AttachReport | undefined;
  if (best?.library) {
    try {
      if (await findUsbAnlz(root)) {
        const attached = await attachAnalysis(root, best.library, {
          signal: options.signal,
          onProgress: (p) => options.onProgress?.({ phase: 'analysis', ...p }),
        });
        best.library = attached.db;
        analysis = attached.report;
      }
    } catch {
      best.sidecarNotes.push('The analysis files on the drive could not be read, so cue points were not added.');
    }
  }

  // Nothing from the drive's own analysis files (the folder is gone, or none of
  // it matched): a backup made by this app may carry a cue-point archive. Used
  // ONLY then - an older archive must never overrule what the drive says now.
  let archiveUsed: { createdAt: string; cues: number; grids: number } | undefined;
  if (best?.library && !(analysis && (analysis.tracksGivenCues > 0 || analysis.tracksGivenGrid > 0))) {
    try {
      const archive = await openAnalysisArchive(root);
      if (archive) {
        const attached = await attachAnalysis(archive.root, best.library, { signal: options.signal });
        if (attached.report.tracksGivenCues > 0 || attached.report.tracksGivenGrid > 0) {
          best.library = attached.db;
          archiveUsed = {
            createdAt: archive.createdAt,
            cues: attached.report.tracksGivenCues,
            grids: attached.report.tracksGivenGrid,
          };
        }
      }
    } catch {
      // The archive is a bonus; recovery stands without it.
    }
  }

  // Playlists other software left on the stick as plain files (.m3u, Serato crates, ...), added
  // under their own folder; the library's own playlists are never touched. See setlists.ts.
  let setLists: SetListOutcome | undefined;
  if (best?.library && best.library.tracks.length > 0) {
    try {
      setLists = await recoverSetLists(root, best.library, { signal: options.signal });
      if (setLists) {
        best.library = setLists.db;
        best.sidecarNotes.push(...setLists.notes);
      }
    } catch {
      if (options.signal?.aborted) throw new DOMException('Stopped.', 'AbortError');
    }
  }

  const advice: string[] = [];
  let summary: string;

  if (!sources.length) {
    summary = 'No rekordbox or Engine library was found on this drive.';
    advice.push('Check you selected the drive itself rather than a folder inside it.');
  } else if (!best) {
    summary = 'A library was found on this drive, but none of them could be read.';
    advice.push(
      'Stop writing to this drive. Take a full disk image before anything else — the previous ' +
        'working database may still exist in unallocated space, and every write risks overwriting it.'
    );
    advice.push('If your computer still has this collection in rekordbox, re-exporting is the fastest fix.');
  } else {
    const entries = countEntries(best.library!.playlists);
    summary =
      `Recovered ${best.playlistCount} playlist${best.playlistCount === 1 ? '' : 's'} ` +
      `and ${best.trackCount} tracks from the ${best.label}.`;
    if (leftoverText) summary += ` ${leftoverText}`;
    advice.push(
      'Download the rekordbox XML below, then in rekordbox open Preferences → Advanced → Database → ' +
        'rekordbox xml, set it as the imported library, and drag the playlists across from the ' +
        '"rekordbox xml" tree.'
    );
    advice.push(
      'Do not re-export to this drive until you have the playlists back — writing to it can overwrite ' +
        'what is left of the damaged database.'
    );
    // rekordbox's own FAQ (onelibrary-7, "How can I ensure the tracks and
    // playlists…"): 7.3.0 and later begins updating a device automatically
    // when it is connected, and keeps what was there in DeviceLibBackupPreMerge.
    advice.push(
      'Before connecting this drive to rekordbox, copy its PIONEER/rekordbox folder somewhere safe. rekordbox 7.3 and ' +
        'later starts updating a drive the moment it is connected. If that has already happened on a computer, rekordbox ' +
        'kept the previous library files there, in a folder named DeviceLibBackupPreMerge inside its Pioneer/rekordbox6 ' +
        'application-data folder — those files can be given to “Recover a damaged library”.'
    );
    if (entries === 0) {
      advice.push('The playlists recovered are empty, so only the track list is usable.');
    }
    if (best.kind === 'backup') {
      advice.unshift(
        'Quickest: open Backups and restore this backup. That puts the library back on the drive for the players, with no computer needed. It works in Chrome or Edge on a computer; the current files are saved first.'
      );
    }
    // Say whether the cue points came too. They are what a DJ asks about first,
    // and silence would be read as "yes".
    const tracks = best.library?.tracks ?? [];
    const withCues = tracks.filter((t) => t.cues && t.cues.length > 0).length;
    const withGrid = tracks.filter((t) => t.beatGrid && t.beatGrid.length > 0).length;
    const fromDrive = analysis?.tracksGivenCues ?? 0;
    if (archiveUsed) {
      const day = archiveUsed.createdAt.slice(0, 10);
      summary +=
        archiveUsed.cues > 0
          ? ` The analysis files on the drive gave no cue points, so cue points for ${archiveUsed.cues} of ${tracks.length} tracks were read from the cue-point archive in the backup of ${day} and are in the file. They are as they were on that day; anything set since is not there.`
          : ` The analysis files on the drive gave nothing, and the cue-point archive in the backup of ${day} had no cue points set, but beat grids for ${archiveUsed.grids} of ${tracks.length} tracks were read from it and are in the file.`;
    } else if (fromDrive > 0 && fromDrive === withCues) {
      summary += ` Cue points for ${withCues} of ${tracks.length} tracks were read from the analysis files on the drive and are in the file.`;
    } else if (fromDrive > 0) {
      summary += ` Cue points came back for ${withCues} of ${tracks.length} tracks and are in the file; ${fromDrive} of them were read from the analysis files on the drive.`;
    } else if (withCues > 0) {
      summary += ` Cue points came back for ${withCues} of them and are in the file.`;
    } else if (analysis && (analysis.tracksGivenGrid > 0 || withGrid > 0)) {
      summary += ` The analysis files on the drive had no cue points set, but beat grids for ${withGrid} of ${tracks.length} tracks were read from them and are in the file.`;
    } else if (analysis) {
      summary += ' The analysis files on the drive did not match any of these tracks, so the file has no cue points or beat grids; rekordbox will analyse the tracks again.';
    } else {
      summary += ' Cue points and beat grids are not in this copy of the library, so the file has none; rekordbox will analyse the tracks again.';
    }
    if (setLists) summary += ` ${setLists.sentence[0].toUpperCase()}${setLists.sentence.slice(1)}`;
  }

  const xml = best?.library
    ? toRekordboxXml(best.library, { volumeName: root.name || 'USB' })
    : undefined;

  return { sources, best, recovered: Boolean(best), xml, summary, advice, ...(analysis ? { analysis } : {}) };
}

export { assessPdb, assessSqlite, describeSidecar } from './assess';
export { readEngineLibrary, ENGINE_DB_RELPATH } from './engine';
export { toRekordboxXml, countEntries } from './xml';
export type { Assessment } from './assess';
export { attachAnalysis } from './attach-analysis';
export type { AttachReport } from './attach-analysis';
