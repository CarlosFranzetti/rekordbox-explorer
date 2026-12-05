import { beforeEach, describe, expect, it } from 'vitest';
import { MemoryFileSystem } from '@/test/fixtures/memory-fs';
import {
  DATABASE_FILES,
  ONELIBRARY_DB,
  ONELIBRARY_SHM,
  ONELIBRARY_WAL,
  createBackup,
  findLibrariesInVaults,
  listBackups,
  restoreBackup,
  snapshotContents,
  verifyBackup,
} from './backup';
import { canWriteToDirectory, sha256Hex } from './fs';
import { BACKUP_FORMAT_VERSION } from '@/lib/version';

function bytes(seed: number, length = 2048): Uint8Array {
  const out = new Uint8Array(length);
  let x = (seed + 1) * 2654435761;
  for (let i = 0; i < out.length; i++) {
    x = (Math.imul(x, 1103515245) + 12345) >>> 0;
    out[i] = x >>> 24;
  }
  return out;
}

const DIR = 'PIONEER/rekordbox';
const P = {
  pdb: `${DIR}/export.pdb`,
  ext: `${DIR}/exportExt.pdb`,
  db: `${DIR}/${ONELIBRARY_DB}`,
  wal: `${DIR}/${ONELIBRARY_WAL}`,
  shm: `${DIR}/${ONELIBRARY_SHM}`,
};
const LIVE = [P.pdb, P.ext, P.db, P.wal, P.shm];

/** A drive with all five library files, each different from `generation` to `generation`. */
function fullDrive(generation = 0) {
  const fs = new MemoryFileSystem();
  LIVE.forEach((path, i) => fs.seed(path, bytes(generation * 10 + i)));
  return fs;
}

const snapshotOf = (fs: MemoryFileSystem) => LIVE.map((p) => fs.peek(p)?.slice() ?? null);
const stored = async (fs: MemoryFileSystem, id: string) =>
  (await listBackups(fs.root)).sets.find((s) => s.id === id)!;

describe('OneLibrary in a snapshot', () => {
  let fs: MemoryFileSystem;
  beforeEach(() => {
    fs = fullDrive();
  });

  it('captures exportLibrary.db with its -wal and -shm in BOTH vaults, hashes matching', async () => {
    const { set, verifiedVaults, warnings } = await createBackup(fs.root, { reason: 'manual' });
    expect(verifiedVaults).toEqual(['primary', 'mirror']);
    expect(warnings).toEqual([]);
    expect(set.formatVersion).toBe(BACKUP_FORMAT_VERSION);
    expect(BACKUP_FORMAT_VERSION).toBeGreaterThanOrEqual(2);
    expect(set.files.map((f) => f.name)).toEqual([...DATABASE_FILES]);

    for (const name of [ONELIBRARY_DB, ONELIBRARY_WAL, ONELIBRARY_SHM]) {
      const live = fs.peek(`${DIR}/${name}`)!;
      const record = set.files.find((f) => f.name === name)!;
      expect(record.sha256).toBe(await sha256Hex(live));
      expect(fs.peek(`RBXPLORER_BACKUPS/${set.id}/${name}`)).toEqual(live);
      expect(fs.peek(`${DIR}/RBXPLORER_SAFETY/${set.id}/${name}`)).toEqual(live);
    }
    expect((await verifyBackup(fs.root, set)).ok).toBe(true);
    expect(snapshotContents(set)).toEqual({ older: true, newer: true });
  });

  it('verifies the set as a set: a damaged -wal in both vaults makes the whole snapshot unusable', async () => {
    const { set } = await createBackup(fs.root, { reason: 'manual' });
    fs.seed(`RBXPLORER_BACKUPS/${set.id}/${ONELIBRARY_WAL}`, new Uint8Array([0]));
    // One vault still has a good -wal: fine.
    expect((await verifyBackup(fs.root, set)).ok).toBe(true);
    fs.seed(`${DIR}/RBXPLORER_SAFETY/${set.id}/${ONELIBRARY_WAL}`, new Uint8Array([0]));
    expect((await verifyBackup(fs.root, set)).ok).toBe(false);
    expect(await findLibrariesInVaults(fs.root)).toEqual([]);
  });

  it('captures only what is present: no -wal or -shm on the drive means none in the snapshot', async () => {
    const plain = new MemoryFileSystem();
    plain.seed(P.db, bytes(1));
    const { set } = await createBackup(plain.root, { reason: 'manual' });
    expect(set.files.map((f) => f.name)).toEqual([ONELIBRARY_DB]);
    expect(snapshotContents(set)).toEqual({ older: false, newer: true });
  });

  it('keeps a -wal without a -shm (the shm is rebuilt by SQLite, the wal is not)', async () => {
    const odd = new MemoryFileSystem();
    odd.seed(P.db, bytes(1));
    odd.seed(P.wal, bytes(2));
    const { set } = await createBackup(odd.root, { reason: 'manual' });
    expect(set.files.map((f) => f.name)).toEqual([ONELIBRARY_DB, ONELIBRARY_WAL]);
  });

  it('backs up a drive that has ONLY OneLibrary (no export.pdb) and restores it', async () => {
    const modern = new MemoryFileSystem();
    modern.seed(P.db, bytes(5));
    const { set, verifiedVaults } = await createBackup(modern.root, { reason: 'manual' });
    expect(verifiedVaults).toHaveLength(2);
    expect(set.files.map((f) => f.name)).toEqual([ONELIBRARY_DB]);

    modern.seed(P.db, bytes(6));
    await restoreBackup(modern.root, await stored(modern, set.id));
    expect(modern.peek(P.db)).toEqual(bytes(5));
    // No export.pdb was invented.
    expect(modern.peek(P.pdb)).toBeNull();
  });
});

