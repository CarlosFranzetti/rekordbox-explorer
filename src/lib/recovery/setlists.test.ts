import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MemoryFileSystem } from '@/test/fixtures/memory-fs';
import type { Playlist, RekordboxDatabase, Track } from '@/types/rekordbox';
import { attemptRecovery } from './index';
import { addSetListPlaylists, decodeText, findSetLists, matchSetLists, pathKey, recoverSetLists, type SetList } from './setlists';

const enc = (s: string) => new TextEncoder().encode(s);
const track = (id: number, filePath: string): Track => ({
  id, title: `T${id}`, artist: '', album: '', genre: '', duration: 0, bpm: 0, key: '', rating: 0, bitrate: 0,
  filePath, dateAdded: new Date(0),
});
const lib = (tracks: Track[], playlists: Playlist[] = []): RekordboxDatabase => ({ tracks, playlists });
const list = (entries: string[], name = 'L'): SetList => ({ name, source: 'm3u', file: '/L.m3u', entries });

function u16be(s: string): Uint8Array {
  const out = new Uint8Array(s.length * 2);
  for (let i = 0; i < s.length; i++) {
    out[i * 2] = s.charCodeAt(i) >> 8;
    out[i * 2 + 1] = s.charCodeAt(i) & 0xff;
  }
  return out;
}
function chunk(tag: string, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(8 + payload.length);
  out.set(enc(tag), 0);
  new DataView(out.buffer).setUint32(4, payload.length);
  out.set(payload, 8);
  return out;
}
const cat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};
const crate = (...paths: string[]) =>
  cat(chunk('vrsn', u16be('1.0/Serato ScratchLive Crate')), ...paths.map((p) => chunk('otrk', chunk('ptrk', u16be(p)))));

async function scan(fs: MemoryFileSystem, options = {}) {
  return findSetLists(fs.root, options);
}

