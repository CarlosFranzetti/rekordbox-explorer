import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MemoryFileSystem } from '@/test/fixtures/memory-fs';
import { dat } from '@/test/fixtures/anlz-builder';
import { parseRekordboxDatabaseFromFile } from '@/lib/rekordbox-parser';
import type { RekordboxDatabase, Track, TrackCue } from '@/types/rekordbox';
import { attachAnalysis } from './attach-analysis';
import { attemptRecovery } from './index';

const real = new Uint8Array(readFileSync(resolve(__dirname, '../../test/fixtures/real/export.pdb')));
const PDB = 'PIONEER/rekordbox/export.pdb';
const U = 'PIONEER/USBANLZ/P001';

const track = (id: number, filePath: string, extra: Partial<Track> = {}): Track => ({
  id, title: `T${id}`, artist: '', album: '', genre: '', duration: 0, bpm: 0, key: '', rating: 0, bitrate: 0,
  filePath, dateAdded: new Date(0), ...extra,
});
const lib = (...tracks: Track[]): RekordboxDatabase => ({ tracks, playlists: [] });

/** A view of a drive on which any file under a matching path cannot be read, as on a flaky stick. */
function failingReads(dir: FileSystemDirectoryHandle, bad: RegExp, path = ''): FileSystemDirectoryHandle {
  const d = dir as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> };
  return {
    kind: 'directory',
    name: dir.name,
    getDirectoryHandle: (n: string) => dir.getDirectoryHandle(n),
    async *entries() {
      for await (const [name, h] of d.entries()) {
        const here = `${path}/${name}`;
        if (h.kind === 'directory') yield [name, failingReads(h as FileSystemDirectoryHandle, bad, here)];
        else if (bad.test(here)) yield [name, { kind: 'file', name, getFile: async () => { throw new Error('I/O error'); } }];
        else yield [name, h];
      }
    },
  } as unknown as FileSystemDirectoryHandle;
}