describe('listing refuses what is not a library', () => {
  it('ignores a snapshot whose manifest holds a -wal without its database, or a duplicate name', async () => {
    const fs = fullDrive();
    const { set } = await createBackup(fs.root, { reason: 'manual' });
    const orphan = { ...set, id: 'orphan', files: set.files.filter((f) => f.name === ONELIBRARY_WAL) };
    fs.seed('RBXPLORER_BACKUPS/orphan/backup.json', new TextEncoder().encode(JSON.stringify(orphan)));
    const dupe = { ...set, id: 'dupe', files: [set.files[0], set.files[0]] };
    fs.seed('RBXPLORER_BACKUPS/dupe/backup.json', new TextEncoder().encode(JSON.stringify(dupe)));
    const { sets, warnings } = await listBackups(fs.root);
    expect(sets.map((s) => s.id)).toEqual([set.id]);
    expect(warnings.join(' ')).toMatch(/orphan/);
    expect(warnings.join(' ')).toMatch(/dupe/);
  });
});

describe('restoring the OneLibrary set', () => {
  it('writes the snapshot set back, and the pre-restore snapshot holds what was live', async () => {
    const fs = fullDrive(0);
    const { set } = await createBackup(fs.root, { reason: 'manual' });
    const wanted = snapshotOf(fs);
    // The library moves on: every file changes.
    LIVE.forEach((path, i) => fs.seed(path, bytes(100 + i)));
    const newer = snapshotOf(fs);

    const result = await restoreBackup(fs.root, await stored(fs, set.id));
    expect(result.restored).toEqual([...DATABASE_FILES]);
    expect(result.removed).toEqual([]);
    expect(snapshotOf(fs)).toEqual(wanted);

    const safety = result.safetySnapshotId!;
    LIVE.forEach((_, i) => {
      const name = DATABASE_FILES[i];
      expect(fs.peek(`RBXPLORER_BACKUPS/${safety}/${name}`)).toEqual(newer[i]);
    });
  });

  it('snapshot WITHOUT -wal/-shm: a stale live -wal and -shm are removed, after being snapshotted, and the restore is undoable', async () => {
    const fs = new MemoryFileSystem();
    fs.seed(P.db, bytes(1));
    const { set } = await createBackup(fs.root, { reason: 'manual' }); // db only
    // Live moves on and now has a journal holding committed changes.
    fs.seed(P.db, bytes(2));
    fs.seed(P.wal, bytes(3));
    fs.seed(P.shm, bytes(4));

    const result = await restoreBackup(fs.root, await stored(fs, set.id));
    expect(result.removed).toEqual([ONELIBRARY_WAL, ONELIBRARY_SHM]);
    expect(fs.peek(P.db)).toEqual(bytes(1));
    expect(fs.peek(P.wal)).toBeNull();
    expect(fs.peek(P.shm)).toBeNull();

    // The removed files were captured first, in both vaults.
    const safety = result.safetySnapshotId!;
    for (const root of ['RBXPLORER_BACKUPS', `${DIR}/RBXPLORER_SAFETY`]) {
      expect(fs.peek(`${root}/${safety}/${ONELIBRARY_WAL}`)).toEqual(bytes(3));
      expect(fs.peek(`${root}/${safety}/${ONELIBRARY_SHM}`)).toEqual(bytes(4));
    }
    // ...so restoring the safety snapshot brings the whole set back.
    const undone = await restoreBackup(fs.root, await stored(fs, safety));
    expect(undone.removed).toEqual([]);
    expect(fs.peek(P.db)).toEqual(bytes(2));
    expect(fs.peek(P.wal)).toEqual(bytes(3));
    expect(fs.peek(P.shm)).toEqual(bytes(4));
  });

  it('snapshot with a -wal but no -shm: the live -shm goes, the -wal is written', async () => {
    const fs = new MemoryFileSystem();
    fs.seed(P.db, bytes(1));
    fs.seed(P.wal, bytes(2));
    const { set } = await createBackup(fs.root, { reason: 'manual' });
    fs.seed(P.db, bytes(7));
    fs.seed(P.wal, bytes(8));
    fs.seed(P.shm, bytes(9));
    const result = await restoreBackup(fs.root, await stored(fs, set.id));
    expect(result.removed).toEqual([ONELIBRARY_SHM]);
    expect(fs.peek(P.db)).toEqual(bytes(1));
    expect(fs.peek(P.wal)).toEqual(bytes(2));
    expect(fs.peek(P.shm)).toBeNull();
  });

  it('present on the snapshot, absent on the drive: the files are simply created', async () => {
    const fs = fullDrive();
    const { set } = await createBackup(fs.root, { reason: 'manual' });
    const wanted = snapshotOf(fs);
    for (const p of [P.db, P.wal, P.shm]) {
      const dir = (await fs.root.getDirectoryHandle('PIONEER').then((d) => d.getDirectoryHandle('rekordbox')));
      await (dir as unknown as { removeEntry(n: string): Promise<void> }).removeEntry(p.split('/').pop()!);
    }
    await restoreBackup(fs.root, await stored(fs, set.id));
    expect(snapshotOf(fs)).toEqual(wanted);
  });

  it('an OLD (format 1, .pdb-only) snapshot lists, verifies and restores, and leaves a live OneLibrary alone', async () => {
    const fs = new MemoryFileSystem();
    fs.seed(P.pdb, bytes(1));
    fs.seed(P.ext, bytes(2));
    const { set } = await createBackup(fs.root, { reason: 'manual' });
    // Make it look as an earlier version wrote it.
    const old = { ...set, formatVersion: 1 };
    const manifest = new TextEncoder().encode(JSON.stringify(old, null, 2));
    fs.seed(`RBXPLORER_BACKUPS/${set.id}/backup.json`, manifest);
    fs.seed(`${DIR}/RBXPLORER_SAFETY/${set.id}/backup.json`, manifest);

    const listed = await stored(fs, set.id);
    expect(listed.formatVersion).toBe(1);
    expect(snapshotContents(listed)).toEqual({ older: true, newer: false });
    expect((await verifyBackup(fs.root, listed)).ok).toBe(true);

    // The drive has since gained a newer library, and the .pdb files changed.
    fs.seed(P.pdb, bytes(11));
    fs.seed(P.db, bytes(12));
    fs.seed(P.wal, bytes(13));
    fs.seed(P.shm, bytes(14));

    const result = await restoreBackup(fs.root, listed);
    expect(result.restored).toEqual(['export.pdb', 'exportExt.pdb']);
    expect(result.removed).toEqual([]);
    expect(fs.peek(P.pdb)).toEqual(bytes(1));
    expect(fs.peek(P.db)).toEqual(bytes(12));
    expect(fs.peek(P.wal)).toEqual(bytes(13));
    expect(fs.peek(P.shm)).toEqual(bytes(14));
  });
});

