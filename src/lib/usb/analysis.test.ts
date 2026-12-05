/**
 * The cue-point archive: what goes into it, that it never costs a library
 * backup, that restore cannot touch it, and that recovery reads it back.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MemoryFileSystem } from '@/test/fixtures/memory-fs';
import { dat } from '@/test/fixtures/anlz-builder';
import { parseRekordboxDatabaseFromFile } from '@/lib/rekordbox-parser';
import { parseAnlz } from '@/lib/anlz';
import { attemptRecovery } from '@/lib/recovery';
import {
  ANALYSIS_ARCHIVE_NAME,
  ANALYSIS_INDEX_ENTRY,
  collectAnalysis,
  estimateAnalysis,
  extractCueSections,
  readStoredZip,
  walkAnlzSections,
} from './analysis';
import { createBackup, listBackups, openAnalysisArchive, restoreBackup } from './backup';

const REAL = new Uint8Array(readFileSync('src/test/fixtures/real/export.pdb'));
const PDB = 'PIONEER/rekordbox/export.pdb';
const U = 'PIONEER/USBANLZ/P001';
const PRIMARY = 'RBXPLORER_BACKUPS';
const MIRROR = 'PIONEER/rekordbox/RBXPLORER_SAFETY';

const be32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
const section = (tag: string, payload: number) => [...ascii(tag), ...be32(12), ...be32(12 + payload), ...new Array(payload).fill(7)];
/** An .EXT: a big waveform, two cue sections, another waveform. */
const ext = () => {
  const body = [...section('PWV5', 5000), ...section('PCO2', 40), ...section('PCO2', 24), ...section('PWV4', 3000)];
  return new Uint8Array([...ascii('PMAI'), ...be32(28), ...be32(28 + body.length), ...new Array(16).fill(0), ...body]);
};

async function realTracks() {
  const fs = new MemoryFileSystem();
  fs.seed(PDB, REAL);
  const rb = await (await fs.root.getDirectoryHandle('PIONEER')).getDirectoryHandle('rekordbox');
  return (await parseRekordboxDatabaseFromFile(await (await rb.getFileHandle('export.pdb')).getFile())).tracks;
}

/** A drive with the real library and analysis (with cues) for its first four tracks. */
async function driveWithCues() {
  const tracks = await realTracks();
  const fs = new MemoryFileSystem();
  fs.seed(PDB, REAL);
  tracks.slice(0, 4).forEach((t, i) => {
    fs.seed(`${U}/0000000${i}/ANLZ0000.DAT`, dat(t.filePath, [[0, 1000 + i], [1, 5000]]));
    fs.seed(`${U}/0000000${i}/ANLZ0000.EXT`, ext());
    fs.seed(`${U}/0000000${i}/ANLZ0000.2EX`, new Uint8Array(9000));
  });
  return fs;
}

describe('cutting an .EXT down to its cues', () => {
  it('keeps only PCO2, as a valid ANLZ file with its length patched', () => {
    const cut = extractCueSections(ext())!;
    expect(cut.cueSections).toBe(2);
    expect(cut.data.length).toBe(28 + 52 + 36);
    const walk = walkAnlzSections(cut.data);
    expect(walk.ok).toBe(true);
    expect(walk.truncated).toBe(false);
    expect(walk.sections.map((s) => s.tag)).toEqual(['PCO2', 'PCO2']);
    expect(new DataView(cut.data.buffer).getUint32(8, false)).toBe(cut.data.length);
  });

  it('refuses what is not ANLZ and survives lengths that lie', () => {
    expect(extractCueSections(new Uint8Array(100))).toBeNull();
    const lying = ext();
    new DataView(lying.buffer).setUint32(28 + 8, 0xfffffff0, false); // first section claims 4 GB
    const walk = walkAnlzSections(lying);
    expect(walk).toMatchObject({ ok: true, truncated: true });
    expect(walk.sections).toHaveLength(0);
    const zero = ext();
    new DataView(zero.buffer).setUint32(28 + 8, 0, false); // a zero length would loop forever
    expect(walkAnlzSections(zero).sections).toHaveLength(0);
  });
});

