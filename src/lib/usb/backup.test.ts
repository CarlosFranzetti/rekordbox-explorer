import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { MemoryFileSystem } from '@/test/fixtures/memory-fs';
import { RECOVERY_NOTE_FILENAME } from './recovery-note';
import {
  DEFAULT_BACKUP_LIMIT,
  createBackup,
  deleteBackup,
  listBackups,
  pruneBackups,
  restoreBackup,
  verifyBackup,
} from './backup';

/** Stand-in database bytes: distinct per `seed`, big enough to be a real file. */
function fakeDb(seed: number): Uint8Array {
  const bytes = new Uint8Array(4096);
  let x = (seed + 1) * 2654435761;
  for (let i = 0; i < bytes.length; i++) {
    x = (Math.imul(x, 1103515245) + 12345) >>> 0;
    bytes[i] = x >>> 24;
  }
  return bytes;
}

/**
 * A healthy library: the real rekordbox export, copied, with its sequence number
 * set to `seed` so each one is a different file. Never edits the fixture.
 */
export function realDb(seed: number): Uint8Array {
  const bytes = new Uint8Array(readFileSync('src/test/fixtures/real/export.pdb'));
  new DataView(bytes.buffer).setUint32(0x14, seed, true);
  return bytes;
}

const DB_PATH = 'PIONEER/rekordbox/export.pdb';
const EXT_PATH = 'PIONEER/rekordbox/exportExt.pdb';

function makeDrive(options: { withExt?: boolean } = {}) {
  const fs = new MemoryFileSystem();
  fs.seed(DB_PATH, fakeDb(0));
  if (options.withExt) fs.seed(EXT_PATH, new Uint8Array([1, 2, 3, 4, 5]));
  return fs;
}

describe('createBackup', () => {
  let fs: MemoryFileSystem;

  beforeEach(() => {
    fs = makeDrive({ withExt: true });
  });

  it('writes a verified copy to both vaults', async () => {
    const result = await createBackup(fs.root, { reason: 'manual', label: 'test' });

    expect(result.verifiedVaults).toEqual(['primary', 'mirror']);
    expect(result.warnings).toEqual([]);
    expect(result.set.files.map((f) => f.name).sort()).toEqual([
      'export.pdb',
      'exportExt.pdb',
    ]);

    expect(fs.peek(`RBXPLORER_BACKUPS/${result.set.id}/export.pdb`)).not.toBeNull();
    expect(
      fs.peek(`PIONEER/rekordbox/RBXPLORER_SAFETY/${result.set.id}/export.pdb`)
    ).not.toBeNull();
  });

  it('stores byte-identical copies', async () => {
    const original = fs.peek(DB_PATH)!;
    const { set } = await createBackup(fs.root, { reason: 'manual' });

    expect(fs.peek(`RBXPLORER_BACKUPS/${set.id}/export.pdb`)).toEqual(original);
    expect(
      fs.peek(`PIONEER/rekordbox/RBXPLORER_SAFETY/${set.id}/export.pdb`)
    ).toEqual(original);
  });

  it('writes the recovery note at the drive root', async () => {
    await createBackup(fs.root, { reason: 'manual' });
    const note = fs.peek(RECOVERY_NOTE_FILENAME);
    expect(note).not.toBeNull();

    const text = new TextDecoder().decode(note!);
    expect(text).toContain('WHAT TO DO IF THIS WENT TO SHIT');
    expect(text).toContain('/RBXPLORER_BACKUPS');
    expect(text).toContain('/PIONEER/rekordbox/RBXPLORER_SAFETY');
    // main only writes backups, the note, and an explicit restore.
    expect(text).not.toMatch(/Rescue|Settings ->|reads and writes/);
    expect(text).toMatch(/only when you press "Restore this\s+backup"/);
  });

  it('records track and playlist counts when provided', async () => {
    // Counts are only recorded beside a library that looks sound (this suite's
    // default drive has a 5-byte exportExt.pdb, which does not).
    const sound = makeDrive();
    sound.seed(DB_PATH, realDb(1));
    const { set } = await createBackup(sound.root, {
      reason: 'manual',
      stats: { tracks: 1200, playlists: 42 },
    });
    expect(set.stats).toEqual({ tracks: 1200, playlists: 42 });
  });

  it('still succeeds with one vault when the other cannot be created', async () => {
    fs.faults.failMkdirMatching = /RBXPLORER_SAFETY/;

    const result = await createBackup(fs.root, { reason: 'manual' });
    expect(result.verifiedVaults).toEqual(['primary']);
    expect(result.warnings.join(' ')).toMatch(/no mirror/i);
  });

  it('refuses to report success when copies do not verify', async () => {
    fs.faults.corruptWritesMatching = /export\.pdb$/;

    await expect(createBackup(fs.root, { reason: 'manual' })).rejects.toThrow(
      /Backup failed in every location/
    );
  });

  it('throws when there is no database to back up', async () => {
    const empty = new MemoryFileSystem();
    empty.seed('PIONEER/rekordbox/readme.txt', new Uint8Array([1]));
    await expect(createBackup(empty.root, { reason: 'manual' })).rejects.toThrow(
      /No rekordbox database/
    );
  });

  it('throws when the drive has no PIONEER folder', async () => {
    const empty = new MemoryFileSystem();
    await expect(createBackup(empty.root, { reason: 'manual' })).rejects.toThrow(
      /PIONEER\/rekordbox/
    );
  });
});

