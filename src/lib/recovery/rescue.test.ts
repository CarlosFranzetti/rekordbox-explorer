import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MemoryFileSystem } from '@/test/fixtures/memory-fs';
import { dat } from '@/test/fixtures/anlz-builder';
import { createBackup } from '@/lib/usb/backup';
import type { Track } from '@/types/rekordbox';
import type { TagReader } from './rebuild';
import { LIBRARY_WRITERS, amountWords, mergeRescue, rescueDrive, type RescueProgress } from './rescue';

const real = new Uint8Array(readFileSync(resolve(__dirname, '../../test/fixtures/real/export.pdb')));
const DB = 'PIONEER/rekordbox/export.pdb';
const tags: TagReader = async (_f, name) => ({ title: `Tagged ${name}`, artist: 'A', bytesRead: 4 });
const audio = new Uint8Array([1, 2, 3, 4]);

const track = (id: number, filePath: string, extra: Partial<Track> = {}): Track => ({
  id,
  title: `t${id}`,
  artist: '',
  album: '',
  genre: '',
  duration: 0,
  bpm: 0,
  key: '',
  rating: 0,
  bitrate: 0,
  filePath,
  dateAdded: new Date(0),
  ...extra,
});

describe('amountWords', () => {
  it('says all, some (n of m), none', () => {
    expect(amountWords({ kind: 'all', n: 6 })).toBe('all 6');
    expect(amountWords({ kind: 'some', n: 2, of: 3 })).toBe('some (2 of 3)');
    expect(amountWords({ kind: 'some', n: 2, of: 6 }, 'tracks')).toBe('some (2 of 6 tracks)');
    expect(amountWords({ kind: 'none' })).toBe('none');
  });
});

