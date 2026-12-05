/**
 * On-USB backup vaults.
 *
 * DESIGN RULES (the reason this file exists at all)
 *
 *  1. Two vaults, two directory trees. Every snapshot is written to BOTH
 *     `/RBXPLORER_BACKUPS` and `/PIONEER/rekordbox/RBXPLORER_SAFETY`. Deleting
 *     or corrupting one folder cannot take the history with it.
 *
 *  2. Nothing is trusted until it is read back. Every copied file is re-read
 *     from the drive and SHA-256'd against the source. A snapshot that fails
 *     verification is not counted, and a write that depends on it is aborted.
 *
 *  3. The manifest is a convenience, never a dependency. Listing works by
 *     scanning directories, so a lost or corrupt `manifest.json` costs you
 *     nothing. Each snapshot self-describes via its own `backup.json`.
 *
 *  4. Rotation deletes only after a successful new snapshot exists, and never
 *     drops the last surviving copy of anything.
 *
 *  5. A restore verifies its source first, snapshots what is on the drive now,
 *     reads every restored file back, and puts the previous files back if that
 *     read-back fails. A damaged backup never overwrites a good library.
 *
 *  6. What a snapshot holds (format 2): the library for older players
 *     (`export.pdb`, `exportExt.pdb`) and the library for newer players,
 *     OneLibrary (`exportLibrary.db` with its `-wal` and `-shm` when present).
 *     The OneLibrary files are captured, verified and restored as ONE SET (see
 *     `restoreBackup` for why). Format-1 snapshots hold the two .pdb files only
 *     and still list, verify and restore exactly as before.
 *
 * Everything this module writes lives in the two vault folders, the recovery
 * note at the drive root, and - on an explicit Restore - the library files in
 * PIONEER/rekordbox. It deletes only inside the two vault folders, plus the two
 * things a restore must: the half-written library file a failed restore had
 * itself just created, and the live `exportLibrary.db-wal` / `-shm` that a
 * restored OneLibrary must not inherit (only after they were snapshotted).
 */

import { APP_VERSION, BACKUP_FORMAT_VERSION } from '@/lib/version';
import {
  UsbAccessError,
  classifyDriveError,
  DRIVE_GONE_MESSAGE,
  describeDriveError,
  getDirectory,
  isDriveReachable,
  listDirectoryNames,
  readFileBytes,
  readTextFile,
  removeEntry,
  sha256Hex,
  timestampSlug,
  writeFileBytes,
  writeTextFile,
} from './fs';
import { RECOVERY_NOTE_FILENAME, buildRecoveryNote } from './recovery-note';
import {
  compareForRestore,
  doubtAbout,
  describeLibrary,
  judgeLibrary,
  readRecordedVerdict,
  type LibraryVerdict,
  type RestoreComparison,
} from './library-health';

import {
  ANALYSIS_ARCHIVE_NAME,
  collectAnalysis,
  readStoredZip,
  type AnalysisProgress,
} from './analysis';
import { createVirtualRoot } from '@/lib/virtual-fs';

export const DATABASE_DIR = ['PIONEER', 'rekordbox'];

/** The library for older players. */
export const LEGACY_FILES = ['export.pdb', 'exportExt.pdb'] as const;

/**
 * OneLibrary, the library for newer players (OPUS-QUAD, XDJ-AZ, OMNIS-DUO,
 * CDJ-3000X). It is SQLite, and SQLite in WAL mode keeps committed data in
 * `-wal` until it is folded into the main file, so the three belong together.
 */
export const ONELIBRARY_DB = 'exportLibrary.db';
export const ONELIBRARY_WAL = 'exportLibrary.db-wal';
export const ONELIBRARY_SHM = 'exportLibrary.db-shm';
export const ONELIBRARY_FILES = [ONELIBRARY_DB, ONELIBRARY_WAL, ONELIBRARY_SHM] as const;

/**
 * THE ALLOW-LIST: every file name a snapshot may hold, and so the only names a
 * restore will ever write (or, for the -wal/-shm, remove). Order matters: it is
 * the order files are captured and restored in, database before its journal.
 * Extending it is a decision to let Restore touch one more thing on a drive;
 * do it explicitly, here, and update the documents CLAUDE.md lists.
 */
export const DATABASE_FILES = [...LEGACY_FILES, ...ONELIBRARY_FILES] as const;

export const PRIMARY_VAULT_PATH = ['RBXPLORER_BACKUPS'];
export const MIRROR_VAULT_PATH = ['PIONEER', 'rekordbox', 'RBXPLORER_SAFETY'];

export const VAULTS = [
  { id: 'primary' as const, path: PRIMARY_VAULT_PATH, label: 'Primary (drive root)' },
  { id: 'mirror' as const, path: MIRROR_VAULT_PATH, label: 'Mirror (inside PIONEER)' },
];

export type VaultId = (typeof VAULTS)[number]['id'];

/**
 * How many backup sets are kept per drive before the oldest is pruned.
 *
 * Every set is stored twice — once in each vault — so ten sets is twenty copies
 * of `export.pdb` on the drive. A typical library is a few MB, so that is
 * comfortably affordable; a very large one on a nearly-full drive is the case
 * to watch, which is why the limit stays adjustable.
 */
export const DEFAULT_BACKUP_LIMIT = 10;
export const MIN_BACKUP_LIMIT = 3;
export const MAX_BACKUP_LIMIT = 20;

const SET_MANIFEST_FILE = 'backup.json';
/** Folders in the primary vault that hold a rescue package, not a snapshot. */
export const RESCUE_FOLDER_PREFIX = 'RESCUE_';
const VAULT_INDEX_FILE = 'manifest.json';

/**
 * `pre-write` is made by the playlist editor (`commit.ts`) before every write;
 * the viewer on `main` never makes one, but must still list and restore it.
 */
export type BackupReason = 'manual' | 'pre-write' | 'pre-restore' | 'first-open';

export const BACKUP_REASON_LABEL: Record<BackupReason, string> = {
  manual: 'Backed up by hand',
  'pre-write': 'Before a playlist write (editor build)',
  'pre-restore': 'Saved before a restore',
  'first-open': 'Automatic, when the drive was opened',
};

export interface BackupFileRecord {
  name: string;
  size: number;
  sha256: string;
}

/**
 * What happened to the cue-point archive of one snapshot. Absent when nobody
 * asked for one, and from every snapshot made before it existed.
 */
export interface AnalysisRecord {
  captured: boolean;
  /** Why nothing was kept, in words for the person. Set when `captured` is false. */
  reason?: string;
  /** Set when `captured`: always `analysis.zip`. */
  file?: string;
  size?: number;
  sha256?: string;
  /** Tracks whose beat grid (ANLZ0000.DAT) is in the archive. */
  tracks?: number;
  /** Cue sections (PCO2) kept from the .EXT files. */
  cueSections?: number;
}