describe('collecting the archive', () => {
  it('keeps every .DAT whole, every .EXT cut down, no .2EX, at the original paths', async () => {
    const fs = await driveWithCues();
    const got = await collectAnalysis(fs.root);
    if (got.status !== 'captured') throw new Error(got.reason);
    expect(got.stats).toMatchObject({ datFiles: 4, extFiles: 4, cueSections: 8, extSkipped: 0 });
    const { entries, problems } = readStoredZip(got.zip);
    expect(problems).toEqual([]);
    expect(entries[0].path).toBe(ANALYSIS_INDEX_ENTRY);
    expect(entries.map((e) => e.path).filter((p) => /2EX$/.test(p))).toEqual([]);
    const one = entries.find((e) => e.path === `${U}/00000000/ANLZ0000.DAT`)!;
    expect([...one.data]).toEqual([...fs.peek(`${U}/00000000/ANLZ0000.DAT`)!]);
    expect(parseAnlz(one.data).cues).toHaveLength(2);
    // Far smaller than what is on the drive: the waveforms are gone.
    expect(got.zip.length).toBeLessThan(4 * 3000);
  });

  it('says why there is nothing, and never throws', async () => {
    const none = new MemoryFileSystem();
    none.seed(PDB, REAL);
    expect(await collectAnalysis(none.root)).toMatchObject({ status: 'skipped', code: 'absent' });
    expect(await estimateAnalysis(none.root)).toEqual({ status: 'absent' });
    const gone = await driveWithCues();
    gone.faults.unplugged = true;
    expect((await collectAnalysis(gone.root)).status).toBe('skipped');
    const stopped = new AbortController();
    stopped.abort();
    expect(await collectAnalysis((await driveWithCues()).root, { signal: stopped.signal })).toMatchObject({
      status: 'skipped',
      code: 'cancelled',
    });
  });

  it('reading a damaged ZIP reports the entry and keeps the rest', async () => {
    const got = await collectAnalysis((await driveWithCues()).root);
    if (got.status !== 'captured') throw new Error(got.reason);
    const bad = got.zip.slice();
    bad[bad.length >> 1] ^= 0xff;
    const { entries, problems } = readStoredZip(bad);
    expect(problems.length).toBeGreaterThan(0);
    expect(entries.length).toBeGreaterThan(0);
    expect(readStoredZip(new Uint8Array(5)).problems).toHaveLength(1);
  });
});

describe('a backup with cue points', () => {
  it('writes analysis.zip to both vaults, verified, and records it apart from the library files', async () => {
    const fs = await driveWithCues();
    const result = await createBackup(fs.root, { reason: 'manual', analysis: true });
    expect(result.analysis).toMatchObject({ captured: true, file: ANALYSIS_ARCHIVE_NAME, tracks: 4, cueSections: 8 });
    const id = result.set.id;
    expect(fs.peek(`${PRIMARY}/${id}/${ANALYSIS_ARCHIVE_NAME}`)).not.toBeNull();
    expect([...fs.peek(`${MIRROR}/${id}/${ANALYSIS_ARCHIVE_NAME}`)!]).toEqual([...fs.peek(`${PRIMARY}/${id}/${ANALYSIS_ARCHIVE_NAME}`)!]);
    const [listed] = (await listBackups(fs.root)).sets;
    expect(listed.analysis?.captured).toBe(true);
    // The archive is never a "file" of the snapshot: nothing can restore it.
    expect(listed.files.map((f) => f.name)).toEqual(['export.pdb']);
  });

  it('is not made unless asked for', async () => {
    const fs = await driveWithCues();
    const result = await createBackup(fs.root, { reason: 'manual' });
    expect(result.analysis).toBeUndefined();
    expect(fs.paths().some((p) => p.endsWith(ANALYSIS_ARCHIVE_NAME))).toBe(false);
  });

  it('a failed archive never fails the library backup, and says so', async () => {
    const fs = await driveWithCues();
    fs.faults.failWritesMatching = /^analysis\.zip$/;
    const result = await createBackup(fs.root, { reason: 'manual', analysis: true });
    expect(result.verifiedVaults).toHaveLength(2);
    expect(result.analysis).toMatchObject({ captured: false });
    expect(result.analysis!.reason).toContain('The library was backed up');
    expect((await listBackups(fs.root)).sets[0].analysis?.captured).toBe(false);
    expect(fs.paths().some((p) => p.endsWith(ANALYSIS_ARCHIVE_NAME))).toBe(false);
  });

  it('an archive that verifies in one vault only is kept there and the other copy is removed', async () => {
    const fs = await driveWithCues();
    fs.faults.corruptWritesMatchingPath = /RBXPLORER_SAFETY\/.*analysis\.zip$/;
    const result = await createBackup(fs.root, { reason: 'manual', analysis: true });
    expect(result.analysis?.captured).toBe(true);
    expect(result.warnings.join(' ')).toContain('only one of the two backup copies');
    expect(fs.peek(`${MIRROR}/${result.set.id}/${ANALYSIS_ARCHIVE_NAME}`)).toBeNull();
    expect((await openAnalysisArchive(fs.root))?.files).toBe(8);
  });

  it('a drive with no analysis folder still backs up, with the reason recorded', async () => {
    const fs = new MemoryFileSystem();
    fs.seed(PDB, REAL);
    const result = await createBackup(fs.root, { reason: 'manual', analysis: true });
    expect(result.analysis).toMatchObject({ captured: false });
    expect(result.analysis!.reason).toContain('no PIONEER/USBANLZ');
  });

  it('restore writes the library and nothing else', async () => {
    const fs = await driveWithCues();
    const { set } = await createBackup(fs.root, { reason: 'manual', analysis: true });
    const before = fs.paths().filter((p) => p.startsWith('PIONEER/USBANLZ')).length;
    for (const p of fs.paths().filter((x) => x.startsWith('PIONEER/USBANLZ'))) fs.seed(p, new Uint8Array(3));
    await restoreBackup(fs.root, set, { allowWorse: true });
    expect(fs.paths().filter((p) => p.startsWith('PIONEER/USBANLZ')).length).toBe(before);
    expect(fs.peek(`${U}/00000000/ANLZ0000.DAT`)!.length).toBe(3);
    expect(fs.peek(`PIONEER/rekordbox/${ANALYSIS_ARCHIVE_NAME}`)).toBeNull();
  });
});

