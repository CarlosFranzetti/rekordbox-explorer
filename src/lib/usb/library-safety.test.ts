/**
 * The two ways a backup feature can destroy what it protects, pinned end to end:
 *
 *  1. "Back up now" on a damaged library used to rotate the good backups out,
 *     until every snapshot held only the damaged file.
 *  2. A restore used to replace a good library with an empty one, because the
 *     checksum of an empty file matches perfectly.
 *
 * Healthy libraries here are the real rekordbox export, copied.
 */
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { MemoryFileSystem } from '@/test/fixtures/memory-fs';
import {
  BackupRefusedError,
  MAX_BACKUP_LIMIT,
  RestoreRefusedError,
  createBackup,
  findLibrariesInVaults,
  listBackups,
  liveLibraryVerdict,
  previewRestore,
  restoreBackup,
  snapshotVerdict,
  type StoredBackup,
} from './backup';
import { describeLibrary, judgeLibrary } from './library-health';

const DB = 'PIONEER/rekordbox/export.pdb';
const EXT = 'PIONEER/rekordbox/exportExt.pdb';
const ONE = 'PIONEER/rekordbox/exportLibrary.db';
const REAL = new Uint8Array(readFileSync('src/test/fixtures/real/export.pdb'));
const REAL_EXT = new Uint8Array(readFileSync('src/test/fixtures/real/exportExt.pdb'));
const REAL_TRACKS = 6;

/** A different healthy library each time: the real export with its sequence number changed. */
function good(seed: number): Uint8Array {
  const bytes = REAL.slice();
  new DataView(bytes.buffer).setUint32(0x14, seed, true);
  return bytes;
}

/** SQLCipher stand-in: any non-empty bytes. It cannot be inspected, which is the point. */
const encrypted = (seed: number) => new Uint8Array(2048).map((_, i) => (i * 7 + seed) & 0xff);

const ids = async (fs: MemoryFileSystem) => (await listBackups(fs.root)).sets.map((s) => s.id);
const sizeOf = (fs: MemoryFileSystem, path: string) => fs.peek(path)?.length;

async function threeGood(fs: MemoryFileSystem) {
  const made: string[] = [];
  for (let i = 1; i <= 3; i++) {
    fs.seed(DB, good(i));
    made.push((await createBackup(fs.root, { reason: 'manual', limit: 3 })).set.id);
  }
  return made;
}