/** Keep only a well-formed `analysis` record; a malformed one is dropped, not fatal. */
function cleanAnalysis(value: unknown): AnalysisRecord | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const a = value as Partial<AnalysisRecord>;
  if (a.captured === true) {
    // The file name is ours alone; never a path read from a manifest.
    if (a.file !== ANALYSIS_ARCHIVE_NAME || typeof a.size !== 'number' || typeof a.sha256 !== 'string') {
      return undefined;
    }
    return {
      captured: true,
      file: a.file,
      size: a.size,
      sha256: a.sha256,
      tracks: typeof a.tracks === 'number' ? a.tracks : undefined,
      cueSections: typeof a.cueSections === 'number' ? a.cueSections : undefined,
    };
  }
  return {
    captured: false,
    reason: typeof a.reason === 'string' ? a.reason : 'Cue points and beat grids were not kept.',
  };
}

export interface BackupSet {
  id: string;
  createdAt: string;
  reason: BackupReason;
  label?: string;
  /** Only names on the allow-list; only these are ever restored. */
  files: BackupFileRecord[];
  stats?: { tracks?: number; playlists?: number };
  appVersion: string;
  /** 1: export.pdb / exportExt.pdb only. 2: may also hold the OneLibrary set. */
  formatVersion: number;
  /**
   * What the library in this snapshot looked like when it was copied: per file,
   * its size, `assessPdb` health and counts. Optional and additive - snapshots
   * made before it existed have none, and get a verdict computed from their
   * files when one is needed (`snapshotVerdict`). Readers that do not know it
   * ignore it.
   */
  health?: LibraryVerdict;
  /**
   * The cue-point archive (`analysis.zip`, see `analysis.ts`). Deliberately NOT
   * in `files`: nothing in `files` is anything but a library file, so no code
   * path can restore the archive onto a drive by accident. Optional and
   * additive; the two vaults' manifests may differ here when the archive
   * verified in only one of them.
   */
  analysis?: AnalysisRecord;
}

export interface StoredBackup extends BackupSet {
  /** Which vaults actually hold a readable copy of this snapshot. */
  vaults: VaultId[];
}

export interface BackupHealth {
  /** Snapshots present and readable in at least one vault. */
  sets: StoredBackup[];
  /** Snapshots that exist in only one vault — still usable, worth flagging. */
  singleCopyIds: string[];
  /** Problems worth surfacing but not worth blocking on. */
  warnings: string[];
}

function isDatabaseFileName(name: unknown): name is (typeof DATABASE_FILES)[number] {
  return typeof name === 'string' && (DATABASE_FILES as readonly string[]).includes(name);
}

/** Snapshot ids are folder names we generated; refuse anything that is a path. */
function assertSafeId(id: string): void {
  if (!id || id === '.' || id === '..' || /[\\/]/.test(id)) {
    throw new UsbAccessError(`"${id}" is not a backup name`);
  }
}

function isBackupSet(value: unknown): value is BackupSet {
  if (typeof value !== 'object' || value === null) return false;
  const set = value as Partial<BackupSet>;
  if (
    !(
      typeof set.id === 'string' &&
      typeof set.createdAt === 'string' &&
      Array.isArray(set.files) &&
      set.files.length > 0 &&
      set.files.every(
        (f) =>
          // Only allow-listed library files are ever backed up or restored. A
          // manifest naming anything else is not one of ours, and restoring from
          // it could overwrite an unrelated file in PIONEER/rekordbox.
          isDatabaseFileName(f?.name) &&
          typeof f?.size === 'number' &&
          typeof f?.sha256 === 'string'
      )
    )
  ) {
    return false;
  }
  const names = set.files.map((f) => f.name);
  if (new Set(names).size !== names.length) return false;
  // A -wal or -shm without its database is not a library: restoring one would
  // leave a journal with nothing to apply to.
  if (
    (names.includes(ONELIBRARY_WAL) || names.includes(ONELIBRARY_SHM)) &&
    !names.includes(ONELIBRARY_DB)
  ) {
    return false;
  }
  return true;
}

/** What a snapshot holds, in the two groups a DJ thinks in. */
export function snapshotContents(set: Pick<BackupSet, 'files'>): { older: boolean; newer: boolean } {
  const names = set.files.map((f) => f.name);
  return {
    older: names.some((n) => (LEGACY_FILES as readonly string[]).includes(n)),
    newer: names.includes(ONELIBRARY_DB),
  };
}

export const OLDER_PLAYERS_LABEL = 'Library for older players';
export const NEWER_PLAYERS_LABEL = 'Library for newer players (OneLibrary)';

/* ------------------------------------------------------------------ reading */

async function readVaultSets(
  root: FileSystemDirectoryHandle,
  vaultPath: string[]
): Promise<{ sets: BackupSet[]; warnings: string[] }> {
  const warnings: string[] = [];
  const vault = await getDirectory(root, vaultPath);
  if (!vault) return { sets: [], warnings };

  const sets: BackupSet[] = [];
  for (const entry of await listDirectoryNames(vault)) {
    if (entry.kind !== 'directory') continue;
    // A rescue package (`recovery/rescue-package.ts`) lives beside the snapshots
    // and is not one: no backup.json, never listed, never rotated or restored.
    if (entry.name.startsWith(RESCUE_FOLDER_PREFIX)) continue;

    const setDir = await getDirectory(vault, [entry.name]);
    if (!setDir) continue;

    const raw = await readTextFile(setDir, SET_MANIFEST_FILE);
    if (raw === null) {
      warnings.push(`Snapshot "${entry.name}" has no ${SET_MANIFEST_FILE} and was skipped.`);
      continue;
    }

    try {
      const parsed: unknown = JSON.parse(raw);
      if (!isBackupSet(parsed)) {
        warnings.push(`Snapshot "${entry.name}" has an unreadable manifest.`);
        continue;
      }
      const health = readRecordedVerdict((parsed as { health?: unknown }).health);
      const set: BackupSet = { ...parsed, id: entry.name };
      if (health) set.health = health;
      else delete set.health;
      const analysis = cleanAnalysis((parsed as { analysis?: unknown }).analysis);
      if (analysis) set.analysis = analysis;
      else delete set.analysis;
      sets.push(set);
    } catch {
      warnings.push(`Snapshot "${entry.name}" has a corrupt manifest.`);
    }
  }

  return { sets, warnings };
}

