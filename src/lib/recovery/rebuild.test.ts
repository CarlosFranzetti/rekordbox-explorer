import { describe, expect, it, vi } from 'vitest';
import { MemoryFileSystem } from '@/test/fixtures/memory-fs';
import { playlistsFromFolders, scanDrive, normalisePath, type TagReader } from './rebuild';

// ---- a tiny ANLZ builder, from the spec's byte tables
const be32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const be16 = (n: number) => [(n >>> 8) & 255, n & 255];
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
const utf16 = (s: string) => [...s].flatMap((c) => be16(c.charCodeAt(0)));
const section = (tag: string, rest: number[], payload: number[]) => {
  const lh = 12 + rest.length;
  return [...ascii(tag), ...be32(lh), ...be32(lh + payload.length), ...rest, ...payload];
};
const anlzFile = (...s: number[][]) => {
  const body = s.flat();
  return new Uint8Array([...ascii('PMAI'), ...be32(28), ...be32(28 + body.length), ...new Array(16).fill(0), ...body]);
};
const ppth = (p: string) => {
  const t = [...utf16(p), 0, 0];
  return section('PPTH', be32(t.length), t);
};
const pqtz = (beats: [number, number, number][]) =>
  section('PQTZ', [...be32(0), ...be32(0x80000), ...be32(beats.length)], beats.flatMap(([n, t, ms]) => [...be16(n), ...be16(t), ...be32(ms)]));
const pcpt = (hot: number, time: number) => [
  ...ascii('PCPT'), ...be32(28), ...be32(56), ...be32(hot), ...be32(1), ...be32(0x10000), ...be16(0xffff), ...be16(0xffff),
  1, 0, 3, 232, ...be32(time), ...be32(0xffffffff), ...new Array(16).fill(0),
];
const pcob = (cues: [number, number][]) =>
  section('PCOB', [...be32(1), 0, 0, ...be16(cues.length), ...be32(cues.length)], cues.flatMap(([h, t]) => pcpt(h, t)));

const dat = (path: string, cues: [number, number][] = [], grid: [number, number, number][] = [[1, 12800, 100], [2, 12800, 569]]) =>
  anlzFile(ppth(path), pqtz(grid), pcob(cues));

const audioBytes = new Uint8Array([1, 2, 3, 4]);
const stubTags: TagReader = async (_f, name) => ({
  title: `T:${name}`,
  artist: 'Tagged Artist',
  album: 'Tagged Album',
  bpm: 126,
  durationSeconds: 200,
  bytesRead: 10,
});

function drive(files: Record<string, Uint8Array | null>) {
  const fs = new MemoryFileSystem();
  for (const [p, d] of Object.entries(files)) fs.seed(p, d ?? audioBytes);
  return fs;
}

describe('normalisePath', () => {
  it('folds NFD, case, slashes and the leading slash', () => {
    expect(normalisePath('Contents\\CAFÉ/x.mp3')).toBe(normalisePath('/contents/café/X.MP3'));
  });
});