describe('listBackups', () => {
  it('merges snapshots across vaults without duplicating them', async () => {
    const fs = makeDrive();
    const a = await createBackup(fs.root, { reason: 'manual', label: 'one' });
    const b = await createBackup(fs.root, { reason: 'first-open', label: 'two' });

    const health = await listBackups(fs.root);
    const ids = health.sets.map((s) => s.id);

    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain(a.set.id);
    expect(ids).toContain(b.set.id);
    expect(health.sets.every((s) => s.vaults.length === 2)).toBe(true);
    expect(health.singleCopyIds).toEqual([]);
  });

  it('flags snapshots that exist in only one vault', async () => {
    const fs = makeDrive();
    const { set } = await createBackup(fs.root, { reason: 'manual' });

    const safety = await fs.root.getDirectoryHandle('PIONEER');
    const rb = await safety.getDirectoryHandle('rekordbox');
    const vault = await rb.getDirectoryHandle('RBXPLORER_SAFETY');
    await vault.removeEntry(set.id, { recursive: true });

    const health = await listBackups(fs.root);
    expect(health.singleCopyIds).toEqual([set.id]);
    expect(health.sets[0].vaults).toEqual(['primary']);
  });

  it('survives a snapshot folder with a corrupt manifest', async () => {
    const fs = makeDrive();
    const { set } = await createBackup(fs.root, { reason: 'manual' });
    fs.seed(`RBXPLORER_BACKUPS/${set.id}/backup.json`, new TextEncoder().encode('{not json'));

    const health = await listBackups(fs.root);
    expect(health.warnings.join(' ')).toMatch(/corrupt manifest/i);
    // Still discoverable via the mirror.
    expect(health.sets.map((s) => s.id)).toContain(set.id);
  });

  it('works with no manifest.json index at all', async () => {
    const fs = makeDrive();
    await createBackup(fs.root, { reason: 'manual' });

    const vault = await fs.root.getDirectoryHandle('RBXPLORER_BACKUPS');
    await vault.removeEntry('manifest.json');

    const health = await listBackups(fs.root);
    expect(health.sets).toHaveLength(1);
  });

  it('returns nothing for a drive with no vaults', async () => {
    const fs = makeDrive();
    const health = await listBackups(fs.root);
    expect(health.sets).toEqual([]);
  });
});

describe('verifyBackup', () => {
  it('passes for an intact snapshot', async () => {
    const fs = makeDrive({ withExt: true });
    const { set } = await createBackup(fs.root, { reason: 'manual' });

    const report = await verifyBackup(fs.root, set);
    expect(report.ok).toBe(true);
    expect(report.checked.every((c) => c.ok)).toBe(true);
  });

  it('detects a tampered copy but stays ok while a good copy remains', async () => {
    const fs = makeDrive();
    const { set } = await createBackup(fs.root, { reason: 'manual' });
    fs.seed(`RBXPLORER_BACKUPS/${set.id}/export.pdb`, new Uint8Array([9, 9, 9]));

    const report = await verifyBackup(fs.root, set);
    expect(report.checked.some((c) => !c.ok)).toBe(true);
    expect(report.ok).toBe(true); // mirror still good
  });

  it('fails when every copy is damaged', async () => {
    const fs = makeDrive();
    const { set } = await createBackup(fs.root, { reason: 'manual' });
    fs.seed(`RBXPLORER_BACKUPS/${set.id}/export.pdb`, new Uint8Array([9]));
    fs.seed(
      `PIONEER/rekordbox/RBXPLORER_SAFETY/${set.id}/export.pdb`,
      new Uint8Array([8])
    );

    expect((await verifyBackup(fs.root, set)).ok).toBe(false);
  });
});