/** Enumerate every snapshot on the drive, merging both vaults. */
export async function listBackups(root: FileSystemDirectoryHandle): Promise<BackupHealth> {
  const merged = new Map<string, StoredBackup>();
  const warnings: string[] = [];

  for (const vault of VAULTS) {
    const { sets, warnings: vaultWarnings } = await readVaultSets(root, vault.path);
    warnings.push(...vaultWarnings.map((w) => `${vault.label}: ${w}`));

    for (const set of sets) {
      const existing = merged.get(set.id);
      if (existing) {
        existing.vaults.push(vault.id);
        // The archive may have verified in one vault only; that one's record is the true one.
        if (set.analysis?.captured && !existing.analysis?.captured) existing.analysis = set.analysis;
      } else {
        merged.set(set.id, { ...set, vaults: [vault.id] });
      }
    }
  }

  const sets = [...merged.values()].sort((a, b) => b.id.localeCompare(a.id));
  // "No backups" and "the drive is gone" both look like empty vaults. Tell them
  // apart, or an unplugged stick reads as "this drive has no safety net".
  if (sets.length === 0 && !(await isDriveReachable(root))) {
    throw new UsbAccessError(DRIVE_GONE_MESSAGE);
  }
  return {
    sets,
    singleCopyIds: sets.filter((s) => s.vaults.length < VAULTS.length).map((s) => s.id),
    warnings,
  };
}

/** Read one file out of a snapshot, preferring the vault that verifies. */
export async function readBackupFile(
  root: FileSystemDirectoryHandle,
  setId: string,
  fileName: string,
  expected?: BackupFileRecord
): Promise<ArrayBuffer | null> {
  assertSafeId(setId);
  for (const vault of VAULTS) {
    const dir = await getDirectory(root, [...vault.path, setId]);
    if (!dir) continue;
    const bytes = await readFileBytes(dir, fileName);
    if (!bytes) continue;
    if (!expected) return bytes;
    if (bytes.byteLength === expected.size && (await sha256Hex(bytes)) === expected.sha256) {
      return bytes;
    }
  }
  return null;
}

export interface VerificationReport {
  ok: boolean;
  checked: { vault: VaultId; file: string; ok: boolean; detail?: string }[];
}

/** Re-hash every file of a snapshot in every vault that claims to hold it. */
export async function verifyBackup(
  root: FileSystemDirectoryHandle,
  set: StoredBackup
): Promise<VerificationReport> {
  const checked: VerificationReport['checked'] = [];

  for (const vaultId of set.vaults) {
    const vault = VAULTS.find((v) => v.id === vaultId)!;
    const dir = await getDirectory(root, [...vault.path, set.id]);
    if (!dir) {
      checked.push({ vault: vaultId, file: '(folder)', ok: false, detail: 'folder missing' });
      continue;
    }

    for (const record of set.files) {
      const bytes = await readFileBytes(dir, record.name);
      if (!bytes) {
        checked.push({ vault: vaultId, file: record.name, ok: false, detail: 'file missing' });
        continue;
      }
      if (bytes.byteLength !== record.size) {
        checked.push({
          vault: vaultId,
          file: record.name,
          ok: false,
          detail: `size ${bytes.byteLength}, expected ${record.size}`,
        });
        continue;
      }
      const hash = await sha256Hex(bytes);
      checked.push({
        vault: vaultId,
        file: record.name,
        ok: hash === record.sha256,
        detail: hash === record.sha256 ? undefined : 'checksum mismatch',
      });
    }
  }

  // A snapshot is usable if every file verifies in at least one vault.
  const ok = set.files.every((record) =>
    checked.some((c) => c.file === record.name && c.ok)
  );
  return { ok, checked };
}

/**
 * Guarantee a snapshot folder name nobody is using yet. Timestamps carry
 * milliseconds, so this only ever fires on genuinely simultaneous writes.
 */
async function uniqueBackupId(
  root: FileSystemDirectoryHandle,
  candidate: string
): Promise<string> {
  const taken = new Set((await listBackups(root)).sets.map((s) => s.id));
  if (!taken.has(candidate)) return candidate;
  for (let suffix = 2; suffix < 100; suffix++) {
    const next = `${candidate}-${suffix}`;
    if (!taken.has(next)) return next;
  }
  throw new UsbAccessError('Could not allocate a unique backup name');
}

/* ------------------------------------------------------------------ writing */

export interface CreateBackupOptions {
  reason: BackupReason;
  label?: string;
  stats?: { tracks?: number; playlists?: number };
  limit?: number;
  /**
   * false: keep every older snapshot, however many there are. Rotation is also
   * switched off by the library itself looking doubtful (see `doubtAbout`),
   * whoever asked for the snapshot; this only adds a reason to keep everything.
   */
  prune?: boolean;
  /**
   * Also keep cue points and beat grids (`analysis.zip`, see `analysis.ts`).
   * Reads every analysis file on the drive, so it is slow on a big stick, and it
   * can never fail the library backup: whatever goes wrong is said in
   * `analysis.reason` and the library copy stands.
   */
  analysis?: boolean;
  signal?: AbortSignal;
  onAnalysisProgress?: (progress: AnalysisProgress) => void;
}

export interface CreateBackupResult {
  set: StoredBackup;
  /** Vaults that received a fully verified copy. */
  verifiedVaults: VaultId[];
  warnings: string[];
  prunedIds: string[];
  /** What the library that was copied looked like. */
  verdict: LibraryVerdict;
  /**
   * Why nothing was rotated out, as a clause ("export.pdb is empty (0 bytes)"),
   * or null when the library looked fine. A doubtful copy is still saved; it is
   * evidence, and the person asked for it.
   */
  doubt: string | null;
  /** How many older snapshots were on the drive, all of which are still there when `doubt` is set. */
  keptOlder: number;
  /** What happened to the cue-point archive; absent when it was not asked for. */
  analysis?: AnalysisRecord;
}

/**
 * The newest track count worth comparing a new library against: the newest
 * snapshot whose library was sound. A damaged snapshot's count says nothing
 * about how big the library should be.
 */
export function baselineTracks(sets: StoredBackup[]): number | undefined {
  for (const set of sets) {
    if (set.health) {
      if (set.health.level !== 2) continue;
      const tracks = set.health.tracks ?? set.stats?.tracks;
      if (typeof tracks === 'number') return tracks;
    } else if (typeof set.stats?.tracks === 'number') {
      return set.stats.tracks;
    }
  }
  return undefined;
}

/** Raised instead of making a snapshot that could only be kept by deleting good ones. */
export class BackupRefusedError extends UsbAccessError {
  constructor(message: string, readonly doubt: string) {
    super(message);
    this.name = 'BackupRefusedError';
  }
}