describe('BUG 1: a manual backup of a damaged library never rotates good backups out', () => {
  let fs: MemoryFileSystem;
  beforeEach(() => {
    fs = new MemoryFileSystem();
  });

  it('three presses on a zero-byte export.pdb keep all three good snapshots', async () => {
    const goodIds = await threeGood(fs);
    fs.seed(DB, new Uint8Array(0));

    for (let press = 1; press <= 3; press++) {
      const result = await createBackup(fs.root, { reason: 'manual', limit: 3 });
      expect(result.doubt).toMatch(/export\.pdb is empty/);
      expect(result.prunedIds).toEqual([]);
      expect(result.keptOlder).toBe(2 + press);
    }

    const after = await ids(fs);
    for (const id of goodIds) expect(after).toContain(id);
    expect(after).toHaveLength(6);
    // And the good ones really are still good.
    for (const id of goodIds) {
      expect(sizeOf(fs, `RBXPLORER_BACKUPS/${id}/export.pdb`)).toBe(REAL.length);
      expect(sizeOf(fs, `PIONEER/rekordbox/RBXPLORER_SAFETY/${id}/export.pdb`)).toBe(REAL.length);
    }
  });

  it('a truncated library is also kept-everything, and the snapshot says how cut short', async () => {
    const goodIds = await threeGood(fs);
    fs.seed(DB, good(9).slice(0, 8 * 4096));
    const result = await createBackup(fs.root, { reason: 'manual', limit: 3 });

    expect(result.doubt).toMatch(/truncated/);
    expect(result.prunedIds).toEqual([]);
    expect(describeLibrary(result.verdict, 'drive').headline).toBe(
      'The library on the drive is cut short: 8 of 45 pages'
    );
    for (const id of goodIds) expect(await ids(fs)).toContain(id);
  });

  it('a library with far fewer tracks than the last backup also keeps everything', async () => {
    await threeGood(fs);
    // Healthy file, but the screen says 6 tracks where the last good backup had 1000.
    const first = await createBackup(fs.root, { reason: 'manual', limit: 3, stats: { tracks: 1000 } });
    expect(first.doubt).toBeNull();
    const result = await createBackup(fs.root, { reason: 'manual', limit: 3, stats: { tracks: 12 } });
    expect(result.doubt).toMatch(/12 tracks where the last backup had 1000/);
    expect(result.prunedIds).toEqual([]);
  });

  it('a damaged snapshot does not become the baseline that hides a later shrink', async () => {
    fs.seed(DB, good(1));
    await createBackup(fs.root, { reason: 'manual', limit: 5, stats: { tracks: 1000 } });
    fs.seed(DB, new Uint8Array(0));
    await createBackup(fs.root, { reason: 'manual', limit: 5, stats: { tracks: 0 } });
    fs.seed(DB, good(2));
    const result = await createBackup(fs.root, { reason: 'manual', limit: 5, stats: { tracks: 20 } });
    expect(result.doubt).toMatch(/20 tracks where the last backup had 1000/);
  });

  it('refuses at the hard ceiling rather than delete anything, and says so', async () => {
    for (let i = 1; i <= MAX_BACKUP_LIMIT; i++) {
      fs.seed(DB, good(i));
      await createBackup(fs.root, { reason: 'manual', limit: MAX_BACKUP_LIMIT });
    }
    const before = await ids(fs);
    expect(before).toHaveLength(MAX_BACKUP_LIMIT);
    fs.seed(DB, new Uint8Array(0));

    const attempt = createBackup(fs.root, { reason: 'manual', limit: MAX_BACKUP_LIMIT });
    await expect(attempt).rejects.toBeInstanceOf(BackupRefusedError);
    await expect(attempt).rejects.toThrow(/No backup was made.*empty.*20 backups.*Nothing was changed or deleted/s);
    expect(await ids(fs)).toEqual(before);
  });

  it('a healthy library still rotates normally', async () => {
    await threeGood(fs);
    fs.seed(DB, good(4));
    const result = await createBackup(fs.root, { reason: 'manual', limit: 3 });
    expect(result.doubt).toBeNull();
    expect(result.prunedIds).toHaveLength(1);
    expect(await ids(fs)).toHaveLength(3);
  });

  it('records the verdict in the manifest, beside whatever the screen said', async () => {
    fs.seed(DB, new Uint8Array(0));
    const { set } = await createBackup(fs.root, {
      reason: 'manual',
      stats: { tracks: 3180, playlists: 40 },
    });
    expect(set.health).toMatchObject({ version: 1, level: 0 });
    expect(set.health!.files).toEqual([{ name: 'export.pdb', bytes: 0, health: 'unreadable' }]);
    // The screen's 3,180 is kept as what was asked for, but it is `health` that
    // says the file holds nothing, and what the next backup is compared against.
    expect(set.stats).toEqual({ tracks: 3180, playlists: 40 });

    const stored = JSON.parse(new TextDecoder().decode(fs.peek(`RBXPLORER_BACKUPS/${set.id}/backup.json`)!));
    expect(stored.health.level).toBe(0);
    expect((await listBackups(fs.root)).sets[0].health?.level).toBe(0);
  });

  it('a healthy snapshot records its tracks and playlists from the file', async () => {
    fs.seed(DB, good(1));
    const { set } = await createBackup(fs.root, { reason: 'manual' });
    expect(set.health).toMatchObject({ level: 2, tracks: REAL_TRACKS });
    expect(set.health!.files[0]).toMatchObject({ name: 'export.pdb', health: 'ok', pagesPresent: 45 });
  });

  describe('OneLibrary', () => {
    it('OneLibrary alone, not empty, is not doubtful and rotates', async () => {
      for (let i = 1; i <= 4; i++) {
        fs.seed(ONE, encrypted(i));
        const r = await createBackup(fs.root, { reason: 'manual', limit: 3 });
        expect(r.doubt).toBeNull();
      }
      expect(await ids(fs)).toHaveLength(3);
    });

    it('an empty OneLibrary is doubtful', async () => {
      fs.seed(ONE, encrypted(1));
      await createBackup(fs.root, { reason: 'manual', limit: 3 });
      fs.seed(ONE, new Uint8Array(0));
      const r = await createBackup(fs.root, { reason: 'manual', limit: 3 });
      expect(r.doubt).toMatch(/exportLibrary\.db is empty/);
      expect(r.prunedIds).toEqual([]);
    });

    it('an EMPTY export.pdb beside a non-empty OneLibrary is not called healthy', async () => {
      fs.seed(DB, new Uint8Array(0));
      fs.seed(ONE, encrypted(1));
      const r = await createBackup(fs.root, { reason: 'manual' });
      expect(r.doubt).toMatch(/export\.pdb is empty/);
      expect(r.verdict.level).toBe(0);
      const words = describeLibrary(r.verdict, 'backup');
      expect(words.headline).toBe('The library for older players in this backup is empty');
      expect(words.caveat).toMatch(/encrypted/);
    });

    it('a sound export.pdb beside OneLibrary says what cannot be checked', async () => {
      fs.seed(DB, good(1));
      fs.seed(ONE, encrypted(1));
      const r = await createBackup(fs.root, { reason: 'manual' });
      expect(r.doubt).toBeNull();
      const words = describeLibrary(r.verdict, 'backup');
      expect(words.headline).toBe(`Library looks complete · ${REAL_TRACKS} tracks`);
      expect(words.caveat).toMatch(/encrypted/);
    });

    it('OneLibrary only reads as unchecked, never as "complete"', async () => {
      fs.seed(ONE, encrypted(1));
      const r = await createBackup(fs.root, { reason: 'manual' });
      expect(describeLibrary(r.verdict, 'backup').headline).toMatch(/OneLibrary only: not empty, but its contents cannot be checked/);
    });
  });
});