describe('restoreBackup', () => {
  it('puts the saved database back and snapshots the current state first', async () => {
    const fs = makeDrive();
    const original = fs.peek(DB_PATH)!;
    const { set } = await createBackup(fs.root, { reason: 'manual' });

    // Simulate a later, different state on the drive.
    fs.seed(DB_PATH, fakeDb(99));
    expect(fs.peek(DB_PATH)).not.toEqual(original);

    const result = await restoreBackup(fs.root, set);

    expect(result.restored).toEqual(['export.pdb']);
    expect(fs.peek(DB_PATH)).toEqual(original);
    expect(result.safetySnapshotId).toBeTruthy();
  });

  it('the pre-restore snapshot can itself be restored', async () => {
    const fs = makeDrive();
    const first = await createBackup(fs.root, { reason: 'manual' });

    const changed = fakeDb(99);
    fs.seed(DB_PATH, changed);

    const result = await restoreBackup(fs.root, first.set);
    const health = await listBackups(fs.root);
    const safety = health.sets.find((s) => s.id === result.safetySnapshotId)!;

    await restoreBackup(fs.root, safety);
    expect(fs.peek(DB_PATH)).toEqual(changed);
  });

  it('aborts without touching the database when the source fails its checksum', async () => {
    const fs = makeDrive();
    const { set } = await createBackup(fs.root, { reason: 'manual' });

    const live = fakeDb(99);
    fs.seed(DB_PATH, live);
    fs.seed(`RBXPLORER_BACKUPS/${set.id}/export.pdb`, new Uint8Array([1, 2, 3]));
    fs.seed(
      `PIONEER/rekordbox/RBXPLORER_SAFETY/${set.id}/export.pdb`,
      new Uint8Array([4, 5, 6])
    );

    await expect(restoreBackup(fs.root, set)).rejects.toThrow(/fails its checksum/);
    expect(fs.peek(DB_PATH)).toEqual(live);
  });

  it('recovers from the mirror when the primary copy is damaged', async () => {
    const fs = makeDrive();
    const original = fs.peek(DB_PATH)!;
    const { set } = await createBackup(fs.root, { reason: 'manual' });

    fs.seed(`RBXPLORER_BACKUPS/${set.id}/export.pdb`, new Uint8Array([0, 0, 0]));
    fs.seed(DB_PATH, new Uint8Array([7, 7, 7]));

    await restoreBackup(fs.root, set);
    expect(fs.peek(DB_PATH)).toEqual(original);
  });
});