/** Remove a half-written snapshot folder from one vault. Never throws. */
async function discardPartial(
  root: FileSystemDirectoryHandle,
  vaultPath: string[],
  id: string
): Promise<void> {
  try {
    const vaultDir = await getDirectory(root, vaultPath);
    if (vaultDir) await removeEntry(vaultDir, id, { recursive: true });
  } catch {
    // Nothing more can be done; listing ignores a folder with no backup.json.
  }
}

/**
 * Snapshot the live database into both vaults and verify every byte.
 *
 * Throws when no vault ends up holding a verified copy - nothing on the drive
 * outside the vault folders is changed in that case, and any unfinished
 * snapshot folder is removed again.
 */
export async function createBackup(
  root: FileSystemDirectoryHandle,
  options: CreateBackupOptions
): Promise<CreateBackupResult> {
  const dbDir = await getDirectory(root, DATABASE_DIR);
  if (!dbDir) {
    if (!(await isDriveReachable(root))) throw new UsbAccessError(DRIVE_GONE_MESSAGE);
    throw new UsbAccessError('Could not find PIONEER/rekordbox on this drive');
  }

  // Gather the live files and their hashes first.
  const sources: { name: string; bytes: ArrayBuffer; record: BackupFileRecord }[] = [];
  try {
    for (const name of DATABASE_FILES) {
      const bytes = await readFileBytes(dbDir, name);
      if (!bytes) continue;
      sources.push({
        name,
        bytes,
        record: { name, size: bytes.byteLength, sha256: await sha256Hex(bytes) },
      });
    }
  } catch (error) {
    throw new UsbAccessError(
      `Could not read the library to back it up. ${describeDriveError(error)}`,
      error
    );
  }

  if (sources.length === 0) {
    throw new UsbAccessError('No rekordbox database found to back up');
  }

  // Is this library worth trusting? Asked of EVERY snapshot, whoever wanted it.
  const existing = (await listBackups(root)).sets;
  const verdict = await judgeLibrary(sources, {
    trackCount: options.stats?.tracks,
    playlistCount: options.stats?.playlists,
  });
  const doubt = doubtAbout(verdict, {
    trackCount: options.stats?.tracks,
    baselineTracks: baselineTracks(existing),
  });
  // At the ceiling a doubtful library has nowhere to go but on top of the
  // history, and rotating would delete good copies to make room for it.
  // (The snapshot taken before a restore is exempt: it must always be made.)
  if (
    doubt &&
    (options.reason === 'manual' || options.reason === 'first-open') &&
    existing.length >= MAX_BACKUP_LIMIT
  ) {
    throw new BackupRefusedError(
      `No backup was made. ${describeLibrary(verdict, 'drive').headline || doubt}, and the drive already holds ${existing.length} backups, which is the most it keeps. Making another would mean deleting one, and the older ones may be the only good copies. Nothing was changed or deleted. Open the list below, look at which backups are good, and delete one you do not need.`,
      doubt
    );
  }

  // Cue points and beat grids, when asked for. Collected before anything is
  // written, and `collectAnalysis` never throws: a failure here is a sentence
  // in the result, never a failed library backup.
  let archive: { zip: Uint8Array; record: AnalysisRecord } | null = null;
  let analysisRecord: AnalysisRecord | undefined;
  if (options.analysis) {
    const collected = await collectAnalysis(root, {
      signal: options.signal,
      onProgress: options.onAnalysisProgress,
    });
    if (collected.status === 'captured') {
      archive = {
        zip: collected.zip,
        record: {
          captured: true,
          file: ANALYSIS_ARCHIVE_NAME,
          size: collected.zip.byteLength,
          sha256: await sha256Hex(collected.zip),
          tracks: collected.stats.datFiles,
          cueSections: collected.stats.cueSections,
        },
      };
    } else {
      analysisRecord = { captured: false, reason: collected.reason };
    }
  }

  const createdAt = new Date();
  const id = await uniqueBackupId(root, `${timestampSlug(createdAt)}_${options.reason}`);

  const set: BackupSet = {
    id,
    createdAt: createdAt.toISOString(),
    reason: options.reason,
    label: options.label,
    files: sources.map((s) => s.record),
    // What was on screen when the backup was asked for. Not a fact about the
    // file: `health` is. Anything that reads these counts must look at `health`
    // first (`baselineTracks` does, and so does the Backups list).
    stats: options.stats,
    appVersion: APP_VERSION,
    formatVersion: BACKUP_FORMAT_VERSION,
    health: verdict,
    ...(analysisRecord ? { analysis: analysisRecord } : {}),
  };

  const warnings: string[] = [];
  const verifiedVaults: VaultId[] = [];
  let archiveVaults = 0;
  let archiveFailure = '';
  let firstFailure: unknown = null;

  for (const vault of VAULTS) {
    try {
      const setDir = await getDirectory(root, [...vault.path, id], { create: true });
      if (!setDir) throw new UsbAccessError('vault folder unavailable');

      for (const source of sources) {
        await writeFileBytes(setDir, source.name, source.bytes);
      }
      await writeTextFile(setDir, SET_MANIFEST_FILE, JSON.stringify(set, null, 2));

      // Read back and prove it matches before counting this vault.
      let allMatch = true;
      for (const source of sources) {
        const written = await readFileBytes(setDir, source.name);
        if (
          !written ||
          written.byteLength !== source.record.size ||
          (await sha256Hex(written)) !== source.record.sha256
        ) {
          allMatch = false;
          warnings.push(`${vault.label}: "${source.name}" did not verify after writing.`);
          break;
        }
      }

      if (allMatch) {
        verifiedVaults.push(vault.id);
        // The library copy in this vault now stands on its own. The archive is
        // written after it, verified the same way, and removed again if it does
        // not verify; the manifest is rewritten only once it has.
        if (archive) {
          try {
            await writeFileBytes(setDir, ANALYSIS_ARCHIVE_NAME, archive.zip);
            const back = await readFileBytes(setDir, ANALYSIS_ARCHIVE_NAME);
            if (
              !back ||
              back.byteLength !== archive.record.size ||
              (await sha256Hex(back)) !== archive.record.sha256
            ) {
              throw new UsbAccessError('it did not verify after writing');
            }
            await writeTextFile(
              setDir,
              SET_MANIFEST_FILE,
              JSON.stringify({ ...set, analysis: archive.record }, null, 2)
            );
            archiveVaults++;
          } catch (error) {
            archiveFailure =
              classifyDriveError(error) === 'other'
                ? error instanceof Error
                  ? error.message
                  : String(error)
                : describeDriveError(error);
            try {
              await removeEntry(setDir, ANALYSIS_ARCHIVE_NAME);
            } catch {
              // A leftover file no manifest names is never read as an archive.
            }
            try {
              await writeTextFile(setDir, SET_MANIFEST_FILE, JSON.stringify(set, null, 2));
            } catch {
              // The manifest written before the archive is still in place.
            }
          }
        }
      } else {
        // A copy that failed verification must not sit in the vault looking real.
        await discardPartial(root, vault.path, id);
      }
    } catch (error) {
      firstFailure ??= error;
      await discardPartial(root, vault.path, id);
      const kind = classifyDriveError(error);
      warnings.push(
        `${vault.label}: backup failed - ${
          kind === 'other'
            ? error instanceof Error
              ? error.message
              : String(error)
            : describeDriveError(error)
        }`
      );
      // A drive that has vanished will not answer the second vault either.
      if (kind === 'unplugged') break;
    }
  }

  if (verifiedVaults.length === 0) {
    const reason =
      firstFailure && classifyDriveError(firstFailure) !== 'other'
        ? describeDriveError(firstFailure)
        : warnings.join(' ');
    throw new UsbAccessError(
      `Backup failed in every location, so nothing was changed. ${reason}`.trim(),
      firstFailure ?? undefined
    );
  }

  if (verifiedVaults.length < VAULTS.length) {
    warnings.push(
      'Only one of the two backup copies could be written. The snapshot is usable but has no mirror.'
    );
  }

  if (archive) {
    if (archiveVaults > 0) {
      analysisRecord = archive.record;
      if (archiveVaults < verifiedVaults.length) {
        warnings.push('Cue points and beat grids were kept in only one of the two backup copies.');
      }
    } else {
      analysisRecord = {
        captured: false,
        reason: `The library was backed up, but the cue points and beat grids could not be saved with it: ${archiveFailure || 'the drive did not accept the file'}.`,
      };
      // Say so on the drive too, or the list would show a snapshot that simply
      // never mentions cue points. Best effort: the library copy is already safe.
      for (const vault of VAULTS) {
        if (!verifiedVaults.includes(vault.id)) continue;
        try {
          const setDir = await getDirectory(root, [...vault.path, id]);
          if (setDir) {
            await writeTextFile(
              setDir,
              SET_MANIFEST_FILE,
              JSON.stringify({ ...set, analysis: analysisRecord }, null, 2)
            );
          }
        } catch {
          // The manifest without the note is still a valid one.
        }
      }
    }
  }

  const stored: StoredBackup = {
    ...set,
    vaults: verifiedVaults,
    ...(analysisRecord ? { analysis: analysisRecord } : {}),
  };
  let prunedIds: string[] = [];
  try {
    if (options.prune !== false && doubt === null) {
      prunedIds = await pruneBackups(root, options.limit ?? DEFAULT_BACKUP_LIMIT, id);
    }
    await refreshVaultIndexes(root);
    await writeRecoveryNote(root);
  } catch (error) {
    // The snapshot itself is verified; only the housekeeping around it failed.
    warnings.push(
      `The backup is saved and verified, but tidying up afterwards failed. ${describeDriveError(error)}`
    );
  }

  return {
    set: stored,
    verifiedVaults,
    warnings,
    prunedIds,
    verdict,
    doubt,
    keptOlder: existing.length,
    ...(analysisRecord ? { analysis: analysisRecord } : {}),
  };
}

