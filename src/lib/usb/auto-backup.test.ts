import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MemoryFileSystem, installWriteSupport } from '@/test/fixtures/memory-fs';
import { createBackup, listBackups, MAX_BACKUP_LIMIT } from './backup';
import { runAutoBackup } from './auto-backup';

/** A database that `assessPdb` calls complete: header, 2 pages, no blank pages. */
function validDb(seed: number): Uint8Array {
  const bytes = new Uint8Array(4096 * 2);
  let x = (seed + 3) * 2654435761;
  for (let i = 0; i < bytes.length; i++) {
    x = (Math.imul(x, 1103515245) + 12345) >>> 0;
    bytes[i] = (x >>> 24) | 1;
  }
  const view = new DataView(bytes.buffer);
  view.setUint32(0x04, 4096, true); // page size
  view.setUint32(0x08, 20, true); // tables
  view.setUint32(0x0c, 2, true); // next_unused_page
  // Every table starts and ends on page 1, as a tiny real library's would. The
  // file is measured against these, not against next_unused_page.
  for (let t = 0; t < 20; t++) {
    view.setUint32(0x1c + t * 16 + 8, 1, true); // first_page
    view.setUint32(0x1c + t * 16 + 12, 1, true); // last_page
  }
  // Page 1 starts as a real page does: four zero bytes, then its own index.
  view.setUint32(4096, 0, true);
  view.setUint32(4096 + 4, 1, true);
  return bytes;
}

const DB_PATH = 'PIONEER/rekordbox/export.pdb';

function drive(seed = 0) {
  const fs = new MemoryFileSystem();
  fs.seed(DB_PATH, validDb(seed));
  return fs;
}

const input = (fs: MemoryFileSystem, extra: { trackCount?: number; limit?: number } = {}) => ({
  root: fs.root,
  trackCount: extra.trackCount ?? 100,
  playlistCount: 5,
  limit: extra.limit,
});