describe('reading the archive back', () => {
  it('opens the newest verified archive as a read-only drive', async () => {
    const fs = await driveWithCues();
    await createBackup(fs.root, { reason: 'manual', analysis: true });
    const opened = await openAnalysisArchive(fs.root);
    expect(opened?.files).toBe(8);
    const pioneer = await opened!.root.getDirectoryHandle('PIONEER');
    expect((await pioneer.getDirectoryHandle('USBANLZ')).kind).toBe('directory');
  });

  it('passes over a damaged copy for the other vault, and gives null when both are damaged', async () => {
    const fs = await driveWithCues();
    const { set } = await createBackup(fs.root, { reason: 'manual', analysis: true });
    const a = `${PRIMARY}/${set.id}/${ANALYSIS_ARCHIVE_NAME}`;
    const b = `${MIRROR}/${set.id}/${ANALYSIS_ARCHIVE_NAME}`;
    const flip = (p: string) => {
      const bytes = fs.peek(p)!.slice();
      bytes[40] ^= 0xff;
      fs.seed(p, bytes);
    };
    flip(a);
    expect((await openAnalysisArchive(fs.root))?.files).toBe(8);
    flip(b);
    expect(await openAnalysisArchive(fs.root)).toBeNull();
    const empty = new MemoryFileSystem();
    expect(await openAnalysisArchive(empty.root)).toBeNull();
  });

  it('recovery reads cues from the archive when the analysis folder is gone, and says which day', async () => {
    const fs = await driveWithCues();
    const { set } = await createBackup(fs.root, { reason: 'manual', analysis: true });
    const lost = new MemoryFileSystem();
    for (const p of fs.paths()) if (!p.startsWith('PIONEER/USBANLZ')) lost.seed(p, fs.peek(p)!);
    const report = await attemptRecovery(lost.root);
    expect(report.xml).toContain('POSITION_MARK');
    expect(report.summary).toContain(`cue points for 4 of 6 tracks were read from the cue-point archive in the backup of ${set.createdAt.slice(0, 10)}`);
    expect(report.summary).toContain('anything set since is not there');
  });

  it('recovery never lets the archive overrule analysis files that are on the drive', async () => {
    const fs = await driveWithCues();
    await createBackup(fs.root, { reason: 'manual', analysis: true });
    const tracks = await realTracks();
    // Since the backup: the DJ moved a cue on track 0.
    fs.seed(`${U}/00000000/ANLZ0000.DAT`, dat(tracks[0].filePath, [[0, 424242]]));
    const report = await attemptRecovery(fs.root);
    expect(report.summary).not.toContain('cue-point archive');
    expect(report.summary).toContain('read from the analysis files on the drive');
    expect(report.best?.library?.tracks.find((t) => t.id === tracks[0].id)?.cues?.[0].timeMs).toBe(424242);
  });
});