/**
 * Delete the oldest snapshots beyond `limit`, never touching the protected ones.
 * Newest snapshots are kept; only whole snapshot folders inside the two vaults
 * are ever removed.
 */
export async function pruneBackups(
  root: FileSystemDirectoryHandle,
  limit: number,
  protectedIds?: string | string[]
): Promise<string[]> {
  const bounded = Math.min(Math.max(limit, MIN_BACKUP_LIMIT), MAX_BACKUP_LIMIT);
  const protect = new Set(
    protectedIds === undefined ? [] : Array.isArray(protectedIds) ? protectedIds : [protectedIds]
  );
  const { sets } = await listBackups(root);

  const protectedPresent = sets.filter((s) => protect.has(s.id)).length;
  const doomed = sets
    .filter((s) => !protect.has(s.id))
    .slice(Math.max(0, bounded - protectedPresent));

  const removed: string[] = [];
  for (const set of doomed) {
    try {
      await deleteBackup(root, set.id);
      removed.push(set.id);
    } catch {
      // A snapshot we cannot delete is a nuisance, not a failure.
    }
  }
  return removed;
}

/** Remove one snapshot from both vaults. Touches nothing outside them. */
export async function deleteBackup(
  root: FileSystemDirectoryHandle,
  setId: string
): Promise<void> {
  assertSafeId(setId);
  let removedAny = false;
  for (const vault of VAULTS) {
    const vaultDir = await getDirectory(root, vault.path);
    if (!vaultDir) continue;
    try {
      await removeEntry(vaultDir, setId, { recursive: true });
      removedAny = true;
    } catch {
      // Not present in this vault.
    }
  }
  if (!removedAny) throw new UsbAccessError(`Backup "${setId}" was not found on the drive`);
  try {
    await refreshVaultIndexes(root);
  } catch {
    // Cosmetic.
  }
}

/**
 * A restore that was refused because the backup holds a worse library than the
 * one on the drive. Nothing was changed. `comparison` carries the words.
 */
export class RestoreRefusedError extends UsbAccessError {
  constructor(
    message: string,
    readonly comparison: RestoreComparison
  ) {
    super(message);
    this.name = 'RestoreRefusedError';
  }
}

/** The refusal, in the order a DJ needs it: what is in the backup, what is on the drive, why no. */
export function explainRefusal(comparison: RestoreComparison, backupWhen?: string): string {
  const which = backupWhen ? `The backup from ${backupWhen}` : 'This backup';
  return (
    `Not restored. ${which} holds a library that is not as good as the one on the drive. ` +
    `In the backup: ${comparison.backupWords.headline}. ` +
    `On the drive now: ${comparison.liveWords.headline}. ` +
    `Restoring it would make things worse, so nothing was changed. ` +
    `If you really want the drive to have the backup's version, use "Restore it anyway".`
  );
}

export interface RestoreResult {
  /** Library files written from the snapshot. */
  restored: string[];
  /** Live `exportLibrary.db-wal` / `-shm` removed so they are not replayed over the restored database. */
  removed: string[];
  safetySnapshotId: string | null;
  warnings: string[];
  prunedIds: string[];
}

/** Position on the allow-list: database before its journal, always. */
const restoreOrder = (name: string) => (DATABASE_FILES as readonly string[]).indexOf(name);