describe('runAutoBackup', () => {
  let undo: () => void;
  beforeEach(() => {
    undo = installWriteSupport();
  });
  afterEach(() => undo());

  it('takes one snapshot, with reason first-open, the first time', async () => {
    const fs = drive();
    const outcome = await runAutoBackup(input(fs));

    expect(outcome.kind).toBe('created');
    const { sets } = await listBackups(fs.root);
    expect(sets).toHaveLength(1);
    expect(sets[0].reason).toBe('first-open');
    expect(sets[0].vaults).toEqual(['primary', 'mirror']);
    expect(sets[0].stats).toEqual({ tracks: 100, playlists: 5 });
  });

  it('makes no new snapshot when the library is byte-identical to the last one', async () => {
    const fs = drive();
    await runAutoBackup(input(fs));
    const again = await runAutoBackup(input(fs));
    const thirdTime = await runAutoBackup(input(fs));

    expect(again.kind).toBe('unchanged');
    expect(thirdTime.kind).toBe('unchanged');
    expect((await listBackups(fs.root)).sets).toHaveLength(1);
  });

  it('makes exactly one new snapshot when the library changed', async () => {
    const fs = drive();
    await runAutoBackup(input(fs));
    fs.seed(DB_PATH, validDb(1));

    const outcome = await runAutoBackup(input(fs));
    expect(outcome.kind).toBe('created');
    expect((await listBackups(fs.root)).sets).toHaveLength(2);

    expect((await runAutoBackup(input(fs))).kind).toBe('unchanged');
    expect((await listBackups(fs.root)).sets).toHaveLength(2);
  });

  it('does not copy again a library that equals an OLDER snapshot (a restored one)', async () => {
    const fs = drive(0);
    await runAutoBackup(input(fs));
    fs.seed(DB_PATH, validDb(1));
    await runAutoBackup(input(fs));
    // The user restores the first one by hand: live now equals the older snapshot.
    fs.seed(DB_PATH, validDb(0));

    expect((await runAutoBackup(input(fs))).kind).toBe('unchanged');
    expect((await listBackups(fs.root)).sets).toHaveLength(2);
  });

  it('does not trust a matching snapshot that no longer verifies', async () => {
    const fs = drive();
    const first = await runAutoBackup(input(fs));
    if (first.kind !== 'created') throw new Error('setup');
    // Both stored copies are damaged, though the manifest still matches the live file.
    fs.seed(`RBXPLORER_BACKUPS/${first.setId}/export.pdb`, new Uint8Array([1]));
    fs.seed(`PIONEER/rekordbox/RBXPLORER_SAFETY/${first.setId}/export.pdb`, new Uint8Array([1]));

    expect((await runAutoBackup(input(fs))).kind).toBe('created');
  });

  it('never throws: a failing drive becomes a failed outcome, and the library is untouched', async () => {
    const fs = drive();
    const live = fs.peek(DB_PATH)!;
    fs.faults.failWritesMatching = /./;

    const outcome = await runAutoBackup(input(fs));
    expect(outcome.kind).toBe('failed');
    expect(fs.peek(DB_PATH)).toEqual(live);
  });

  it('reports a full drive in words, not a stack trace', async () => {
    const fs = drive();
    fs.faults.quotaBytes = fs.peek(DB_PATH)!.length + 100;

    const outcome = await runAutoBackup(input(fs));
    expect(outcome).toMatchObject({ kind: 'failed' });
    expect(outcome.kind === 'failed' && outcome.message).toMatch(/drive is full/i);
  });

  it('reports an unplugged drive without throwing', async () => {
    const fs = drive();
    fs.faults.unplugged = true;
    const outcome = await runAutoBackup(input(fs));
    expect(outcome.kind).toBe('failed');
  });

  it('rotates normally when the library looks healthy', async () => {
    const fs = drive();
    for (let i = 0; i < 6; i++) {
      fs.seed(DB_PATH, validDb(i));
      await runAutoBackup(input(fs, { limit: 3 }));
    }
    expect((await listBackups(fs.root)).sets).toHaveLength(3);
  });

  it('keeps every older backup when the library looks damaged', async () => {
    const fs = drive();
    for (let i = 0; i < 3; i++) {
      fs.seed(DB_PATH, validDb(i));
      await runAutoBackup(input(fs, { limit: 3 }));
    }
    const before = (await listBackups(fs.root)).sets.map((s) => s.id);

    // Cut off mid-page: what a drive pulled during a write looks like.
    fs.seed(DB_PATH, validDb(9).slice(0, 4096 + 100));
    const outcome = await runAutoBackup(input(fs, { limit: 3 }));

    expect(outcome).toMatchObject({ kind: 'created' });
    expect(outcome.kind === 'created' && outcome.notRotatedBecause).toMatch(/truncated/);
    const after = (await listBackups(fs.root)).sets.map((s) => s.id);
    for (const id of before) expect(after).toContain(id);
  });

  it('keeps older backups when the library suddenly has far fewer tracks', async () => {
    const fs = drive();
    for (let i = 0; i < 3; i++) {
      fs.seed(DB_PATH, validDb(i));
      await runAutoBackup(input(fs, { limit: 3, trackCount: 1000 }));
    }
    fs.seed(DB_PATH, validDb(7));
    const outcome = await runAutoBackup(input(fs, { limit: 3, trackCount: 12 }));

    expect(outcome.kind === 'created' && outcome.notRotatedBecause).toMatch(/12 tracks/);
    expect((await listBackups(fs.root)).sets).toHaveLength(4);
  });

  it('stops adding unrotated backups at the hard ceiling and deletes nothing', async () => {
    const fs = drive();
    for (let i = 0; i < MAX_BACKUP_LIMIT; i++) {
      fs.seed(DB_PATH, validDb(i));
      await createBackup(fs.root, { reason: 'manual', limit: MAX_BACKUP_LIMIT });
    }
    fs.seed(DB_PATH, validDb(99).slice(0, 4096 + 10)); // damaged

    const outcome = await runAutoBackup(input(fs));
    expect(outcome).toMatchObject({ kind: 'skipped', reason: 'history-full' });
    expect((await listBackups(fs.root)).sets).toHaveLength(MAX_BACKUP_LIMIT);
  });

  it('does nothing for a read-only handle', async () => {
    const fs = drive();
    const readOnly = {
      kind: 'directory',
      name: 'USB',
      getDirectoryHandle: fs.root.getDirectoryHandle.bind(fs.root),
      getFileHandle: fs.root.getFileHandle.bind(fs.root),
      entries: fs.root.entries.bind(fs.root),
    } as unknown as FileSystemDirectoryHandle;

    const outcome = await runAutoBackup({ root: readOnly, trackCount: 1, playlistCount: 0 });
    expect(outcome).toMatchObject({ kind: 'skipped', reason: 'no-write-access' });
    expect(fs.paths().filter((p) => p.includes('RBXPLORER'))).toEqual([]);
  });

  it('does not prompt when permission was not granted', async () => {
    const fs = drive();
    const root = fs.root as unknown as { queryPermission: () => Promise<PermissionState> };
    root.queryPermission = async () => 'prompt';
    const outcome = await runAutoBackup({ root: root as unknown as FileSystemDirectoryHandle, trackCount: 1, playlistCount: 0 });
    expect(outcome).toMatchObject({ kind: 'skipped', reason: 'no-permission' });
  });

  it('skips a drive with no library files at all', async () => {
    // Was "no export.pdb" with a lone exportLibrary.db; that drive is a normal
    // modern export now and is backed up (see the OneLibrary tests below).
    const fs = new MemoryFileSystem();
    fs.seed('PIONEER/rekordbox/readme.txt', new Uint8Array([1]));
    const outcome = await runAutoBackup(input(fs));
    expect(outcome).toMatchObject({ kind: 'skipped', reason: 'no-database' });
  });

  describe('OneLibrary', () => {
    const DB = 'PIONEER/rekordbox/exportLibrary.db';
    const WAL = 'PIONEER/rekordbox/exportLibrary.db-wal';

    it('backs up a drive that has only OneLibrary, and does not call it doubtful', async () => {
      const fs = new MemoryFileSystem();
      fs.seed(DB, validDb(1));
      const outcome = await runAutoBackup(input(fs));
      expect(outcome).toMatchObject({ kind: 'created', notRotatedBecause: null });
      const { sets } = await listBackups(fs.root);
      expect(sets[0].files.map((f) => f.name)).toEqual(['exportLibrary.db']);
    });

    it('takes a snapshot when ONLY OneLibrary changed, and none when nothing changed', async () => {
      const fs = drive();
      fs.seed(DB, validDb(1));
      expect((await runAutoBackup(input(fs))).kind).toBe('created');
      expect((await runAutoBackup(input(fs))).kind).toBe('unchanged');
      expect((await listBackups(fs.root)).sets).toHaveLength(1);

      fs.seed(DB, validDb(2)); // export.pdb is untouched
      expect((await runAutoBackup(input(fs))).kind).toBe('created');
      expect((await listBackups(fs.root)).sets).toHaveLength(2);
      expect((await runAutoBackup(input(fs))).kind).toBe('unchanged');
    });

    it('notices a -wal appearing, and a -wal changing', async () => {
      const fs = drive();
      fs.seed(DB, validDb(1));
      await runAutoBackup(input(fs));
      fs.seed(WAL, validDb(5));
      expect((await runAutoBackup(input(fs))).kind).toBe('created');
      fs.seed(WAL, validDb(6));
      expect((await runAutoBackup(input(fs))).kind).toBe('created');
      expect((await runAutoBackup(input(fs))).kind).toBe('unchanged');
    });

    it('an old .pdb-only snapshot does not hide a drive that has since gained OneLibrary', async () => {
      const fs = drive();
      await createBackup(fs.root, { reason: 'manual' }); // holds export.pdb only
      fs.seed(DB, validDb(1));
      expect((await runAutoBackup(input(fs))).kind).toBe('created');
    });

    it('still rotates nothing when export.pdb is damaged, even beside a healthy OneLibrary', async () => {
      const fs = new MemoryFileSystem();
      fs.seed(DB, validDb(1));
      fs.seed(DB_PATH, new Uint8Array(4096 * 2)); // all-zero pages: never finished
      const outcome = await runAutoBackup(input(fs));
      expect(outcome).toMatchObject({ kind: 'created' });
      expect((outcome as { notRotatedBecause: string | null }).notRotatedBecause).toMatch(/export\.pdb/);
    });
  });
});