describe('the allow-list', () => {
  it('lists exactly the five library files, database before journal', () => {
    expect([...DATABASE_FILES]).toEqual([
      'export.pdb',
      'exportExt.pdb',
      'exportLibrary.db',
      'exportLibrary.db-wal',
      'exportLibrary.db-shm',
    ]);
  });

  it.each(['exportLibrary.db-journal', '../export.pdb', 'PIONEER/rekordbox/export.pdb', 'backup.json', 'exportLibrary.db '])(
    'refuses a manifest naming %s, touching nothing',
    async (name) => {
      const fs = fullDrive();
      const { set } = await createBackup(fs.root, { reason: 'manual' });
      const before = snapshotOf(fs);
      const forged = { ...(await stored(fs, set.id)), files: [{ name, size: 1, sha256: 'x' }] };
      await expect(restoreBackup(fs.root, forged)).rejects.toThrow(/not a rekordbox database file/);
      expect(snapshotOf(fs)).toEqual(before);
      expect((await listBackups(fs.root)).sets).toHaveLength(1); // no safety snapshot either
    }
  );

  it('still refuses a snapshot name that is a path', async () => {
    const fs = fullDrive();
    const { set } = await createBackup(fs.root, { reason: 'manual' });
    await expect(restoreBackup(fs.root, { ...set, id: '../x', vaults: ['primary'] })).rejects.toThrow(
      /not a backup name/
    );
  });
});