describe('findSetLists: formats', () => {
  it('reads .m3u and .m3u8, ignoring comments, blanks and web streams', async () => {
    const fs = new MemoryFileSystem();
    fs.seed('Playlists/Peak Hour.m3u8', enc('#EXTM3U\r\n#EXTINF:1,x\r\n/Contents/Ünïcode/Привет.mp3\r\n\r\nhttp://radio.example/s\r\n/Contents/b.mp3\r\n'));
    const { lists } = await scan(fs);
    expect(lists).toEqual([{ name: 'Peak Hour', source: 'm3u', file: '/Playlists/Peak Hour.m3u8', entries: ['/Contents/Ünïcode/Привет.mp3', '/Contents/b.mp3'] }]);
  });

  it('strips a UTF-8 BOM and reads UTF-16 with a BOM', async () => {
    const fs = new MemoryFileSystem();
    fs.seed('a.m3u', new Uint8Array([0xef, 0xbb, 0xbf, ...enc('/Contents/日本語.mp3\n')]));
    const le = enc('\u{0}');
    const u16le = new Uint8Array([0xff, 0xfe, ...[...'/Contents/ä.mp3'].flatMap((c) => [c.charCodeAt(0) & 0xff, c.charCodeAt(0) >> 8])]);
    expect(le.length).toBe(1);
    fs.seed('b.m3u', u16le);
    const { lists } = await scan(fs);
    expect(lists.map((l) => l.entries).sort()).toEqual([['/Contents/ä.mp3'], ['/Contents/日本語.mp3']]);
  });

  it('falls back to windows-1252 when an .m3u is not valid UTF-8', async () => {
    const latin1 = new Uint8Array([...enc('/Contents/Caf'), 0xe9, ...enc('.mp3\n')]);
    expect(decodeText(latin1)).toBe('/Contents/Café.mp3\n');
    const fs = new MemoryFileSystem();
    fs.seed('old.m3u', latin1);
    expect((await scan(fs)).lists[0].entries).toEqual(['/Contents/Café.mp3']);
  });

  it('reads .pls in the order of its numbers', async () => {
    const fs = new MemoryFileSystem();
    fs.seed('Set.pls', enc('[playlist]\nFile2=C:\\Music\\two.mp3\nTitle2=x\nFile1=C:\\Music\\one.mp3\nNumberOfEntries=2\n'));
    const { lists } = await scan(fs);
    expect(lists[0]).toMatchObject({ source: 'pls', entries: ['C:\\Music\\one.mp3', 'C:\\Music\\two.mp3'] });
  });

  it('reads tab-separated and quoted CSV track lists, but not notes that merely mention a path', async () => {
    const fs = new MemoryFileSystem();
    fs.seed('exports/History 001.txt', enc('#\tTrack Title\tLocation\n1\tSong\t/Contents/A/one.mp3\n2\tSong 2\t/Contents/A/two.wav\n'));
    fs.seed('exports/list.csv', enc('title,location\n"One, Two","/Contents/A/one, two.mp3"\n"Three","/Contents/A/three.flac"\n'));
    fs.seed('readme.txt', enc('Back up /Contents/A/one.mp3 before doors.\nThanks!\nSee you.\n'));
    const { lists } = await scan(fs);
    const byFile = Object.fromEntries(lists.map((l) => [l.file, l]));
    expect(byFile['/exports/History 001.txt'].entries).toEqual(['/Contents/A/one.mp3', '/Contents/A/two.wav']);
    expect(byFile['/exports/list.csv'].entries).toEqual(['/Contents/A/one, two.mp3', '/Contents/A/three.flac']);
    expect(byFile['/readme.txt']).toBeUndefined();
  });

  it('reads Serato crates, UTF-16BE paths, and names nested crates Parent / Child', async () => {
    const fs = new MemoryFileSystem();
    fs.seed('_Serato_/Subcrates/Warm-up.crate', crate('Contents/Ärtist/Ñandú.mp3', 'Contents/B/二.mp3'));
    fs.seed('_Serato_/Subcrates/House%%Deep.crate', crate('Contents/B/x.mp3'));
    fs.seed('_Serato_/SmartCrates/Rules.crate', crate('Contents/ignored.mp3'));
    const { lists } = await scan(fs);
    const byName = Object.fromEntries(lists.map((l) => [l.name, l]));
    expect(byName['Warm-up']).toMatchObject({ source: 'serato', entries: ['Contents/Ärtist/Ñandú.mp3', 'Contents/B/二.mp3'] });
    expect(byName['House / Deep'].entries).toEqual(['Contents/B/x.mp3']);
    expect(lists).toHaveLength(2);
  });

  it('reads Traktor playlists, nested in folders, keeping the /: separators as written', async () => {
    const nml = `<?xml version="1.0" encoding="UTF-8" standalone="no" ?>
<NML VERSION="19"><COLLECTION ENTRIES="1"></COLLECTION><PLAYLISTS>
 <NODE TYPE="FOLDER" NAME="$ROOT"><SUBNODES COUNT="2">
  <NODE TYPE="PLAYLIST" NAME="Sunrise &amp; Café"><PLAYLIST ENTRIES="2" TYPE="LIST" UUID="x">
    <ENTRY><PRIMARYKEY TYPE="TRACK" KEY="USB/:Contents/:Ärtist/:one.mp3"></PRIMARYKEY></ENTRY>
    <ENTRY><PRIMARYKEY TYPE="TRACK" KEY="USB/:Contents/:two.mp3"></PRIMARYKEY></ENTRY></PLAYLIST></NODE>
  <NODE TYPE="FOLDER" NAME="Weddings"><SUBNODES COUNT="1">
   <NODE TYPE="PLAYLIST" NAME="First dance"><PLAYLIST ENTRIES="1" TYPE="LIST" UUID="y">
    <ENTRY><PRIMARYKEY TYPE="TRACK" KEY="USB/:Contents/:three.mp3"></PRIMARYKEY></ENTRY></PLAYLIST></NODE>
  </SUBNODES></NODE>
 </SUBNODES></NODE></PLAYLISTS></NML>`;
    const fs = new MemoryFileSystem();
    fs.seed('Traktor/collection.nml', enc(nml));
    const { lists } = await scan(fs);
    expect(lists).toEqual([
      { name: 'Sunrise & Café', source: 'traktor', file: '/Traktor/collection.nml', entries: ['USB/:Contents/:Ärtist/:one.mp3', 'USB/:Contents/:two.mp3'] },
      { name: 'Weddings / First dance', source: 'traktor', file: '/Traktor/collection.nml', entries: ['USB/:Contents/:three.mp3'] },
    ]);
  });

  it('reads VirtualDJ .vdjfolder lists, including unescaped ampersands and entities', async () => {
    const fs = new MemoryFileSystem();
    fs.seed('VirtualDJ/MyLists/Closing.vdjfolder', enc('<?xml version="1.0"?>\n<VirtualFolder noDuplicates="no">\n <song path="D:\\Music\\Björk &amp; Co.mp3" idx="0"/>\n <song path="D:\\Music\\R&B.mp3" idx="1"/>\n</VirtualFolder>'));
    fs.seed('VirtualDJ/Playlists/Warm.m3u', enc('D:\\Music\\x.mp3\n'));
    const { lists } = await scan(fs);
    expect(lists.find((l) => l.source === 'virtualdj')).toMatchObject({ name: 'Closing', entries: ['D:\\Music\\Björk & Co.mp3', 'D:\\Music\\R&B.mp3'] });
    expect(lists.find((l) => l.source === 'm3u')?.name).toBe('Warm');
  });
});