describe('attachAnalysis', () => {
  it('attaches cues and grid by path across NFD and case, without mutating the input', async () => {
    const fs = new MemoryFileSystem();
    fs.seed(`${U}/00000001/ANLZ0000.DAT`, dat('/CONTENTS/Beyoncé/lemonade/SORRY.MP3', [[0, 1000], [1, 2000]]));
    const input = lib(track(1, '/Contents/Beyoncé/Lemonade/Sorry.mp3'));
    const { db, report } = await attachAnalysis(fs.root, input);
    expect(db).not.toBe(input);
    expect(input.tracks[0].cues).toBeUndefined();
    expect(db.tracks[0].cues).toHaveLength(2);
    expect(db.tracks[0].cues![1]).toMatchObject({ kind: 'hot', hotCueNumber: 1, timeMs: 2000 });
    expect(db.tracks[0].beatGrid).toEqual([{ timeMs: 100, bpm: 128, beatInBar: 1 }]);
    expect(report).toMatchObject({
      analysisFiles: 1, matched: 1, tracksGivenCues: 1, tracksGivenGrid: 1, cuesAttached: 2,
      keptOwnCues: 0, unmatchedAnalysis: 0, unmatchedTracks: 0, failedReads: 0,
    });
  });

  it("keeps a track's own cues and never merges", async () => {
    const fs = new MemoryFileSystem();
    fs.seed(`${U}/00000001/ANLZ0000.DAT`, dat('/Contents/a.mp3', [[0, 1], [1, 2]]));
    const own: TrackCue[] = [{ kind: 'memory', timeMs: 777 }];
    const { db, report } = await attachAnalysis(fs.root, lib(track(1, '/Contents/a.mp3', { cues: own })));
    expect(db.tracks[0].cues).toEqual(own);
    expect(report).toMatchObject({ matched: 1, keptOwnCues: 1, tracksGivenCues: 0, cuesAttached: 0, tracksGivenGrid: 1 });
  });

  it('counts unmatched analysis and unmatched tracks', async () => {
    const fs = new MemoryFileSystem();
    fs.seed(`${U}/00000001/ANLZ0000.DAT`, dat('/Contents/a.mp3'));
    fs.seed(`${U}/00000002/ANLZ0000.DAT`, dat('/Contents/gone.mp3'));
    const { report } = await attachAnalysis(fs.root, lib(track(1, '/Contents/a.mp3'), track(2, '/Contents/b.mp3')));
    expect(report).toMatchObject({ matched: 1, unmatchedAnalysis: 1, unmatchedTracks: 1 });
  });

  it('counts a failing read and carries on', async () => {
    const fs = new MemoryFileSystem();
    fs.seed(`${U}/00000001/ANLZ0000.DAT`, dat('/Contents/a.mp3', [[0, 5]]));
    fs.seed(`${U}/00000002/ANLZ0000.DAT`, dat('/Contents/b.mp3', [[0, 5]]));
    const { db, report } = await attachAnalysis(failingReads(fs.root, /00000001/), lib(track(1, '/Contents/a.mp3'), track(2, '/Contents/b.mp3')));
    expect(report.failedReads).toBe(1);
    expect(report.matched).toBe(1);
    expect(db.tracks.filter((t) => t.cues).length).toBe(1);
  });

  it('skips oversized files and .2EX', async () => {
    const fs = new MemoryFileSystem();
    fs.seed(`${U}/00000001/ANLZ0000.DAT`, new Uint8Array(4 * 1024 * 1024 + 1));
    fs.seed(`${U}/00000002/ANLZ0000.2EX`, dat('/Contents/a.mp3', [[0, 5]]));
    const { report } = await attachAnalysis(fs.root, lib(track(1, '/Contents/a.mp3')));
    expect(report.matched).toBe(0);
  });

  it('stops on abort and returns the library unchanged', async () => {
    const fs = new MemoryFileSystem();
    for (let i = 0; i < 10; i++) fs.seed(`${U}/${i}/ANLZ0000.DAT`, dat(`/Contents/${i}.mp3`, [[0, 5]]));
    const ac = new AbortController();
    const input = lib(track(1, '/Contents/1.mp3'));
    const { db, report } = await attachAnalysis(fs.root, input, { signal: ac.signal, onProgress: () => ac.abort() });
    expect(db).toBe(input);
    expect(report.tracksGivenCues).toBe(0);
    expect(report.notes.join(' ')).toMatch(/stopped/i);
  });

  it('with no USBANLZ returns the same database and zeros', async () => {
    const fs = new MemoryFileSystem();
    fs.seed(PDB, real);
    const input = lib(track(1, '/Contents/a.mp3'));
    const { db, report } = await attachAnalysis(fs.root, input);
    expect(db).toBe(input);
    expect(report).toMatchObject({ analysisFiles: 0, matched: 0, cuesAttached: 0, unmatchedAnalysis: 0 });
  });

  it('reports progress', async () => {
    const fs = new MemoryFileSystem();
    for (let i = 0; i < 3; i++) fs.seed(`${U}/${i}/ANLZ0000.DAT`, dat(`/Contents/${i}.mp3`));
    const seen: number[] = [];
    await attachAnalysis(fs.root, lib(), { onProgress: (p) => seen.push(p.done) });
    expect(seen.at(-1)).toBe(3);
  });
});

describe('attemptRecovery with USBANLZ', () => {
  it('puts cues and tempo for matched tracks in the XML and says so', async () => {
    const seeded = new MemoryFileSystem();
    seeded.seed(PDB, real);
    const rb = await (await seeded.root.getDirectoryHandle('PIONEER')).getDirectoryHandle('rekordbox');
    const parsed = await parseRekordboxDatabaseFromFile(await (await rb.getFileHandle('export.pdb')).getFile());
    expect(parsed.tracks).toHaveLength(6);
    const fs = new MemoryFileSystem();
    fs.seed(PDB, real);
    parsed.tracks.slice(0, 4).forEach((t, i) =>
      fs.seed(`${U}/0000000${i}/ANLZ0000.DAT`, dat(t.filePath.toUpperCase(), [[0, 1000 + i], [1, 5000]]))
    );
    const seen: number[] = [];
    const report = await attemptRecovery(fs.root, { onProgress: (p) => seen.push(p.done) });
    expect(report.analysis).toMatchObject({ matched: 4, tracksGivenCues: 4, cuesAttached: 8, unmatchedTracks: 2 });
    expect(report.xml).toContain('POSITION_MARK');
    expect(report.xml).toContain('<TEMPO');
    expect(report.summary).toContain('Cue points for 4 of 6 tracks were read from the analysis files on the drive and are in the file.');
    expect(seen.length).toBeGreaterThan(0);
  });

  it('is unchanged when the drive has no USBANLZ', async () => {
    const fs = new MemoryFileSystem();
    fs.seed(PDB, real);
    const report = await attemptRecovery(fs.root);
    expect(report.analysis).toBeUndefined();
    expect(report.summary).toContain('Cue points and beat grids are not in this copy of the library');
    expect(report.xml).not.toContain('POSITION_MARK');
  });
});