describe('scanDrive', () => {
  it('matches analysis to audio across NFD/NFC and case, and fills cues and grid', async () => {
    const fs = drive({
      'Contents/Beyoncé/Lemonade/01 - Sorry.mp3': null,
      'PIONEER/USBANLZ/P001/0000ABCD/ANLZ0000.DAT': dat('/CONTENTS/Beyoncé/lemonade/01 - SORRY.MP3', [[0, 1000], [1, 2000]]),
    });
    const { tracks, report } = await scanDrive(fs.root, { readTags: stubTags });
    expect(tracks).toHaveLength(1);
    expect(tracks[0].cues).toHaveLength(2);
    expect(tracks[0].cues![1]).toMatchObject({ kind: 'hot', hotCueNumber: 1, timeMs: 2000 });
    expect(tracks[0].beatGrid).toEqual([{ timeMs: 100, bpm: 128, beatInBar: 1 }]);
    expect(tracks[0].filePath).toBe('/Contents/Beyoncé/Lemonade/01 - Sorry.mp3');
    expect(report).toMatchObject({ audioFiles: 1, withCues: 1, withGrid: 1, totalCues: 2, unmatchedAnalysis: [], unmatchedAudio: [] });
  });

  it('reports unmatched on both sides', async () => {
    const fs = drive({
      'Contents/A/B/one.mp3': null,
      'Contents/A/B/two.mp3': null,
      'PIONEER/USBANLZ/P001/00000001/ANLZ0000.DAT': dat('/Contents/A/B/one.mp3'),
      'PIONEER/USBANLZ/P001/00000002/ANLZ0000.DAT': dat('/Contents/Gone/gone.mp3'),
    });
    const { report } = await scanDrive(fs.root, { readTags: stubTags });
    expect(report.unmatchedAudio).toEqual(['/Contents/A/B/two.mp3']);
    expect(report.unmatchedAnalysis).toEqual(['/Contents/Gone/gone.mp3']);
  });

  it('on a collision prefers more cues, then the larger DAT, and counts it', async () => {
    const fs = drive({
      'Contents/A/B/x.mp3': null,
      'PIONEER/USBANLZ/P001/00000001/ANLZ0000.DAT': dat('/Contents/A/B/x.mp3', [[0, 5]]),
      'PIONEER/USBANLZ/P001/00000002/ANLZ0000.DAT': dat('/Contents/A/B/x.mp3', [[0, 5], [0, 9], [1, 11]]),
      'PIONEER/USBANLZ/P001/00000003/ANLZ0000.DAT': dat('/Contents/A/B/x.mp3', []),
    });
    const { tracks, report } = await scanDrive(fs.root, { readTags: stubTags });
    expect(report.collisions).toBe(2);
    expect(tracks[0].cues).toHaveLength(3);

    const fs2 = drive({
      'Contents/A/B/x.mp3': null,
      'PIONEER/USBANLZ/P001/00000001/ANLZ0000.DAT': dat('/Contents/A/B/x.mp3', [], [[1, 12000, 0]]),
      'PIONEER/USBANLZ/P001/00000002/ANLZ0000.DAT': dat('/Contents/A/B/x.mp3', [], [[1, 13000, 0], [2, 13000, 400], [3, 13000, 800]]),
    });
    const r2 = await scanDrive(fs2.root, { readTags: async () => ({}) });
    expect(r2.tracks[0].bpm).toBe(130);
  });

  it('guesses names only when tags are absent, and strips the track number only then', async () => {
    const fs = drive({
      'Contents/Some Artist/Some Album/07 - Real Name.mp3': null,
      'Contents/Some Artist/Some Album/08 - Tagged.mp3': null,
    });
    const reader: TagReader = async (_f, name) => (name?.startsWith('08') ? { title: '08 - Tagged', artist: 'X', album: 'Y' } : {});
    const { tracks, report } = await scanDrive(fs.root, { readTags: reader });
    expect(tracks[0]).toMatchObject({ title: 'Real Name', artist: 'Some Artist', album: 'Some Album' });
    expect(tracks[1]).toMatchObject({ title: '08 - Tagged', artist: 'X', album: 'Y' });
    expect(report).toMatchObject({ withTags: 1, withGuessedNames: 1, guessedTitles: 1, guessedFolders: 1 });
    expect(tracks.map((t) => t.id)).toEqual([1, 2]);
  });

  it('takes BPM from the tag, else from the grid', async () => {
    const fs = drive({
      'Contents/A/B/x.mp3': null,
      'PIONEER/USBANLZ/P001/00000001/ANLZ0000.DAT': dat('/Contents/A/B/x.mp3'),
    });
    expect((await scanDrive(fs.root, { readTags: stubTags })).tracks[0].bpm).toBe(126);
    expect((await scanDrive(fs.root, { readTags: async () => ({}) })).tracks[0].bpm).toBe(128);
  });

  it('skips dot files and AppleDouble files, and non-audio', async () => {
    const fs = drive({
      'Contents/A/B/x.mp3': null,
      'Contents/A/B/._x.mp3': null,
      'Contents/A/B/.hidden.mp3': null,
      'Contents/.Trashes/y.mp3': null,
      'Contents/A/B/cover.jpg': null,
    });
    const { tracks } = await scanDrive(fs.root, { readTags: stubTags });
    expect(tracks.map((t) => t.filePath)).toEqual(['/Contents/A/B/x.mp3']);
  });

  it('lists a file whose read throws and carries on', async () => {
    const fs = drive({ 'Contents/A/B/a.mp3': null, 'Contents/A/B/b.mp3': null });
    const reader: TagReader = async (_f, name) => {
      if (name === 'a.mp3') throw new Error('I/O error');
      return { title: 'B' };
    };
    const { tracks, report } = await scanDrive(fs.root, { readTags: reader });
    expect(tracks).toHaveLength(2);
    expect(report.failedReads).toEqual([{ path: '/Contents/A/B/a.mp3', message: 'I/O error' }]);
    expect(tracks[0].title).toBe('a');
  });

  it('stops on abort without an unhandled rejection', async () => {
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    const files: Record<string, Uint8Array | null> = {};
    for (let i = 0; i < 50; i++) files[`Contents/A/B/${i}.mp3`] = null;
    const fs = drive(files);
    const ac = new AbortController();
    let calls = 0;
    const reader: TagReader = async () => {
      if (++calls === 5) ac.abort();
      await new Promise((r) => setTimeout(r, 1));
      return { title: 'x' };
    };
    await expect(scanDrive(fs.root, { readTags: reader, signal: ac.signal })).rejects.toMatchObject({ name: 'AbortError' });
    const after = calls;
    await new Promise((r) => setTimeout(r, 30));
    expect(calls).toBe(after); // nothing keeps running
    expect(calls).toBeLessThan(50);
    process.off('unhandledRejection', unhandled);
    expect(unhandled).not.toHaveBeenCalled();
  });

  it('reports progress through all three phases', async () => {
    const fs = drive({
      'Contents/A/B/x.mp3': null,
      'PIONEER/USBANLZ/P001/00000001/ANLZ0000.DAT': dat('/Contents/A/B/x.mp3'),
    });
    const phases = new Set<string>();
    await scanDrive(fs.root, { readTags: stubTags, onProgress: (p) => phases.add(p.phase) });
    expect([...phases]).toEqual(['listing', 'analysis', 'tags']);
  });

  it('handles 2,000 files quickly', async () => {
    const files: Record<string, Uint8Array | null> = {};
    for (let i = 0; i < 2000; i++) files[`Contents/Artist ${i % 50}/Album ${i % 7}/${i}.mp3`] = null;
    const fs = drive(files);
    const t0 = Date.now();
    const { tracks, report } = await scanDrive(fs.root, { readTags: stubTags });
    expect(tracks).toHaveLength(2000);
    expect(report.audioFiles).toBe(2000);
    expect(Date.now() - t0).toBeLessThan(5000);
  });

  it('warns, rather than throws, when the folders are missing', async () => {
    const { tracks, report } = await scanDrive(new MemoryFileSystem().root, { readTags: stubTags });
    expect(tracks).toEqual([]);
    expect(report.warnings.length).toBe(2);
  });
});

describe('playlistsFromFolders', () => {
  it('makes a folder per artist with a playlist per album, in path order', async () => {
    const fs = drive({
      'Contents/B Artist/Two/b.mp3': null,
      'Contents/A Artist/One/a1.mp3': null,
      'Contents/A Artist/One/a2.mp3': null,
      'Contents/A Artist/Three/a3.mp3': null,
      'Contents/Solo/s.mp3': null,
      'Contents/loose.mp3': null,
    });
    const { tracks } = await scanDrive(fs.root, { readTags: async () => ({}) });
    const pls = playlistsFromFolders(tracks);
    expect(pls.map((p) => p.name)).toEqual(['A Artist', 'B Artist', 'Solo']);
    expect(pls[0].isFolder).toBe(true);
    expect(pls[0].children.map((c) => [c.name, c.trackIds.length])).toEqual([['One', 2], ['Three', 1]]);
    expect(pls[0].children[0].parentId).toBe(pls[0].id);
    expect(pls[2]).toMatchObject({ isFolder: false, trackIds: [tracks.find((t) => t.title === 's')!.id] });
  });
});