describe('findSetLists: bad input never throws', () => {
  it('survives garbage, empty, truncated and hostile files, and says what it skipped', async () => {
    const fs = new MemoryFileSystem();
    const garbage = new Uint8Array(5000).map((_, i) => (i * 131 + 7) & 0xff);
    fs.seed('_Serato_/Subcrates/junk.crate', garbage);
    fs.seed('_Serato_/Subcrates/empty.crate', new Uint8Array(0));
    const good = crate('Contents/a.mp3', 'Contents/b.mp3', 'Contents/c.mp3');
    fs.seed('_Serato_/Subcrates/cut.crate', good.subarray(0, good.length - 7));
    const huge = new Uint8Array(chunk('otrk', new Uint8Array(0)));
    new DataView(huge.buffer).setUint32(4, 0xffffffff); // declared far past the end
    fs.seed('_Serato_/Subcrates/lies.crate', huge);
    fs.seed('T/bad.nml', enc('<NML><PLAYLISTS><NODE TYPE="PLAYLIST"'));
    fs.seed('T/bomb.nml', enc('<!DOCTYPE x [<!ENTITY a "aaaa">]><NML><PLAYLISTS/></NML>'));
    fs.seed('V/bad.vdjfolder', enc('<song path='));
    fs.seed('p.pls', enc('\u0000\u0001\u0002'));
    fs.seed('big.m3u', new Uint8Array(5 * 1024 * 1024));
    const result = await scan(fs);
    expect(result.lists.some((l) => l.name === 'cut')).toBe(true);
    expect(result.lists.find((l) => l.name === 'cut')!.entries.length).toBeGreaterThanOrEqual(2);
    expect(result.notes.join('\n')).toMatch(/big\.m3u: too large/);
    expect(result.notes.join('\n')).toMatch(/cut\.crate: the crate file ends early/);
    expect(result.notes.join('\n')).toMatch(/bad\.nml/);
  });

  it('a file that cannot be read yields a note', async () => {
    const fs = new MemoryFileSystem();
    fs.seed('a.m3u', enc('/x.mp3\n'));
    const root = fs.root as unknown as { entries(): AsyncIterable<[string, unknown]> };
    const broken = {
      kind: 'directory', name: 'USB',
      async *entries() {
        yield ['a.m3u', { kind: 'file', name: 'a.m3u', getFile: async () => { throw new Error('I/O error'); } }];
        for await (const e of root.entries()) void e;
      },
    } as unknown as FileSystemDirectoryHandle;
    const r = await findSetLists(broken);
    expect(r.lists).toEqual([]);
    expect(r.notes[0]).toMatch(/a\.m3u: could not be read/);
  });

  it('a folder that cannot be listed yields a note', async () => {
    const bad = { kind: 'directory', name: 'x', entries() { throw new Error('nope'); } } as unknown as FileSystemDirectoryHandle;
    const r = await findSetLists(bad);
    expect(r.lists).toEqual([]);
    expect(r.notes[0]).toMatch(/could not be listed/);
  });
});