describe('BUG 2: a restore never silently replaces a good library with a worse one', () => {
  let fs: MemoryFileSystem;
  beforeEach(() => {
    fs = new MemoryFileSystem();
  });

  /** Back up a good library, zero the live one, restore the good one: leaves a 0-byte "saved before a restore" snapshot. */
  async function reproduce() {
    fs.seed(DB, good(1));
    const goodSet = (await createBackup(fs.root, { reason: 'manual' })).set;
    fs.seed(DB, new Uint8Array(0));
    const restored = await restoreBackup(fs.root, goodSet);
    expect(fs.peek(DB)).toEqual(good(1));
    const saved = (await listBackups(fs.root)).sets.find((s) => s.id === restored.safetySnapshotId)!;
    expect(saved.reason).toBe('pre-restore');
    return { goodSet, saved };
  }

  it('restoring the zero-byte pre-restore snapshot over a good library is refused, and nothing changes', async () => {
    const { saved } = await reproduce();
    const before = await ids(fs);

    const attempt = restoreBackup(fs.root, saved);
    await expect(attempt).rejects.toBeInstanceOf(RestoreRefusedError);
    await expect(attempt).rejects.toThrow(
      /In the backup: The library in this backup is empty\. On the drive now: Library looks complete · 6 tracks\. Restoring it would make things worse, so nothing was changed.*Restore it anyway/s
    );
    expect(fs.peek(DB)).toEqual(good(1)); // not a byte of the live library moved
    expect(await ids(fs)).toEqual(before); // and no extra snapshot was made for a refused restore
  });

  it('"Restore it anyway" does it, after saving what was on the drive first', async () => {
    const { saved } = await reproduce();
    const before = await ids(fs);

    const result = await restoreBackup(fs.root, saved, { allowWorse: true });
    expect(sizeOf(fs, DB)).toBe(0);
    expect(result.safetySnapshotId).not.toBeNull();
    expect(await ids(fs)).toHaveLength(before.length + 1);
    // The library that was replaced is recoverable.
    const safety = (await listBackups(fs.root)).sets.find((s) => s.id === result.safetySnapshotId)!;
    expect(safety.health).toMatchObject({ level: 2, tracks: REAL_TRACKS });
    expect(fs.peek(`RBXPLORER_BACKUPS/${safety.id}/export.pdb`)).toEqual(good(1));
  });

  it('a healthy snapshot over a damaged live library is one plain restore, as before', async () => {
    fs.seed(DB, good(1));
    const goodSet = (await createBackup(fs.root, { reason: 'manual' })).set;
    fs.seed(DB, good(5).slice(0, 8 * 4096));
    await expect(restoreBackup(fs.root, goodSet)).resolves.toMatchObject({ restored: ['export.pdb'] });
    expect(fs.peek(DB)).toEqual(good(1));
  });

  it('two damaged libraries are not "worse": allowed, and the preview says the backup is damaged', async () => {
    fs.seed(DB, new Uint8Array(0));
    const emptySet = (await createBackup(fs.root, { reason: 'manual' })).set;
    fs.seed(DB, good(5).slice(0, 8 * 4096));
    const preview = await previewRestore(fs.root, emptySet);
    expect(preview).toMatchObject({ worse: true }); // empty is worse than cut short
    fs.seed(DB, new Uint8Array(0));
    expect(await previewRestore(fs.root, emptySet)).toMatchObject({ worse: false, backupDoubtful: true });
    await expect(restoreBackup(fs.root, emptySet)).resolves.toBeDefined();
  });

  it('judges the bytes, not the manifest: a snapshot made before verdicts existed is judged on demand', async () => {
    const { saved } = await reproduce();
    // Strip the recorded verdict from both vaults, as an older version of the app wrote them.
    for (const path of [`RBXPLORER_BACKUPS/${saved.id}`, `PIONEER/rekordbox/RBXPLORER_SAFETY/${saved.id}`]) {
      const manifest = JSON.parse(new TextDecoder().decode(fs.peek(`${path}/backup.json`)!));
      delete manifest.health;
      fs.seed(`${path}/backup.json`, new TextEncoder().encode(JSON.stringify(manifest)));
    }
    const old = (await listBackups(fs.root)).sets.find((s) => s.id === saved.id)!;
    expect(old.health).toBeUndefined();

    const computed = await snapshotVerdict(fs.root, old);
    expect(computed).toMatchObject({ level: 0 });
    expect(describeLibrary(computed!, 'backup').headline).toBe('The library in this backup is empty');
    await expect(restoreBackup(fs.root, old)).rejects.toBeInstanceOf(RestoreRefusedError);
    expect(fs.peek(DB)).toEqual(good(1));
  });

  it('computes a verdict with counts for an old healthy snapshot', async () => {
    fs.seed(DB, good(1));
    const { set } = await createBackup(fs.root, { reason: 'manual' });
    const old: StoredBackup = { ...set, health: undefined };
    expect(await snapshotVerdict(fs.root, old)).toMatchObject({ level: 2, tracks: REAL_TRACKS });
  });

  it('the live library gets the same words', async () => {
    fs.seed(DB, good(1));
    const live = await liveLibraryVerdict(fs.root);
    expect(describeLibrary(live!, 'drive').headline).toBe(`Library looks complete · ${REAL_TRACKS} tracks`);
    fs.seed(DB, new Uint8Array(0));
    expect(describeLibrary((await liveLibraryVerdict(fs.root))!, 'drive').headline).toBe(
      'The library on the drive is empty'
    );
  });

  describe('OneLibrary and mixed snapshots', () => {
    it('an empty OneLibrary in the backup is refused over a non-empty live one', async () => {
      fs.seed(ONE, new Uint8Array(0));
      const emptyOne = (await createBackup(fs.root, { reason: 'manual' })).set;
      fs.seed(ONE, encrypted(3));
      const attempt = restoreBackup(fs.root, emptyOne);
      await expect(attempt).rejects.toBeInstanceOf(RestoreRefusedError);
      expect(fs.peek(ONE)).toEqual(encrypted(3));
    });

    it('a non-empty OneLibrary backup restores over a non-empty one: nothing to judge but "not empty"', async () => {
      fs.seed(ONE, encrypted(1));
      const set = (await createBackup(fs.root, { reason: 'manual' })).set;
      fs.seed(ONE, encrypted(2));
      await expect(restoreBackup(fs.root, set)).resolves.toMatchObject({ restored: ['exportLibrary.db'] });
      expect(fs.peek(ONE)).toEqual(encrypted(1));
    });

    it('a backup with an empty export.pdb is refused even though its OneLibrary is fine', async () => {
      fs.seed(DB, new Uint8Array(0));
      fs.seed(ONE, encrypted(1));
      const mixed = (await createBackup(fs.root, { reason: 'manual' })).set;
      fs.seed(DB, good(1));
      fs.seed(ONE, encrypted(2));

      const attempt = restoreBackup(fs.root, mixed);
      await expect(attempt).rejects.toBeInstanceOf(RestoreRefusedError);
      await expect(attempt).rejects.toThrow(/older players in this backup is empty/);
      expect(fs.peek(DB)).toEqual(good(1));
      expect(fs.peek(ONE)).toEqual(encrypted(2)); // not even the good half was written

      await restoreBackup(fs.root, mixed, { allowWorse: true });
      expect(sizeOf(fs, DB)).toBe(0);
      expect(fs.peek(ONE)).toEqual(encrypted(1));
    });

    it('a backup that holds no export.pdb cannot make the drive\'s export.pdb worse', async () => {
      fs.seed(ONE, encrypted(1));
      const set = (await createBackup(fs.root, { reason: 'manual' })).set;
      fs.seed(DB, good(1));
      await expect(restoreBackup(fs.root, set)).resolves.toBeDefined();
      expect(fs.peek(DB)).toEqual(good(1));
    });

    it('an empty exportExt.pdb in the backup is refused over a good one', async () => {
      fs.seed(DB, good(1));
      fs.seed(EXT, new Uint8Array(0));
      const set = (await createBackup(fs.root, { reason: 'manual' })).set;
      fs.seed(EXT, REAL_EXT);
      await expect(restoreBackup(fs.root, set)).rejects.toBeInstanceOf(RestoreRefusedError);
      expect(fs.peek(EXT)).toEqual(REAL_EXT);
    });
  });

  it('does not rotate after a restore that put a doubtful library on the drive', async () => {
    for (let i = 1; i <= 3; i++) {
      fs.seed(DB, good(i));
      await createBackup(fs.root, { reason: 'manual', limit: 3 });
    }
    fs.seed(DB, new Uint8Array(0));
    const emptySet = (await createBackup(fs.root, { reason: 'manual', limit: 3 })).set;
    fs.seed(DB, good(9));
    const before = await ids(fs);
    const result = await restoreBackup(fs.root, emptySet, { allowWorse: true, limit: 3 });
    expect(result.prunedIds).toEqual([]);
    for (const id of before) expect(await ids(fs)).toContain(id);
  });
});