describe('rotation', () => {
  it('keeps only the configured number of snapshots', async () => {
    const fs = makeDrive();

    for (let i = 0; i < DEFAULT_BACKUP_LIMIT + 3; i++) {
      // Vary content so each snapshot is distinguishable.
      fs.seed(DB_PATH, realDb(i + 1));
      await createBackup(fs.root, { reason: 'manual', label: `run ${i}` });
    }

    const health = await listBackups(fs.root);
    expect(health.sets.length).toBeLessThanOrEqual(DEFAULT_BACKUP_LIMIT);
  });

  it('never prunes the snapshot just created', async () => {
    const fs = makeDrive();
    let latestId = '';
    for (let i = 0; i < 8; i++) {
      fs.seed(DB_PATH, realDb(i + 1));
      latestId = (await createBackup(fs.root, { reason: 'manual', limit: 3 })).set.id;
    }

    const health = await listBackups(fs.root);
    expect(health.sets.map((s) => s.id)).toContain(latestId);
    expect(health.sets.length).toBeLessThanOrEqual(3);
  });

  it('clamps an absurd limit into range', async () => {
    const fs = makeDrive();
    for (let i = 0; i < 6; i++) {
      fs.seed(DB_PATH, realDb(i + 1));
      await createBackup(fs.root, { reason: 'manual', limit: 0 });
    }
    const health = await listBackups(fs.root);
    // limit 0 is clamped up to MIN_BACKUP_LIMIT (3), not down to zero.
    expect(health.sets.length).toBe(3);
  });

  it('prunes from both vaults', async () => {
    const fs = makeDrive();
    for (let i = 0; i < 6; i++) {
      fs.seed(DB_PATH, realDb(i + 1));
      await createBackup(fs.root, { reason: 'manual', limit: 3 });
    }

    const primaryDirs = fs.paths().filter((p) => p.startsWith('RBXPLORER_BACKUPS/'));
    const mirrorDirs = fs.paths().filter((p) => p.includes('RBXPLORER_SAFETY/'));
    const setCount = (paths: string[]) =>
      new Set(paths.map((p) => p.split('/').slice(0, -1).join('/'))).size;

    // Each vault has 3 snapshot folders plus its manifest.json at the top.
    expect(setCount(primaryDirs)).toBe(4);
    expect(setCount(mirrorDirs)).toBe(4);
  });

  it('pruneBackups reports what it removed', async () => {
    const fs = makeDrive();
    for (let i = 0; i < 5; i++) {
      fs.seed(DB_PATH, realDb(i + 1));
      await createBackup(fs.root, { reason: 'manual', limit: 20 });
    }

    const removed = await pruneBackups(fs.root, 3);
    expect(removed).toHaveLength(2);
    expect((await listBackups(fs.root)).sets).toHaveLength(3);
  });
});

describe('deleteBackup', () => {
  it('removes a snapshot from both vaults', async () => {
    const fs = makeDrive();
    const { set } = await createBackup(fs.root, { reason: 'manual' });

    await deleteBackup(fs.root, set.id);

    expect((await listBackups(fs.root)).sets).toHaveLength(0);
    expect(fs.paths().some((p) => p.includes(set.id))).toBe(false);
  });

  it('throws for an unknown snapshot', async () => {
    const fs = makeDrive();
    await createBackup(fs.root, { reason: 'manual' });
    await expect(deleteBackup(fs.root, 'nope')).rejects.toThrow(/not found/);
  });

  it('refuses a snapshot name that is really a path, and deletes nothing', async () => {
    const fs = makeDrive();
    await createBackup(fs.root, { reason: 'manual' });
    const before = fs.paths();

    await expect(deleteBackup(fs.root, '../PIONEER')).rejects.toThrow(/not a backup name/);
    await expect(deleteBackup(fs.root, '..')).rejects.toThrow(/not a backup name/);
    expect(fs.paths()).toEqual(before);
  });

  it('never touches anything outside the two vault folders', async () => {
    const fs = makeDrive({ withExt: true });
    fs.seed('Contents/Artist/Album/song.mp3', new Uint8Array([1, 2, 3]));
    fs.seed('PIONEER/rekordbox/exportLibrary.db', new Uint8Array([4, 5, 6]));
    const outside = () =>
      fs
        .paths()
        .filter((p) => !p.startsWith('RBXPLORER_BACKUPS/') && !p.includes('RBXPLORER_SAFETY/'))
        .filter((p) => p !== RECOVERY_NOTE_FILENAME)
        .map((p) => [p, [...fs.peek(p)!]]);
    const before = outside();

    for (let i = 0; i < 6; i++) {
      await createBackup(fs.root, { reason: 'manual', limit: 3 });
    }
    const first = (await listBackups(fs.root)).sets.at(-1)!;
    await deleteBackup(fs.root, first.id);

    expect(outside()).toEqual(before);
  });
});