describe('findSetLists: the walk', () => {
  it('is bounded even when a folder contains itself', async () => {
    let visited = 0;
    const loop: FileSystemDirectoryHandle = {
      kind: 'directory', name: 'loop',
      async *entries() {
        visited++;
        yield ['again', loop];
        yield ['also', loop];
      },
    } as unknown as FileSystemDirectoryHandle;
    const r = await findSetLists(loop, { limits: { entries: 5_000, depth: 12 } });
    expect(r.lists).toEqual([]);
    expect(visited).toBeLessThan(5_001);
    expect(r.notes.join(' ')).toMatch(/too deeply|more files than/);
  });

  it('stops at the entry cap and says so', async () => {
    const fs = new MemoryFileSystem();
    for (let i = 0; i < 50; i++) fs.seed(`d/f${i}.mp3`, enc('x'));
    fs.seed('z.m3u', enc('/a.mp3\n'));
    const r = await findSetLists(fs.root, { limits: { entries: 10 } });
    expect(r.notes.join(' ')).toMatch(/more files than/);
  });

  it('never opens audio, hidden system folders or USBANLZ, but does enter _Serato_', async () => {
    const fs = new MemoryFileSystem();
    fs.seed('Contents/song.mp3', enc('x'));
    fs.seed('.Spotlight-V100/hidden.m3u', enc('/a.mp3\n'));
    fs.seed('System Volume Information/s.m3u', enc('/a.mp3\n'));
    fs.seed('PIONEER/USBANLZ/P1/a.m3u', enc('/a.mp3\n'));
    fs.seed('._resource.m3u', enc('/a.mp3\n'));
    fs.seed('_Serato_/Subcrates/Ok.crate', crate('Contents/song.mp3'));
    fs.seed('Contents/ok.m3u', enc('/Contents/song.mp3\n'));
    const r = await scan(fs);
    expect(r.filesRead).toBe(2);
    expect(r.lists.map((l) => l.name).sort()).toEqual(['Ok', 'ok']);
  });

  it('honours an abort signal', async () => {
    const fs = new MemoryFileSystem();
    fs.seed('a.m3u', enc('/a.mp3\n'));
    const ctl = new AbortController();
    ctl.abort();
    await expect(findSetLists(fs.root, { signal: ctl.signal })).rejects.toMatchObject({ name: 'AbortError' });
    const mid = new AbortController();
    fs.seed('b.m3u', enc('/b.mp3\n'));
    await expect(findSetLists(fs.root, { signal: mid.signal, onProgress: () => mid.abort() })).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('matchSetLists', () => {
  const tracks = [
    track(1, '/Contents/Ärtist/Álbum/Nañdú.mp3'),
    track(2, '/Contents/Other/Dup.mp3'),
    track(3, '/Contents/Another/Dup.mp3'),
    track(4, '/Contents/Solo/Только.flac'),
  ];

  it('normalises Windows, macOS, file:// and Traktor paths to the same key', () => {
    const want = pathKey('/Contents/Ärtist/Álbum/Nañdú.mp3');
    expect(pathKey('D:\\Contents\\Ärtist\\Álbum\\Nañdú.mp3')).toBe(want);
    expect(pathKey('/Volumes/MY USB/Contents/Ärtist/Álbum/Nañdú.mp3')).toBe(want);
    expect(pathKey('file://localhost/Volumes/MY%20USB/Contents/%C3%84rtist/%C3%81lbum/Na%C3%B1d%C3%BA.mp3')).toBe(want);
    expect(pathKey('file:///D:/Contents/%C3%84rtist/%C3%81lbum/Na%C3%B1d%C3%BA.mp3')).toBe(want);
    expect(pathKey('MY USB/:Contents/:Ärtist/:Álbum/:Nañdú.mp3')).toBe(pathKey('MY USB/Contents/Ärtist/Álbum/Nañdú.mp3'));
    // NFD on the drive, NFC in the list, different case.
    expect(pathKey('/CONTENTS/A\u0308rtist/Álbum/NAÑDÚ.MP3')).toBe(want);
    // A file:// entry that is not valid percent-encoding must not throw.
    expect(() => pathKey('file:///Contents/100%.mp3')).not.toThrow();
  });

  it('matches by full path, then by suffix, then by a unique file name, keeping order', () => {
    const [m] = matchSetLists(
      [list(['D:\\Contents\\Solo\\Только.flac', 'Music/Ärtist/Álbum/Nañdú.mp3', 'whatever/Álbum/Nañdú.mp3', 'Nañdú.mp3'])],
      tracks
    );
    expect(m.trackIds).toEqual([4, 1]); // the 3rd and 4th entries are the same track again
    expect(m.matched).toBe(4);
    expect(m.unmatched).toEqual([]);
  });

  it('does NOT guess when a file name belongs to more than one track', () => {
    const [m] = matchSetLists([list(['C:\\Elsewhere\\Dup.mp3', '/Contents/Other/Dup.mp3'])], tracks);
    expect(m.ambiguous).toEqual(['C:\\Elsewhere\\Dup.mp3']);
    expect(m.trackIds).toEqual([2]);
    expect(m.matched).toBe(1);
  });

  it('keeps the text of what did not match and drops lists with no match at all', () => {
    const out = matchSetLists([list(['/gone/a.mp3', '/Contents/Solo/Только.flac', '/gone/b.mp3'], 'half'), list(['/gone/c.mp3'], 'none')], tracks);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ name: 'half', total: 3, matched: 1, unmatched: ['/gone/a.mp3', '/gone/b.mp3'] });
  });

  it('survives an enormous or empty entry', () => {
    expect(() => matchSetLists([list(['', 'a'.repeat(100_000), '\\\\', '/'])], tracks)).not.toThrow();
  });
});

describe('addSetListPlaylists and the recovery hook', () => {
  const existing: Playlist[] = [
    { id: 7, name: 'Mine', parentId: null, isFolder: false, children: [], trackIds: [1] },
  ];

  it('adds one folder, leaves existing playlists untouched, and does not modify its input', () => {
    const db = lib([track(1, '/Contents/a.mp3'), track(2, '/Contents/b.mp3')], existing);
    const before = JSON.stringify(db);
    const matched = matchSetLists([{ name: 'Warm-up', source: 'serato', file: '/_Serato_/Subcrates/Warm-up.crate', entries: ['Contents/b.mp3', 'Contents/zzz.mp3'] }], db.tracks);
    const out = addSetListPlaylists(db, matched)!;
    expect(JSON.stringify(db)).toBe(before);
    expect(out.db.playlists[0]).toBe(existing[0]);
    expect(out.db.playlists).toHaveLength(2);
    const folder = out.db.playlists[1];
    expect(folder).toMatchObject({ name: 'From Serato crates', isFolder: true, parentId: null });
    expect(folder.id).toBeGreaterThan(7);
    expect(folder.children[0]).toMatchObject({ name: 'Warm-up', trackIds: [2], parentId: folder.id, isFolder: false });
    expect(out.sentence).toBe("1 playlist was also found in Serato crate files on the drive and added under 'From Serato crates'; 1 of their 2 tracks does not match a track in this library.");
  });

  it('puts mixed sources under one folder with a subfolder per source', () => {
    const db = lib([track(1, '/Contents/a.mp3')]);
    const matched = matchSetLists(
      [
        { name: 'A', source: 'm3u', file: '/a.m3u', entries: ['/Contents/a.mp3'] },
        { name: 'B', source: 'traktor', file: '/c.nml', entries: ['x/:Contents/:a.mp3'] },
      ],
      db.tracks
    );
    const out = addSetListPlaylists(db, matched)!;
    expect(out.db.playlists).toHaveLength(1);
    expect(out.db.playlists[0].children.map((c) => c.name)).toEqual(['From playlist files', 'From Traktor playlists']);
    const ids: number[] = [];
    const walk = (p: Playlist) => { ids.push(p.id); p.children.forEach(walk); };
    out.db.playlists.forEach(walk);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('returns nothing when nothing matched, and skips a library with no tracks', async () => {
    expect(addSetListPlaylists(lib([]), [])).toBeUndefined();
    const fs = new MemoryFileSystem();
    fs.seed('a.m3u', enc('/Contents/a.mp3\n'));
    expect(await recoverSetLists(fs.root, lib([]))).toBeUndefined();
    expect(await recoverSetLists(fs.root, lib([track(1, '/Contents/other.mp3')]))).toBeUndefined();
  });

  it('attemptRecovery adds the folder and a summary sentence, keeping the library\'s own playlists', async () => {
    const real = new Uint8Array(readFileSync(resolve(__dirname, '../../test/fixtures/real/export.pdb')));
    const fs = new MemoryFileSystem();
    fs.seed('PIONEER/rekordbox/export.pdb', real);
    fs.seed('Backup/Friday.m3u', enc('/Contents/Loopmasters/UnknownAlbum/Demo Track 2.mp3\nD:\\Contents\\UnknownArtist\\UnknownAlbum\\HORN.wav\nE:\\gone\\missing.mp3\n'));
    const without = await attemptRecovery(new MemoryFileSystem().root);
    expect(without.recovered).toBe(false);

    const noLists = new MemoryFileSystem();
    noLists.seed('PIONEER/rekordbox/export.pdb', real);
    const base = await attemptRecovery(noLists.root);
    const report = await attemptRecovery(fs.root);
    const names = (r: typeof report) => r.best!.library!.playlists.map((p) => p.name);
    expect(names(report).slice(0, names(base).length)).toEqual(names(base));
    expect(names(report).at(-1)).toBe('From playlist files');
    const folder = report.best!.library!.playlists.at(-1)!;
    expect(folder.children[0].trackIds).toEqual([2, 3]);
    expect(report.summary).toContain("1 playlist was also found in playlist files on the drive and added under 'From playlist files'; 1 of their 3 tracks does not match a track in this library.");
    expect(base.summary).not.toContain('also found');
    expect(report.xml).toContain('From playlist files');
    expect(report.best!.sidecarNotes.join('\n')).toContain('Friday');
    // The drive was only read.
    expect(fs.paths()).toEqual(['Backup/Friday.m3u', 'PIONEER/rekordbox/export.pdb']);
  });
});