describe('a restore that goes wrong', () => {
  it('a failed write of the -wal rolls everything back, the .pdb files included', async () => {
    const fs = fullDrive(0);
    const { set } = await createBackup(fs.root, { reason: 'manual' });
    LIVE.forEach((path, i) => fs.seed(path, bytes(50 + i)));
    const before = snapshotOf(fs);

    // Only the live file: the vault copies of the safety snapshot must still write.
    fs.faults.failWritesMatchingPath = /^PIONEER\/rekordbox\/exportLibrary\.db-wal$/;
    await expect(restoreBackup(fs.root, await stored(fs, set.id))).rejects.toThrow(
      /Restore failed while writing "exportLibrary.db-wal"/
    );
    expect(snapshotOf(fs)).toEqual(before);
  });

  it('a failure after the stale journal was removed puts the journal back too', async () => {
    const fs = new MemoryFileSystem();
    fs.seed(P.pdb, bytes(1));
    fs.seed(P.db, bytes(2));
    const { set } = await createBackup(fs.root, { reason: 'manual' }); // no -wal, no -shm
    fs.seed(P.pdb, bytes(3));
    fs.seed(P.db, bytes(4));
    fs.seed(P.wal, bytes(5));
    fs.seed(P.shm, bytes(6));
    const live = [P.pdb, P.db, P.wal, P.shm];
    const before = live.map((p) => fs.peek(p)!.slice());

    // The database write fails once, after the journals are already gone.
    fs.faults.failNextWriteMatchingPath = /^PIONEER\/rekordbox\/exportLibrary\.db$/;
    await expect(restoreBackup(fs.root, await stored(fs, set.id))).rejects.toThrow(
      /Restore failed while writing "exportLibrary.db"/
    );
    expect(live.map((p) => fs.peek(p))).toEqual(before);
  });

  it('a damaged OneLibrary file in the snapshot aborts before anything, the live -wal included, is touched', async () => {
    const fs = fullDrive(0);
    const { set } = await createBackup(fs.root, { reason: 'manual' });
    LIVE.forEach((path, i) => fs.seed(path, bytes(70 + i)));
    const before = snapshotOf(fs);
    fs.seed(`RBXPLORER_BACKUPS/${set.id}/${ONELIBRARY_DB}`, new Uint8Array([0]));
    fs.seed(`${DIR}/RBXPLORER_SAFETY/${set.id}/${ONELIBRARY_DB}`, new Uint8Array([0]));
    await expect(restoreBackup(fs.root, await stored(fs, set.id))).rejects.toThrow(/fails its checksum/);
    expect(snapshotOf(fs)).toEqual(before);
    expect((await listBackups(fs.root)).sets).toHaveLength(1);
  });

  it('cancels, touching nothing, when the live set cannot be saved first', async () => {
    const fs = new MemoryFileSystem();
    fs.seed(P.db, bytes(1));
    const { set } = await createBackup(fs.root, { reason: 'manual' });
    fs.seed(P.db, bytes(2));
    fs.seed(P.wal, bytes(3));
    fs.faults.failWritesMatching = /^backup\.json$/;
    await expect(restoreBackup(fs.root, await stored(fs, set.id))).rejects.toThrow(/Restore cancelled/);
    expect(fs.peek(P.db)).toEqual(bytes(2));
    expect(fs.peek(P.wal)).toEqual(bytes(3));
  });
});

/** A handle with the read methods only, as virtual-fs.ts gives Firefox and Safari. */
function readOnly(dir: FileSystemDirectoryHandle): FileSystemDirectoryHandle {
  const refuse = () => {
    throw new DOMException('read-only', 'NotAllowedError');
  };
  return {
    kind: 'directory',
    name: dir.name,
    async getDirectoryHandle(name: string, options?: { create?: boolean }) {
      if (options?.create) refuse();
      return readOnly(await dir.getDirectoryHandle(name));
    },
    async getFileHandle(name: string, options?: { create?: boolean }) {
      if (options?.create) refuse();
      const handle = await dir.getFileHandle(name);
      return { kind: 'file', name, getFile: () => handle.getFile() };
    },
    entries() {
      return dir.entries();
    },
  } as unknown as FileSystemDirectoryHandle;
}