describe('findLibrariesInVaults exposes the verdict', () => {
  it('recorded for new snapshots, computed (without counts) for old ones, so empty ones can be skipped', async () => {
    const fs = new MemoryFileSystem();
    fs.seed(DB, good(1));
    const healthy = (await createBackup(fs.root, { reason: 'manual' })).set;
    fs.seed(DB, new Uint8Array(0));
    const empty = (await createBackup(fs.root, { reason: 'manual' })).set;
    for (const path of [`RBXPLORER_BACKUPS/${empty.id}`, `PIONEER/rekordbox/RBXPLORER_SAFETY/${empty.id}`]) {
      const manifest = JSON.parse(new TextDecoder().decode(fs.peek(`${path}/backup.json`)!));
      delete manifest.health;
      fs.seed(`${path}/backup.json`, new TextEncoder().encode(JSON.stringify(manifest)));
    }

    const found = await findLibrariesInVaults(fs.root);
    const byId = new Map(found.map((l) => [l.id, l]));
    expect(byId.get(healthy.id)!.health).toMatchObject({ level: 2, tracks: REAL_TRACKS });
    expect(byId.get(empty.id)!.health).toMatchObject({ level: 0 });
  });
});

describe('judgeLibrary', () => {
  it('never throws on garbage and calls it doubtful', async () => {
    const v = await judgeLibrary([{ name: 'export.pdb', bytes: new Uint8Array([1, 2, 3]) }]);
    expect(v.level).toBe(1);
  });
});
