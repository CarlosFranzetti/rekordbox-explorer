import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MemoryFileSystem } from '@/test/fixtures/memory-fs';
import { createZip, readStoredZip } from '@/lib/zip';
import { listBackups } from '@/lib/usb/backup';
import { rescueDrive } from './rescue';
import {
  DAMAGED_FILES_CAP,
  buildRescueZip,
  buildWhatToDo,
  collectDamagedFiles,
  contentFromResult,
  readRescueZip,
  saveRescueToDrive,
} from './rescue-package';

const real = new Uint8Array(readFileSync(resolve(__dirname, '../../test/fixtures/real/export.pdb')));
const DB = 'PIONEER/rekordbox/export.pdb';
const noTags = async () => ({});

async function damagedDriveWithBackup() {
  const fs = new MemoryFileSystem();
  fs.seed(DB, real);
  const { createBackup } = await import('@/lib/usb/backup');
  await createBackup(fs.root, { reason: 'manual' });
  fs.seed(DB, new Uint8Array(real.length));
  const result = await rescueDrive(fs.root, { readTags: noTags });
  return { fs, result };
}

describe('saving the rescue to the drive', () => {
  it('writes the package into the backup folder, after a Before rescue backup, and lists no stray snapshot', async () => {
    const { fs, result } = await damagedDriveWithBackup();
    const live = fs.peek(DB)!.slice();
    const saved = await saveRescueToDrive(fs.root, contentFromResult(result));

    expect(saved.folder).toMatch(/^RBXPLORER_BACKUPS\/RESCUE_/);
    const inFolder = fs.paths().filter((p) => p.startsWith(saved.folder + '/')).map((p) => p.slice(saved.folder.length + 1));
    expect(inFolder.sort()).toEqual(['WHAT-TO-DO.txt', 'library.xml', 'report.txt', 'rescue.json']);
    expect(new TextDecoder().decode(fs.peek(`${saved.folder}/library.xml`)!)).toContain('Demo Track 1');

    const { sets, warnings } = await listBackups(fs.root);
    expect(sets.find((s) => s.id === saved.backupId)?.label).toBe('Before rescue');
    expect(warnings).toEqual([]); // the rescue folder is not mistaken for a snapshot
    expect(saved.backupNote).toMatch(/backed up first/);
    expect(fs.peek(DB)).toEqual(live); // the library on the drive is never changed
    expect(new TextDecoder().decode(fs.peek(`${saved.folder}/report.txt`)!)).toMatch(/backed up first/);
  });

  it('a corrupted write is caught by the read-back, and the partial folder is removed', async () => {
    const { fs, result } = await damagedDriveWithBackup();
    fs.faults.corruptWritesMatchingPath = /RESCUE_.*library\.xml$/;
    await expect(saveRescueToDrive(fs.root, contentFromResult(result))).rejects.toThrow(
      /could not be saved on the drive, and the unfinished folder was removed/
    );
    expect(fs.paths().some((p) => p.includes('RESCUE_'))).toBe(false);
  });

  it('a drive with no library files is still given the package, and says nothing was backed up', async () => {
    const fs = new MemoryFileSystem();
    fs.seed('Contents/A/B/x.mp3', new Uint8Array([1, 2, 3]));
    const result = await rescueDrive(fs.root, { readTags: noTags });
    const saved = await saveRescueToDrive(fs.root, contentFromResult(result));
    expect(saved.backupId).toBeNull();
    expect(saved.backupNote).toMatch(/no library files/);
    expect(fs.paths().some((p) => p.startsWith(saved.folder))).toBe(true);
  });
});

describe('the rescue zip', () => {
  it('round trips, with the damaged files inside', async () => {
    const { fs, result } = await damagedDriveWithBackup();
    const damaged = await collectDamagedFiles(fs.root);
    expect(damaged.files.map((f) => f.path)).toEqual(['export.pdb']);
    const zip = await buildRescueZip(contentFromResult(result), damaged);
    expect(zip.name).toMatch(/^rekordbox-rescue-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.zip$/);
    expect(readStoredZip(zip.bytes).entries.map((e) => e.path)).toContain('damaged-library/export.pdb');

    const back = await readRescueZip(zip.bytes);
    if (!back.ok || !back.content) throw new Error(back.reason);
    expect(back.content.verdict).toEqual(result.verdict);
    expect(back.content.library!.tracks).toHaveLength(6);
    expect(back.content.library!.tracks[0].dateAdded).toBeInstanceOf(Date);
    expect(back.content.library!.tracks[0].dateAdded.getTime()).toBe(result.library!.tracks[0].dateAdded.getTime());
    expect(back.content.library!.playlists).toEqual(result.library!.playlists);
    expect(back.content.xml).toBe(result.xml);
  });

  it('leaves the damaged files out above the cap, and says so', async () => {
    const fs = new MemoryFileSystem();
    fs.seed(DB, new Uint8Array(DAMAGED_FILES_CAP + 1));
    const damaged = await collectDamagedFiles(fs.root);
    expect(damaged.files).toEqual([]);
    expect(damaged.leftOut).toEqual(['export.pdb']);
  });

  it('a damaged zip says so and is not opened', async () => {
    const { result } = await damagedDriveWithBackup();
    const zip = await buildRescueZip(contentFromResult(result));
    const bytes = zip.bytes.slice();
    const at = new TextDecoder('latin1').decode(bytes).indexOf('Demo Track 1');
    bytes[at] ^= 0xff;
    const back = await readRescueZip(bytes);
    expect(back.ok).toBe(false);
    if (!back.ok) expect(back.reason).toMatch(/damaged/);
  });

  it('a zip that is not ours, a compressed one, and not a zip at all each say so', async () => {
    const foreign = createZip([{ path: 'holiday.jpg', data: new Uint8Array([1, 2, 3]) }]);
    const r1 = await readRescueZip(foreign);
    expect(r1.ok).toBe(false);
    if (!r1.ok) expect(r1.reason).toMatch(/not made by the rescue/);

    const { result } = await damagedDriveWithBackup();
    const zip = (await buildRescueZip(contentFromResult(result))).bytes.slice();
    // Mark the first central-directory entry as deflated.
    const v = new DataView(zip.buffer);
    for (let i = 0; i < zip.length - 4; i++) {
      if (v.getUint32(i, true) === 0x02014b50) {
        v.setUint16(i + 10, 8, true);
        break;
      }
    }
    const r2 = await readRescueZip(zip);
    expect(r2.ok).toBe(false);
    if (!r2.ok) expect(r2.reason).toMatch(/compression/);

    const r3 = await readRescueZip(new TextEncoder().encode('hello'));
    expect(r3.ok).toBe(false);
    if (!r3.ok) expect(r3.reason).toMatch(/not a zip file/);
  });
});

describe('WHAT-TO-DO.txt', () => {
  it('has the counts, the steps, the cue caveat, and CRLF line endings only', async () => {
    const { result } = await damagedDriveWithBackup();
    const text = buildWhatToDo(contentFromResult(result));
    expect(text).toContain('Tracks:      all 6');
    expect(text).toContain('Playlists:   all 2');
    expect(text).toContain('Cue points:  none');
    expect(text).toMatch(/Preferences > Advanced > Database/);
    expect(text).toMatch(/Import Playlist/);
    expect(text).toMatch(/Point an XML at a new drive/);
    expect(text).toMatch(/has not checked that rekordbox reads them back/);
    expect(text).not.toMatch(/CDJ|works on/i);
    expect(text.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);
    expect(text.split('\r\n').length).toBeLessThanOrEqual(50);
  });
});