describe('createBackup when the drive misbehaves', () => {
  it('removes the unfinished snapshot and says the drive is full', async () => {
    const fs = makeDrive();
    const live = fs.peek(DB_PATH)!;
    // Room for the live database and a little more, not for a whole copy.
    fs.faults.quotaBytes = live.length + 1000;

    await expect(createBackup(fs.root, { reason: 'manual' })).rejects.toThrow(/drive is full/i);

    // No half-written snapshot is left in either vault, and the library is untouched.
    expect(fs.paths().filter((p) => p.includes('RBXPLORER'))).toEqual([]);
    expect(fs.peek(DB_PATH)).toEqual(live);
    expect((await listBackups(fs.root)).sets).toEqual([]);
  });

  it('keeps the one copy that fit when only the mirror runs out of room', async () => {
    const fs = makeDrive();
    const live = fs.peek(DB_PATH)!;
    // Enough for the live file plus one copy, not two.
    fs.faults.quotaBytes = live.length * 2 + 1500;

    const result = await createBackup(fs.root, { reason: 'manual' });
    expect(result.verifiedVaults).toEqual(['primary']);
    expect(result.warnings.join(' ')).toMatch(/drive is full/i);
    expect(fs.paths().some((p) => p.includes('RBXPLORER_SAFETY/') && p.endsWith('export.pdb'))).toBe(false);
  });

  it('reports an unplugged drive plainly and leaves nothing half-written', async () => {
    const fs = makeDrive();
    const live = fs.peek(DB_PATH)!;
    // The stick is pulled after the first file of the first copy is written.
    fs.faults.unplugAfterWrites = 1;

    await expect(createBackup(fs.root, { reason: 'manual' })).rejects.toThrow(
      /stopped responding.*plugged in/i
    );
    fs.faults.unplugged = false;
    expect(fs.peek(DB_PATH)).toEqual(live);
    // The unfinished folder has no backup.json, so it is not listed as a backup.
    expect((await listBackups(fs.root)).sets).toEqual([]);
  });

  it('prune:false keeps every older snapshot', async () => {
    const fs = makeDrive();
    for (let i = 0; i < 6; i++) {
      fs.seed(DB_PATH, fakeDb(i + 1));
      await createBackup(fs.root, { reason: 'manual', limit: 3, prune: false });
    }
    expect((await listBackups(fs.root)).sets).toHaveLength(6);
  });
});