/**
 * Restore a snapshot over the live library.
 *
 * Order of operations, each step a precondition for the next:
 *   1. Every file of the chosen snapshot is read and its SHA-256 checked, from
 *      whichever vault holds a good copy. Any failure aborts with nothing
 *      touched - a damaged backup never overwrites a good library.
 *   2. The library currently on the drive is snapshotted (and verified). If that
 *      cannot be done the restore is cancelled, still with nothing touched.
 *   3. The files are written, then read back and hashed. If any file fails the
 *      read-back, the previous files are put back from the pre-restore snapshot
 *      and checked again.
 *
 * WHY THE ONELIBRARY FILES ARE A SET. exportLibrary.db is SQLite in WAL mode.
 * A transaction that is committed lives in `exportLibrary.db-wal` until it is
 * folded into the main file, so the .db alone can be an OLDER library than the
 * one that was on the drive, and the three files only mean something together.
 * Restoring a snapshot that holds OneLibrary therefore writes exactly that
 * snapshot's files; and if the snapshot had no -wal / -shm, a live -wal / -shm is
 * REMOVED, because SQLite would replay a leftover WAL over the restored
 * database and silently put the newer, unwanted changes back. That removal
 * happens only after step 2 has captured those files, so it is undoable, and it
 * happens BEFORE the database is written so there is never a moment when a new
 * database sits beside an old journal. A snapshot with NO OneLibrary (every
 * format-1 snapshot) does not touch the live OneLibrary at all.
 */
export async function restoreBackup(
  root: FileSystemDirectoryHandle,
  set: StoredBackup,
  options: { limit?: number; skipSafetySnapshot?: boolean; allowWorse?: boolean } = {}
): Promise<RestoreResult> {
  assertSafeId(set.id);
  const warnings: string[] = [];

  // 1. Verify the source before touching anything.
  const payloads: { name: string; bytes: ArrayBuffer; record: BackupFileRecord }[] = [];
  for (const record of [...set.files].sort((a, b) => restoreOrder(a.name) - restoreOrder(b.name))) {
    if (!isDatabaseFileName(record.name)) {
      throw new UsbAccessError(
        `Backup ${set.id} lists "${record.name}", which is not a rekordbox database file. Restore aborted; nothing was changed.`
      );
    }
    let bytes: ArrayBuffer | null;
    try {
      bytes = await readBackupFile(root, set.id, record.name, record);
    } catch (error) {
      throw new UsbAccessError(
        `Could not read backup ${set.id}. Nothing was changed. ${describeDriveError(error)}`,
        error
      );
    }
    if (!bytes) {
      throw new UsbAccessError(
        `"${record.name}" in backup ${set.id} is missing or fails its checksum in both copies. Restore aborted; the library on the drive was not changed.`
      );
    }
    payloads.push({ name: record.name, bytes, record });
  }
  const writtenNames = new Set(payloads.map((p) => p.name));
  const holdsOneLibrary = writtenNames.has(ONELIBRARY_DB);
  // The journal files this snapshot does NOT carry: stale next to its database.
  const staleCandidates = holdsOneLibrary
    ? [ONELIBRARY_WAL, ONELIBRARY_SHM].filter((n) => !writtenNames.has(n))
    : [];

  // 2. Remember and snapshot where we are now, so this is reversible.
  const dbDir = await getDirectory(root, DATABASE_DIR, { create: true });
  if (!dbDir) throw new UsbAccessError('Could not open PIONEER/rekordbox for writing');

  const touched = [...payloads.map((p) => p.name), ...staleCandidates];
  const liveBefore = new Map<string, ArrayBuffer | null>();
  try {
    for (const name of touched) {
      liveBefore.set(name, await readFileBytes(dbDir, name));
    }
  } catch (error) {
    throw new UsbAccessError(
      `Could not read the library currently on the drive. Nothing was changed. ${describeDriveError(error)}`,
      error
    );
  }
  const hadLiveLibrary = [...liveBefore.values()].some((bytes) => bytes !== null);

  // 2a. Is this restore an improvement? A checksum only proves the copy equals
  // what was backed up - a zero-byte file copies perfectly. Judge the bytes
  // themselves, against what the drive has now, before anything is made or changed.
  const backupVerdict = await judgeLibrary(payloads);
  const liveVerdict = await judgeLibrary(
    [...liveBefore.entries()]
      .filter((entry): entry is [string, ArrayBuffer] => entry[1] !== null)
      .map(([name, bytes]) => ({ name, bytes }))
  );
  const comparison = compareForRestore(backupVerdict, liveVerdict);
  if (comparison.worse && !options.allowWorse) {
    throw new RestoreRefusedError(explainRefusal(comparison, new Date(set.createdAt).toLocaleString()), comparison);
  }
  // Only the stale files that really exist will be removed.
  const toRemove = staleCandidates.filter((n) => liveBefore.get(n) !== null);

  let safetySnapshotId: string | null = null;
  if (!options.skipSafetySnapshot && hadLiveLibrary) {
    try {
      // createBackup captures every library file on the drive, the -wal and -shm
      // included, so what is removed below is recoverable.
      const safety = await createBackup(root, {
        reason: 'pre-restore',
        label: `Before restoring ${set.id}`,
        prune: false,
      });
      safetySnapshotId = safety.set.id;
      warnings.push(...safety.warnings);
    } catch (error) {
      throw new UsbAccessError(
        `Restore cancelled before anything was changed: the library on the drive could not be saved first. ${
          error instanceof Error ? error.message : String(error)
        }`,
        error
      );
    }
  }

  // 3. Write the payloads over the live library, reading each one back.
  const restored: string[] = [];
  const removed: string[] = [];
  let failure: { name: string; error: unknown } | null = null;

  // 3a. Journals first: the live -wal / -shm this snapshot does not carry.
  for (const name of toRemove) {
    try {
      await removeEntry(dbDir, name);
      if (await readFileBytes(dbDir, name)) throw new UsbAccessError(`"${name}" could not be removed`);
      removed.push(name);
    } catch (error) {
      failure = { name, error };
      break;
    }
  }

  // 3b. Then the files themselves, database before journal.
  if (!failure) {
    for (const payload of payloads) {
      try {
        await writeFileBytes(dbDir, payload.name, payload.bytes);
        const readBack = await readFileBytes(dbDir, payload.name);
        if (
          !readBack ||
          readBack.byteLength !== payload.record.size ||
          (await sha256Hex(readBack)) !== payload.record.sha256
        ) {
          throw new UsbAccessError(`"${payload.name}" did not verify after being restored`);
        }
        restored.push(payload.name);
      } catch (error) {
        failure = { name: payload.name, error };
        break;
      }
    }
  }

  if (failure) {
    // Put back everything touched, including files only just removed.
    const rolledBack = await rollbackLive(root, dbDir, touched, liveBefore, safetySnapshotId);
    const why = describeDriveError(failure.error);
    if (rolledBack) {
      throw new UsbAccessError(
        `Restore failed while writing "${failure.name}" (${why}). The files that were on the drive before are back and checked, so the drive is as it was. If this repeats, the drive may be failing - do not rely on it for a gig.`,
        failure.error
      );
    }
    throw new UsbAccessError(
      `Restore failed while writing "${failure.name}" (${why}), and the previous files could not be put back automatically. Do not use this drive yet. ${
        safetySnapshotId
          ? `Your previous library is saved as backup "${safetySnapshotId}" - restore that one, or copy it by hand using ${RECOVERY_NOTE_FILENAME} at the drive root.`
          : `Copy a backup by hand using ${RECOVERY_NOTE_FILENAME} at the drive root.`
      }`,
      failure.error
    );
  }

  let prunedIds: string[] = [];
  try {
    // The same rule as every snapshot: if either the library just put on the
    // drive or the one it replaced looks doubtful, nothing older is deleted.
    const doubtful = backupVerdict.level < 2 || liveVerdict.level < 2;
    if (!doubtful) {
      prunedIds = await pruneBackups(
        root,
        options.limit ?? DEFAULT_BACKUP_LIMIT,
        safetySnapshotId ? [set.id, safetySnapshotId] : [set.id]
      );
    }
    await refreshVaultIndexes(root);
    await writeRecoveryNote(root);
  } catch {
    // Housekeeping only; the restore itself is verified.
  }
  return { restored, removed, safetySnapshotId, warnings, prunedIds };
}

