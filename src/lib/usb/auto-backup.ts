/**
 * The decision behind "back up automatically when the drive is opened".
 *
 * This runs AFTER the library is already on screen, and it must never be able
 * to take the library away: it never throws, and every outcome is a value the
 * caller can turn into a toast.
 *
 * Two rules matter more than the rest:
 *
 *  - No churn. A copy identical to one already on the drive is never made. If
 *    every open added a snapshot, rotation would push out the older ones, and
 *    the older ones are the point of having a history.
 *  - No rotation on doubt. If the library being backed up looks damaged or much
 *    smaller than the last backup, the new snapshot is still taken (it is
 *    evidence) but nothing older is deleted to make room.
 */

import { assessPdb } from '@/lib/recovery/assess';
import {
  DATABASE_DIR,
  DATABASE_FILES,
  ONELIBRARY_DB,
  DEFAULT_BACKUP_LIMIT,
  MAX_BACKUP_LIMIT,
  createBackup,
  listBackups,
  verifyBackup,
  type StoredBackup,
  type VaultId,
} from './backup';
import {
  UsbAccessError,
  canWriteToDirectory,
  DRIVE_GONE_MESSAGE,
  describeDriveError,
  getDirectory,
  isDriveReachable,
  readFileBytes,
  sha256Hex,
} from './fs';

export type AutoBackupOutcome =
  /** The drive already holds a verified snapshot identical to the live files. */
  | { kind: 'unchanged'; matchedId: string }
  | {
      kind: 'created';
      setId: string;
      verifiedVaults: VaultId[];
      /** Older snapshots removed to stay within the limit. */
      prunedIds: string[];
      /** Why rotation was deliberately skipped, or null when it ran as normal. */
      notRotatedBecause: string | null;
      warnings: string[];
    }
  | { kind: 'skipped'; reason: 'no-write-access' | 'no-permission' | 'no-database' | 'history-full'; message: string }
  | { kind: 'failed'; message: string };

export interface AutoBackupInput {
  root: FileSystemDirectoryHandle;
  trackCount: number;
  playlistCount: number;
  limit?: number;
}

interface LiveFile {
  name: string;
  bytes: ArrayBuffer;
  sha256: string;
}

async function readLiveFiles(root: FileSystemDirectoryHandle): Promise<LiveFile[]> {
  const dir = await getDirectory(root, DATABASE_DIR);
  if (!dir) return [];
  // Every allow-listed file, OneLibrary and its -wal / -shm included, so a change
  // to any of them - OneLibrary alone, or a WAL appearing - counts as a change.
  const files: LiveFile[] = [];
  for (const name of DATABASE_FILES) {
    const bytes = await readFileBytes(dir, name);
    if (bytes) files.push({ name, bytes, sha256: await sha256Hex(bytes) });
  }
  return files;
}

function sameAsLive(set: StoredBackup, live: LiveFile[]): boolean {
  if (set.files.length !== live.length) return false;
  return live.every((file) =>
    set.files.some(
      (record) =>
        record.name === file.name &&
        record.sha256 === file.sha256 &&
        record.size === file.bytes.byteLength
    )
  );
}

/**
 * Is there any reason to doubt this library? Cheap checks only: the file's own
 * structure (`assessPdb`), an empty library, and a library far smaller than the
 * newest backup. Any "yes" turns rotation off for this one backup.
 */
function doubtAbout(
  live: LiveFile[],
  trackCount: number,
  newest: StoredBackup | undefined
): string | null {
  const main = live.find((f) => f.name === 'export.pdb');
  const oneLibrary = live.find((f) => f.name === ONELIBRARY_DB);
  if (main) {
    const assessment = assessPdb(new Uint8Array(main.bytes));
    if (assessment.health !== 'ok') return `export.pdb looks ${assessment.health}`;
  } else if (oneLibrary) {
    // A modern export has OneLibrary and no export.pdb: that is a whole library,
    // not a partial one. It is SQLCipher-encrypted, so its bytes say nothing
    // about its health; only an empty file is cause for doubt.
    if (oneLibrary.bytes.byteLength === 0) return 'exportLibrary.db is empty';
  } else {
    return 'export.pdb is missing, so only a partial library is on the drive';
  }
  if (trackCount === 0) return 'the library has no tracks';
  const before = newest?.stats?.tracks;
  if (typeof before === 'number' && before > 0 && trackCount < before * 0.5) {
    return `the library has ${trackCount} tracks where the last backup had ${before}`;
  }
  return null;
}

/** Whether the handle was opened with permission to write, without prompting. */
async function hasWritePermission(root: FileSystemDirectoryHandle): Promise<boolean> {
  const target = root as unknown as {
    queryPermission?: (d: { mode: 'readwrite' }) => Promise<PermissionState>;
  };
  // Handles with no permission API grant readwrite when picked.
  if (!target.queryPermission) return true;
  return (await target.queryPermission({ mode: 'readwrite' })) === 'granted';
}

/**
 * Take a snapshot of the library if, and only if, it is not already backed up.
 * Never throws.
 */
export async function runAutoBackup(input: AutoBackupInput): Promise<AutoBackupOutcome> {
  const { root, trackCount, playlistCount } = input;
  const limit = input.limit ?? DEFAULT_BACKUP_LIMIT;

  try {
    if (!canWriteToDirectory(root)) {
      return {
        kind: 'skipped',
        reason: 'no-write-access',
        message: 'This browser opened the drive read-only, so no backup was made.',
      };
    }
    // No prompt here: this is not a click. Permission was asked for when the
    // folder was picked, and if it was not given there is nothing to do.
    if (!(await hasWritePermission(root))) {
      return {
        kind: 'skipped',
        reason: 'no-permission',
        message:
          'The drive was opened without permission to write, so no backup was made. Open Backups and press "Back up now" to allow it.',
      };
    }

    const live = await readLiveFiles(root);
    if (live.length === 0) {
      if (!(await isDriveReachable(root))) return { kind: 'failed', message: DRIVE_GONE_MESSAGE };
      return {
        kind: 'skipped',
        reason: 'no-database',
        message: 'There is no library (export.pdb or exportLibrary.db) on this drive to back up.',
      };
    }

    const { sets } = await listBackups(root);

    // Already backed up? Check against every snapshot, not just the newest: a
    // library put back by a restore equals an older snapshot, and copying it
    // again would only push the history out.
    for (const set of sets) {
      if (!sameAsLive(set, live)) continue;
      if ((await verifyBackup(root, set)).ok) return { kind: 'unchanged', matchedId: set.id };
      // A matching snapshot that no longer verifies is not a backup: keep looking.
    }

    const doubt = doubtAbout(live, trackCount, sets[0]);
    if (doubt && sets.length >= MAX_BACKUP_LIMIT) {
      return {
        kind: 'skipped',
        reason: 'history-full',
        message: `Not backed up automatically: ${doubt}, and the drive already holds ${sets.length} backups, which is the most it keeps. Nothing was deleted. Open Backups to look at them.`,
      };
    }

    const result = await createBackup(root, {
      reason: 'first-open',
      label: doubt ? `Automatic - not rotated because ${doubt}` : 'Automatic',
      stats: { tracks: trackCount, playlists: playlistCount },
      limit,
      prune: doubt === null,
    });
    return {
      kind: 'created',
      setId: result.set.id,
      verifiedVaults: result.verifiedVaults,
      prunedIds: result.prunedIds,
      notRotatedBecause: doubt,
      warnings: result.warnings,
    };
  } catch (error) {
    return {
      kind: 'failed',
      message: error instanceof UsbAccessError ? error.message : describeDriveError(error),
    };
  }
}