describe('restoreBackup under failure', () => {
  it('puts the previous library back when the restored file does not read back', async () => {
    const fs = makeDrive();
    const { set } = await createBackup(fs.root, { reason: 'manual' });
    const current = fakeDb(50);
    fs.seed(DB_PATH, current);

    // Writes into PIONEER/rekordbox itself come back corrupted; the vaults are fine.
    fs.faults.corruptWritesMatchingPath = /^PIONEER\/rekordbox\/export\.pdb$/;
    await expect(restoreBackup(fs.root, set)).rejects.toThrow(/did not verify/);

    // The first write was corrupt and so was the rollback write: the message has to
    // say so rather than claim the drive is as it was.
    fs.faults.corruptWritesMatchingPath = undefined;
    const health = await listBackups(fs.root);
    const safety = health.sets.find((s) => s.reason === 'pre-restore');
    expect(safety).toBeTruthy();
    // ...and the pre-restore snapshot still holds exactly what was on the drive.
    expect(fs.peek(`RBXPLORER_BACKUPS/${safety!.id}/export.pdb`)).toEqual(current);
  });

  it('rolls back successfully when only the first restore write is bad', async () => {
    const fs = makeDrive();
    const original = fs.peek(DB_PATH)!;
    const { set } = await createBackup(fs.root, { reason: 'manual' });
    const current = fakeDb(50);
    fs.seed(DB_PATH, current);

    // Corrupt exactly one write to the live file, then behave.
    let corrupted = false;
    const real = fs.faults;
    Object.defineProperty(real, 'corruptWritesMatchingPath', {
      configurable: true,
      get() {
        if (corrupted) return undefined;
        return {
          test: (path: string) => {
            if (path === DB_PATH && !corrupted) {
              corrupted = true;
              return true;
            }
            return false;
          },
        } as RegExp;
      },
    });

    await expect(restoreBackup(fs.root, set)).rejects.toThrow(
      /files that were on the drive before are back and checked/
    );
    expect(fs.peek(DB_PATH)).toEqual(current);
    expect(fs.peek(DB_PATH)).not.toEqual(original);
  });

  it('cancels, touching nothing, when the current library cannot be saved first', async () => {
    const fs = makeDrive();
    const { set } = await createBackup(fs.root, { reason: 'manual' });
    const current = fakeDb(50);
    fs.seed(DB_PATH, current);
    fs.faults.failWritesMatching = /backup\.json$/;

    await expect(restoreBackup(fs.root, set)).rejects.toThrow(
      /cancelled before anything was changed/i
    );
    expect(fs.peek(DB_PATH)).toEqual(current);
  });

  it('refuses a damaged backup and leaves a good library alone', async () => {
    const fs = makeDrive({ withExt: true });
    const { set } = await createBackup(fs.root, { reason: 'manual' });
    const live = fakeDb(7);
    fs.seed(DB_PATH, live);
    // exportExt.pdb is damaged in BOTH copies; export.pdb is fine.
    fs.seed(`RBXPLORER_BACKUPS/${set.id}/exportExt.pdb`, new Uint8Array([0]));
    fs.seed(`PIONEER/rekordbox/RBXPLORER_SAFETY/${set.id}/exportExt.pdb`, new Uint8Array([0]));
    const liveExt = fs.peek(EXT_PATH)!;

    await expect(restoreBackup(fs.root, set)).rejects.toThrow(/fails its checksum/);
    expect(fs.peek(DB_PATH)).toEqual(live);
    expect(fs.peek(EXT_PATH)).toEqual(liveExt);
    // Nothing was snapshotted either: the check came first.
    expect((await listBackups(fs.root)).sets).toHaveLength(1);
  });

  it('refuses a manifest that names a file that is not a database', async () => {
    const fs = makeDrive();
    const { set } = await createBackup(fs.root, { reason: 'manual' });
    // exportLibrary.db used to be the example here; it is on the allow-list now
    // (OneLibrary), so the forged name is SQLite's rollback journal instead.
    fs.seed('PIONEER/rekordbox/exportLibrary.db-journal', new Uint8Array([9]));
    const forged = { ...set, files: [{ name: 'exportLibrary.db-journal', size: 1, sha256: 'x' }] };
    await expect(restoreBackup(fs.root, forged)).rejects.toThrow(/not a rekordbox database file/);
    expect(fs.peek('PIONEER/rekordbox/exportLibrary.db-journal')).toEqual(new Uint8Array([9]));
  });

  it('keeps the backup being restored and the pre-restore snapshot when rotating', async () => {
    const fs = makeDrive();
    const ids: string[] = [];
    for (let i = 0; i < 4; i++) {
      fs.seed(DB_PATH, fakeDb(i + 1));
      ids.push((await createBackup(fs.root, { reason: 'manual', limit: 20 })).set.id);
    }
    // Restore the OLDEST with a tight limit: it must survive the rotation.
    const oldest = (await listBackups(fs.root)).sets.find((s) => s.id === ids[0])!;
    const result = await restoreBackup(fs.root, oldest, { limit: 3 });
    const remaining = (await listBackups(fs.root)).sets.map((s) => s.id);
    expect(remaining).toContain(oldest.id);
    expect(remaining).toContain(result.safetySnapshotId);
  });

  it('removes only the half-restored file it had just created, when the drive had none', async () => {
    const fs = makeDrive();
    const { set } = await createBackup(fs.root, { reason: 'manual' });
    const dir = await (await fs.root.getDirectoryHandle('PIONEER')).getDirectoryHandle('rekordbox');
    await dir.removeEntry('export.pdb');
    fs.seed('PIONEER/rekordbox/exportLibrary.db', new Uint8Array([9]));
    fs.faults.corruptWritesMatchingPath = /^PIONEER\/rekordbox\/export\.pdb$/;

    await expect(restoreBackup(fs.root, set)).rejects.toThrow(/did not verify/);
    expect(fs.peek(DB_PATH)).toBeNull();
    expect(fs.peek('PIONEER/rekordbox/exportLibrary.db')).toEqual(new Uint8Array([9]));
  });

  it('works when the drive has no library at all (nothing to snapshot)', async () => {
    const fs = makeDrive();
    const original = fs.peek(DB_PATH)!;
    const { set } = await createBackup(fs.root, { reason: 'manual' });
    const dir = await (await fs.root.getDirectoryHandle('PIONEER')).getDirectoryHandle('rekordbox');
    await dir.removeEntry('export.pdb');

    const result = await restoreBackup(fs.root, set);
    expect(result.safetySnapshotId).toBeNull();
    expect(fs.peek(DB_PATH)).toEqual(original);
  });
});