/**
 * Put the pre-restore files back. Prefers the verified pre-restore snapshot,
 * falls back to the bytes read just before writing. Returns true only when
 * every file is back as it was: written and hashed equal, or absent again if it
 * did not exist before.
 *
 * Files that did not exist before go first, so a database is never put back
 * beside a journal that belongs to the library being rolled away from.
 */
async function rollbackLive(
  root: FileSystemDirectoryHandle,
  dbDir: FileSystemDirectoryHandle,
  names: string[],
  liveBefore: Map<string, ArrayBuffer | null>,
  safetySnapshotId: string | null
): Promise<boolean> {
  let allGood = true;
  const ordered = [...names].sort((a, b) => {
    const aKept = (liveBefore.get(a) ?? null) === null ? 0 : 1;
    const bKept = (liveBefore.get(b) ?? null) === null ? 0 : 1;
    return aKept - bKept || restoreOrder(a) - restoreOrder(b);
  });
  for (const name of ordered) {
    try {
      const before = liveBefore.get(name) ?? null;
      if (before === null) {
        // The file did not exist before; do not leave a half-restored one behind.
        try {
          await removeEntry(dbDir, name);
        } catch {
          // Already absent - confirmed below.
        }
        if (await readFileBytes(dbDir, name)) allGood = false;
        continue;
      }
      const expected = await sha256Hex(before);
      let source: ArrayBuffer = before;
      if (safetySnapshotId) {
        const fromSnapshot = await readBackupFile(root, safetySnapshotId, name, {
          name,
          size: before.byteLength,
          sha256: expected,
        });
        if (fromSnapshot) source = fromSnapshot;
      }
      await writeFileBytes(dbDir, name, source);
      const check = await readFileBytes(dbDir, name);
      if (!check || (await sha256Hex(check)) !== expected) allGood = false;
    } catch {
      allGood = false;
    }
  }
  return allGood;
}

/* --------------------------------------------------------- health verdicts */

/**
 * What library a snapshot holds. A snapshot made by this version recorded it;
 * for an older one it is computed now from the snapshot's own verified files.
 * Returns null when no file of it can be read.
 */
export async function snapshotVerdict(
  root: FileSystemDirectoryHandle,
  set: StoredBackup,
  options: { readCounts?: boolean } = {}
): Promise<LibraryVerdict | null> {
  if (set.health) return set.health;
  const inputs: { name: string; bytes: ArrayBuffer }[] = [];
  for (const record of set.files) {
    const bytes = await readBackupFile(root, set.id, record.name, record);
    if (bytes) inputs.push({ name: record.name, bytes });
  }
  if (inputs.length === 0) return null;
  const verdict = await judgeLibrary(inputs, { readCounts: options.readCounts });
  // A copy that is missing a file is not the library it says it is.
  if (inputs.length < set.files.length) verdict.level = Math.min(verdict.level, 1) as 0 | 1 | 2;
  if (verdict.tracks === undefined && set.stats?.tracks !== undefined && verdict.level === 2) {
    verdict.tracks = set.stats.tracks;
  }
  return verdict;
}

/** The library on the drive right now, judged the same way. Null when there is none. */
export async function liveLibraryVerdict(
  root: FileSystemDirectoryHandle,
  options: { trackCount?: number; playlistCount?: number } = {}
): Promise<LibraryVerdict | null> {
  const dir = await getDirectory(root, DATABASE_DIR);
  if (!dir) return null;
  const inputs: { name: string; bytes: ArrayBuffer }[] = [];
  for (const name of DATABASE_FILES) {
    const bytes = await readFileBytes(dir, name);
    if (bytes) inputs.push({ name, bytes });
  }
  if (inputs.length === 0) return null;
  return judgeLibrary(inputs, options);
}

/**
 * What a restore of `set` would do, for the confirm step. Reads only. Null
 * when the backup itself cannot be read (the restore will say why).
 */
export async function previewRestore(
  root: FileSystemDirectoryHandle,
  set: StoredBackup
): Promise<RestoreComparison | null> {
  const backup = await snapshotVerdict(root, set);
  if (!backup) return null;
  const dir = await getDirectory(root, DATABASE_DIR);
  const live: { name: string; bytes: ArrayBuffer }[] = [];
  if (dir) {
    for (const record of set.files) {
      const bytes = await readFileBytes(dir, record.name);
      if (bytes) live.push({ name: record.name, bytes });
    }
  }
  return compareForRestore(backup, await judgeLibrary(live));
}

/* ------------------------------------------------------ finding libraries */

export interface VaultLibrary {
  id: string;
  createdAt: string;
  reason: BackupReason;
  trackCount?: number;
  playlistCount?: number;
  /** Library file names this snapshot holds, e.g. `export.pdb`, `exportLibrary.db`. */
  files: string[];
  /**
   * What the library in this snapshot looked like: recorded when it was made,
   * or computed from its files (without parsing them, so the track count may be
   * absent). `level` 0 is empty, 1 doubtful, 2 sound. Lets recovery skip an
   * empty library without opening it.
   */
  health: LibraryVerdict;
  /** The copy of one file from whichever vault verifies; null if it is not in this snapshot. */
  getFile(name: string): Promise<File | null>;
}