describe('findLibrariesInVaults', () => {
  const tick = () => new Promise((r) => setTimeout(r, 5));

  it('returns verified snapshots newest first, one entry per snapshot, with their details', async () => {
    const fs = new MemoryFileSystem();
    fs.seed(P.db, bytes(1));
    const first = await createBackup(fs.root, { reason: 'manual', stats: { tracks: 10, playlists: 2 } });
    await tick();
    fs.seed(P.pdb, bytes(2));
    const second = await createBackup(fs.root, { reason: 'first-open', stats: { tracks: 12 } });
    await tick();
    fs.seed(P.db, bytes(3));
    const third = await createBackup(fs.root, { reason: 'manual' });

    const found = await findLibrariesInVaults(fs.root);
    expect(found.map((l) => l.id)).toEqual([third.set.id, second.set.id, first.set.id]);
    expect(found[2]).toMatchObject({ reason: 'manual', trackCount: 10, playlistCount: 2, files: [ONELIBRARY_DB] });
    expect(found[1].files).toEqual(['export.pdb', ONELIBRARY_DB]);
    expect(found[1].reason).toBe('first-open');
    const file = await found[0].getFile(ONELIBRARY_DB);
    expect(new Uint8Array(await file!.arrayBuffer())).toEqual(bytes(3));
    expect(await found[2].getFile('export.pdb')).toBeNull();
  });

  it('falls back to the other vault when one copy is corrupt', async () => {
    const fs = fullDrive();
    const { set } = await createBackup(fs.root, { reason: 'manual' });
    fs.seed(`RBXPLORER_BACKUPS/${set.id}/export.pdb`, new Uint8Array([0])); // primary damaged
    fs.seed(`${DIR}/RBXPLORER_SAFETY/${set.id}/${ONELIBRARY_DB}`, new Uint8Array([0])); // mirror damaged elsewhere
    const [lib] = await findLibrariesInVaults(fs.root);
    expect(lib.id).toBe(set.id);
    expect(new Uint8Array(await (await lib.getFile('export.pdb'))!.arrayBuffer())).toEqual(bytes(0));
    expect(new Uint8Array(await (await lib.getFile(ONELIBRARY_DB))!.arrayBuffer())).toEqual(bytes(2));
  });

  it('leaves out a snapshot with a file that verifies in neither vault', async () => {
    const fs = fullDrive();
    const { set } = await createBackup(fs.root, { reason: 'manual' });
    fs.seed(`RBXPLORER_BACKUPS/${set.id}/${ONELIBRARY_WAL}`, new Uint8Array([0]));
    fs.seed(`${DIR}/RBXPLORER_SAFETY/${set.id}/${ONELIBRARY_WAL}`, new Uint8Array([0]));
    expect(await findLibrariesInVaults(fs.root)).toEqual([]);
  });

  it('finds a snapshot that exists in one vault only', async () => {
    const fs = fullDrive();
    fs.faults.failMkdirMatching = /RBXPLORER_SAFETY/;
    const { set } = await createBackup(fs.root, { reason: 'manual' });
    expect((await findLibrariesInVaults(fs.root)).map((l) => l.id)).toEqual([set.id]);
  });

  it('works on a handle with no write methods, and writes nothing', async () => {
    const fs = fullDrive();
    const { set } = await createBackup(fs.root, { reason: 'manual' });
    const writes = fs.writeCount;
    const paths = fs.paths();
    const ro = readOnly(fs.root);
    expect(canWriteToDirectory(ro)).toBe(false);

    const [lib] = await findLibrariesInVaults(ro);
    expect(lib.id).toBe(set.id);
    expect(new Uint8Array(await (await lib.getFile(ONELIBRARY_WAL))!.arrayBuffer())).toEqual(bytes(3));
    expect(fs.writeCount).toBe(writes);
    expect(fs.paths()).toEqual(paths);
  });

  it('returns an empty list for a drive with no backups, or one that is unplugged', async () => {
    const fs = fullDrive();
    expect(await findLibrariesInVaults(fs.root)).toEqual([]);
    fs.faults.unplugged = true;
    expect(await findLibrariesInVaults(fs.root)).toEqual([]);
  });
});