describe('rescueDrive', () => {
  it('a healthy drive: everything back from the library itself, music files not read', async () => {
    const fs = new MemoryFileSystem();
    fs.seed(DB, real);
    const steps: RescueProgress[] = [];
    const scan = vi.fn();
    const r = await rescueDrive(fs.root, { readTags: tags, onProgress: (p) => steps.push(p), routes: { scanDrive: scan } });
    expect(scan).not.toHaveBeenCalled();
    expect(r.verdict.tracks).toEqual({ kind: 'all', n: 6 });
    expect(r.verdict.playlists).toEqual({ kind: 'all', n: 2 });
    expect(r.verdict.cues).toEqual({ kind: 'none' });
    expect(r.verdict.from).toMatch(/the library on the drive itself/);
    expect(r.verdict.cameBack).toBe('Tracks: all 6. Playlists: all 2. Cue points: none.');
    expect(r.verdict.missing).toMatch(/No cue points/);
    expect(r.xml).toContain('Demo Track 1');
    expect(r.rebuild).toBeNull();
    expect(steps[0].label).toBe('Looking for copies of your library');
    expect(steps.at(-1)?.label).toBe('Putting it together');
    // The trail carries whatever attemptRecovery said, word for word.
    expect(r.details[0]).toBe(`Searching the drive: ${r.recovery!.summary}`);
  });

  it('a zeroed library with a good backup in the vault: the backup, said in everyday words', async () => {
    const fs = new MemoryFileSystem();
    fs.seed(DB, real);
    await createBackup(fs.root, { reason: 'manual' });
    fs.seed(DB, new Uint8Array(real.length));
    const r = await rescueDrive(fs.root, { readTags: tags });
    expect(r.verdict.tracks).toEqual({ kind: 'all', n: 6 });
    expect(r.verdict.playlists).toEqual({ kind: 'all', n: 2 });
    expect(r.verdict.from).toMatch(/^From a backup made by this app on /);
    expect(r.verdict.from).not.toMatch(/pdb|xml|onelibrary|engine/i);
    expect(r.verdict.tip).toMatch(/Backups/);
    expect(r.details.some((d) => /export\.pdb/.test(d))).toBe(true);
  });

  it('nothing but music files: the rebuild is used, and playlists are none', async () => {
    const fs = new MemoryFileSystem();
    fs.seed('Contents/Artist/Album/one.mp3', audio);
    fs.seed('Contents/Artist/Album/two.mp3', audio);
    fs.seed('PIONEER/USBANLZ/P001/00000001/ANLZ0000.DAT', dat('/Contents/Artist/Album/one.mp3', [[0, 1000]]));
    const r = await rescueDrive(fs.root, { readTags: tags });
    expect(r.rebuild?.audioFiles).toBe(2);
    expect(r.library?.playlists).toEqual([]);
    expect(r.verdict.tracks).toEqual({ kind: 'all', n: 2 });
    expect(r.verdict.playlists).toEqual({ kind: 'none' });
    expect(r.verdict.cues).toEqual({ kind: 'some', n: 1, of: 2 });
    expect(r.verdict.cameBack).toMatch(/Playlists: none/);
    expect(r.verdict.missing).toMatch(/No playlists: they only ever lived in the library files/);
    expect(r.verdict.from).toMatch(/music files/);
    expect(r.xml).toContain('one.mp3');
  });

  it('a route that throws does not stop the rest', async () => {
    const fs = new MemoryFileSystem();
    fs.seed('Contents/Artist/Album/one.mp3', audio);
    const r = await rescueDrive(fs.root, {
      readTags: tags,
      routes: {
        attemptRecovery: async () => {
          throw new Error('boom');
        },
      },
    });
    expect(r.details).toContain('Searching the drive for copies of the library failed: boom');
    expect(r.verdict.tracks).toEqual({ kind: 'all', n: 1 });
    expect(r.recovery).toBeNull();

    const r2 = await rescueDrive(fs.root, {
      readTags: tags,
      routes: {
        scanDrive: async () => {
          throw new Error('bang');
        },
      },
    });
    expect(r2.details).toContain('Reading the music files failed: bang');
    expect(r2.verdict.recovered).toBe(false);
    expect(r2.verdict.missing).toMatch(/Nothing came back/);
  });

  it('shows sources and sentences it has never heard of', async () => {
    const fs = new MemoryFileSystem();
    const source = {
      kind: 'setlist' as never,
      label: 'set lists from another app',
      path: 'Somewhere/lists.txt',
      bytes: 10,
      assessment: { health: 'ok' as const, completeness: 1, pagesPresent: 1, pagesExpected: 1, pagesBlank: 0, summary: 'Fine.', detail: [] },
      sidecarNotes: ['A note nobody here wrote.'],
      library: {
        tracks: [track(1, '/Contents/x.mp3')],
        playlists: [{ id: 1, name: 'P', parentId: null, isFolder: false, children: [], trackIds: [1] }],
      },
      trackCount: 1,
      playlistCount: 1,
    };
    const r = await rescueDrive(fs.root, {
      readTags: tags,
      routes: {
        attemptRecovery: async () => ({ sources: [source], best: source, recovered: true, summary: 'A summary sentence from the future.', advice: [] }),
      },
    });
    expect(r.details.join('\n')).toMatch(/A summary sentence from the future/);
    expect(r.details.join('\n')).toMatch(/A note nobody here wrote/);
    expect(r.verdict.from).toBe('From an older copy of your library that was still on the drive.');
    expect(r.verdict.playlists).toEqual({ kind: 'all', n: 1 });
  });

  it('names pieces a disk check left, and set lists from other DJ software, in everyday words', async () => {
    const fs = new MemoryFileSystem();
    const assessment = { health: 'damaged' as const, completeness: 0, pagesPresent: 1, pagesExpected: 0, pagesBlank: 0, summary: 'Pieces.', detail: [] };
    const pl = (id: number) => ({ id, name: `P${id}`, parentId: null, isFolder: false, children: [], trackIds: [1] });
    const source = {
      kind: 'leftover' as const,
      label: 'pieces left in FOUND.000',
      path: 'FOUND.000/FILE0000.CHK',
      bytes: 10,
      assessment,
      sidecarNotes: [],
      // attemptRecovery added two set lists to the library, not to the source's count.
      library: { tracks: [track(1, '/Contents/x.mp3')], playlists: [pl(1), pl(2), pl(3)] },
      trackCount: 1,
      playlistCount: 1,
    };
    const r = await rescueDrive(fs.root, {
      readTags: tags,
      routes: { attemptRecovery: async () => ({ sources: [source], best: source, recovered: true, summary: 'S.', advice: [] }) },
    });
    expect(r.verdict.from).toBe(
      'From pieces of your library that a disk check or repair tool left on the drive, plus 2 playlists found as set lists other DJ software left on the drive.'
    );
    expect(r.verdict.playlists).toEqual({ kind: 'all', n: 3 });
    expect(r.verdict.from).not.toMatch(/FOUND|pdb|XML|OneLibrary|Engine/);
  });

  it('stops when aborted, before and during', async () => {
    const fs = new MemoryFileSystem();
    fs.seed(DB, real);
    const ac = new AbortController();
    ac.abort();
    await expect(rescueDrive(fs.root, { signal: ac.signal })).rejects.toMatchObject({ name: 'AbortError' });

    const fs2 = new MemoryFileSystem();
    fs2.seed('Contents/A/B/x.mp3', audio);
    const ac2 = new AbortController();
    const slowTags: TagReader = async () => {
      ac2.abort();
      return {};
    };
    await expect(rescueDrive(fs2.root, { signal: ac2.signal, readTags: slowTags })).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('registers no library writers', () => {
    expect(LIBRARY_WRITERS).toEqual([]);
  });
});

describe('mergeRescue', () => {
  it('keeps the library, adds music-only tracks, fills cue gaps and never overwrites', () => {
    const own = [{ kind: 'hot' as const, hotCueNumber: 1, timeMs: 5 }];
    const base = {
      tracks: [track(10, '/Contents/a.mp3'), track(11, '/Contents/b.mp3', { cues: own })],
      playlists: [{ id: 1, name: 'P', parentId: null, isFolder: false, children: [], trackIds: [10, 11] }],
    };
    const fromMusic = [
      track(1, '/CONTENTS/A.MP3', { cues: [{ kind: 'memory', timeMs: 1 }], beatGrid: [{ timeMs: 0, bpm: 120, beatInBar: 1 }] }),
      track(2, '/Contents/b.mp3', { cues: [{ kind: 'memory', timeMs: 99 }] }),
      track(3, '/Contents/c.mp3'),
    ];
    const m = mergeRescue(base, fromMusic);
    expect(m.addedFromMusic).toBe(1);
    expect(m.cuesFilled).toBe(1);
    expect(m.gridsFilled).toBe(1);
    expect(m.library!.playlists).toBe(base.playlists);
    expect(m.library!.tracks.find((t) => t.id === 10)!.cues).toEqual([{ kind: 'memory', timeMs: 1 }]);
    expect(m.library!.tracks.find((t) => t.id === 11)!.cues).toBe(own);
    expect(m.library!.tracks.find((t) => t.filePath === '/Contents/c.mp3')!.id).toBe(12);
    expect(base.tracks[0].cues).toBeUndefined(); // the input is not changed
  });
});