/**
 * Every snapshot on the drive that verifies - each of its files matches its
 * SHA-256 in at least one vault - newest first, one entry per snapshot however
 * many vaults hold it. For "your library will not open, but a verified copy
 * from 3 December is on this drive".
 *
 * READ-ONLY by construction: it lists, reads and hashes, and never creates,
 * writes or deletes, so it works on the directory handle of Firefox and Safari
 * (`virtual-fs.ts`) that cannot write. It never throws: a drive that cannot be
 * read has no libraries to offer, and the caller is already on an error path.
 */
export async function findLibrariesInVaults(
  root: FileSystemDirectoryHandle
): Promise<VaultLibrary[]> {
  let sets: StoredBackup[];
  try {
    sets = (await listBackups(root)).sets;
  } catch {
    return [];
  }
  sets = [...sets].sort(
    (a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id)
  );

  const found: VaultLibrary[] = [];
  for (const set of sets) {
    const homes = new Map<string, string[]>(); // file name -> folder path of the verified copy
    const contents: { name: string; bytes: ArrayBuffer }[] = [];
    try {
      for (const record of set.files) {
        for (const vault of VAULTS) {
          const dir = await getDirectory(root, [...vault.path, set.id]);
          if (!dir) continue;
          const bytes = await readFileBytes(dir, record.name);
          if (
            bytes &&
            bytes.byteLength === record.size &&
            (await sha256Hex(bytes)) === record.sha256
          ) {
            homes.set(record.name, [...vault.path, set.id]);
            contents.push({ name: record.name, bytes });
            break;
          }
        }
      }
    } catch {
      continue;
    }
    if (homes.size !== set.files.length) continue; // some file verifies nowhere

    const health = set.health ?? (await judgeLibrary(contents, { readCounts: false }));

    found.push({
      id: set.id,
      createdAt: set.createdAt,
      reason: set.reason,
      trackCount: set.stats?.tracks,
      playlistCount: set.stats?.playlists,
      files: set.files.map((f) => f.name),
      health,
      async getFile(name: string) {
        const path = homes.get(name);
        if (!path) return null;
        try {
          const dir = await getDirectory(root, path);
          const handle = dir ? await dir.getFileHandle(name) : null;
          return handle ? await handle.getFile() : null;
        } catch {
          return null;
        }
      },
    });
  }
  return found;
}

/* -------------------------------------------------------- index + note files */

/** Human-readable vault index. Never read back as a source of truth. */
export interface OpenedAnalysisArchive {
  /** The snapshot the archive came from. */
  id: string;
  createdAt: string;
  /** Analysis files in the archive (the index entry is not counted). */
  files: number;
  /**
   * The archive as a read-only drive: its entries sit at their original paths
   * (`PIONEER/USBANLZ/...`), so whatever reads analysis off a drive reads it
   * from here unchanged.
   */
  root: FileSystemDirectoryHandle;
}

/**
 * Open the newest cue-point archive on the drive that still matches its checksum.
 *
 * Read-only (works on a `virtual-fs.ts` handle) and never throws: no backups,
 * no archive, a damaged archive in both vaults, or an unplugged drive all give
 * null. A copy that fails its checksum in one vault is passed over for the
 * other; an archive is never half-trusted.
 */
export async function openAnalysisArchive(
  root: FileSystemDirectoryHandle
): Promise<OpenedAnalysisArchive | null> {
  try {
    const { sets } = await listBackups(root);
    for (const set of sets) {
      const record = set.analysis;
      if (!record?.captured || !record.sha256) continue;
      for (const vault of VAULTS) {
        if (!set.vaults.includes(vault.id)) continue;
        try {
          const setDir = await getDirectory(root, [...vault.path, set.id]);
          const bytes = setDir ? await readFileBytes(setDir, ANALYSIS_ARCHIVE_NAME) : null;
          if (!bytes || (await sha256Hex(bytes)) !== record.sha256) continue;
          const { entries } = readStoredZip(new Uint8Array(bytes));
          const files: File[] = [];
          for (const entry of entries) {
            if (!/^PIONEER\/USBANLZ\//i.test(entry.path)) continue;
            const copy = entry.data.slice();
            const file = new File([copy], entry.path.split('/').pop() ?? 'ANLZ0000.DAT');
            // The bytes are already in memory; hand them back directly rather than
            // through a Blob read (which some environments do not implement).
            Object.defineProperty(file, 'arrayBuffer', { value: async () => copy.buffer.slice(0) });
            // `createVirtualRoot` drops the first segment as the picked folder's name.
            Object.defineProperty(file, 'webkitRelativePath', { value: `archive/${entry.path}` });
            files.push(file);
          }
          if (files.length === 0) continue;
          return { id: set.id, createdAt: set.createdAt, files: files.length, root: createVirtualRoot(files) };
        } catch {
          // Try the other vault, then an older snapshot.
        }
      }
    }
  } catch {
    // No backups that can be listed is the same answer as no archive.
  }
  return null;
}

async function refreshVaultIndexes(root: FileSystemDirectoryHandle): Promise<void> {
  const { sets } = await listBackups(root);
  for (const vault of VAULTS) {
    const dir = await getDirectory(root, vault.path);
    if (!dir) continue;
    try {
      await writeTextFile(
        dir,
        VAULT_INDEX_FILE,
        JSON.stringify(
          {
            formatVersion: BACKUP_FORMAT_VERSION,
            vault: vault.id,
            updatedAt: new Date().toISOString(),
            note: 'Informational only. Each snapshot folder self-describes via backup.json.',
            sets: sets.map(({ id, createdAt, reason, label, files, stats }) => ({
              id,
              createdAt,
              reason,
              label,
              stats,
              files: files.map((f) => f.name),
            })),
          },
          null,
          2
        )
      );
    } catch {
      // An index we cannot write is cosmetic — listing scans directories.
    }
  }
}

/** (Re)write the recovery note at the drive root. */
export async function writeRecoveryNote(root: FileSystemDirectoryHandle): Promise<void> {
  try {
    const { sets } = await listBackups(root);
    await writeTextFile(
      root,
      RECOVERY_NOTE_FILENAME,
      buildRecoveryNote({
        writtenAt: new Date(),
        primaryVaultPath: `/${PRIMARY_VAULT_PATH.join('/')}`,
        mirrorVaultPath: `/${MIRROR_VAULT_PATH.join('/')}`,
        databasePath: `/${DATABASE_DIR.join('/')}`,
        backupIds: sets.map((s) => s.id),
      })
    );
  } catch {
    // Never let the note block a real operation.
  }
}
