import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  readEngineLibrary,
  readEngineLibraryWithCues,
  normaliseEnginePath,
  orderByChain,
  locateEngineDatabases,
  EngineError,
} from './engine';
import { attemptRecovery } from './index';
import { normalisePath } from './anlz-files';
import { MemoryFileSystem } from '@/test/fixtures/memory-fs';
import type { Playlist } from '@/types/rekordbox';

// Fixtures: src/test/fixtures/make-engine-schema1.py (schemas from the Mixxx wiki, never a real drive).
const fixture = (name: string) => new Uint8Array(readFileSync(resolve(__dirname, '../../test/fixtures', name)));
const SCHEMA2 = fixture('engine-m.db');
const SCHEMA1 = fixture('engine-schema1.db');
const HIER = fixture('engine-schema1-hier.db');
const LINKED = fixture('engine-linked.db');
const NO_PLAYLISTS = fixture('engine-noplaylists.db');
const NO_TRACKS = fixture('engine-notracks.db');

const names = (list: Playlist[]) => list.map((p) => p.name);
const flat = (list: Playlist[]): Playlist[] => list.flatMap((p) => [p, ...flat(p.children)]);
const find = (list: Playlist[], name: string) => flat(list).find((p) => p.name === name)!;

// jsdom's File has no arrayBuffer(); MemoryFileSystem files do, which is what recovery calls.
const driveWith = (files: Record<string, Uint8Array>) => {
  const fs = new MemoryFileSystem();
  for (const [path, bytes] of Object.entries(files)) fs.seed(path, bytes);
  return fs.root;
};

describe('schema 1.x: PlaylistTrackList and crates', () => {
  const lib = readEngineLibrary(SCHEMA1);

  it('reads tracks by column name even though the columns are in another order and some are missing', () => {
    expect(lib.tracks.map((t) => t.title)).toEqual(['Glass Harbour', 'Paper Moons', 'Slow Lanterns', 'Copper Rain']);
    expect(lib.tracks[0].bpm).toBe(124.02); // bpmAnalyzed
    expect(lib.tracks[1].bpm).toBe(128); // bpmAnalyzed is 0: fall back to bpm
    expect(lib.tracks[2].duration).toBe(410);
    expect(lib.tracks[0].bitrate).toBe(0); // no such column: tolerated
    expect(lib.tracks[0].album).toBe('');
  });

  it('orders a playlist by trackNumber, not by row order', () => {
    expect(find(lib.playlists, 'Warm Up').trackIds).toEqual([1, 2, 3]);
    expect(find(lib.playlists, 'Peak Hour').trackIds).toEqual([4, 1]);
  });

  it('reads crates as playlists, nested by CrateParentList, and keeps crate ids apart from playlist ids', () => {
    expect(names(lib.playlists)).toEqual(['Crate Loose', 'Peak Hour', 'Sets', 'Warm Up']);
    const sets = find(lib.playlists, 'Sets');
    expect(sets.isFolder).toBe(true);
    expect(names(sets.children)).toEqual(['Friday']);
    expect(find(lib.playlists, 'Friday').trackIds).toEqual([2, 4]);
    expect(find(lib.playlists, 'Crate Loose').trackIds).toEqual([3]);
    const ids = flat(lib.playlists).map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('nests crates from CrateHierarchy alone, picking the direct parent of a three-deep chain', () => {
    const h = readEngineLibrary(HIER);
    expect(names(h.playlists)).toEqual(['Year']);
    expect(names(h.playlists[0].children)).toEqual(['Month']);
    expect(names(h.playlists[0].children[0].children)).toEqual(['Night']);
    expect(find(h.playlists, 'Night').trackIds).toEqual([1, 2]);
  });

  it('reports ../ track paths as drive paths', () => {
    expect(lib.tracks[0].filePath).toBe('/Contents/Nova Quill/Glass Harbour.mp3');
    expect(lib.tracks[2].filePath).toBe('/Music/Slow Lanterns.wav');
  });
});

describe('schema 2.x: true order is the linked list', () => {
  const lib = readEngineLibrary(LINKED);

  it('orders top-level playlists by nextListId, not row order or name', () => {
    expect(names(lib.playlists).slice(0, 3)).toEqual(['Zulu', 'Alpha', 'Mike']);
    expect(names(find(lib.playlists, 'Alpha').children)).toEqual(['Inner']);
  });

  it('orders entries by nextEntityId', () => {
    expect(find(lib.playlists, 'Alpha').trackIds).toEqual([1, 2, 3]);
  });

  it('keeps row order for a cycle that has no head, and loses no entry', () => {
    expect(find(lib.playlists, 'Mike').trackIds).toEqual([4, 1]);
  });

  it('survives a link to a deleted row: both pieces are kept', () => {
    expect(find(lib.playlists, 'Zulu').trackIds).toEqual([2, 3]);
  });

  it('breaks a cycle of parents instead of hiding both lists', () => {
    expect(names(lib.playlists)).toContain('Loop One');
    expect(names(find(lib.playlists, 'Loop One').children)).toEqual(['Loop Two']);
  });

  it('still sorts by name when the library records no order (the original fixture)', () => {
    const plain = readEngineLibrary(SCHEMA2);
    expect(names(plain.playlists)).toEqual([...names(plain.playlists)].sort((a, b) => a.localeCompare(b)));
    expect(plain.playlists.length).toBeGreaterThan(0);
  });
});

describe('orderByChain', () => {
  type R = { id: number; next: number };
  const order = (rows: R[]) => orderByChain(rows, (r) => r.id, (r) => r.next);

  it('follows the chain from the row nothing points to', () => {
    const rows = [{ id: 1, next: 2 }, { id: 3, next: 0 }, { id: 2, next: 3 }];
    // Row order is 1, 3, 2; the head is 1 and the chain is 1, 2, 3.
    expect(order([rows[1], rows[2], rows[0]]).ordered.map((r) => r.id)).toEqual([1, 2, 3]);
  });

  it('terminates on a loop with a tail leading into it', () => {
    const rows = [{ id: 1, next: 2 }, { id: 2, next: 3 }, { id: 3, next: 2 }];
    expect(order(rows).ordered.map((r) => r.id)).toEqual([1, 2, 3]);
  });

  it('appends rows the chain never reaches, in row order', () => {
    const rows = [{ id: 5, next: 6 }, { id: 6, next: 5 }, { id: 1, next: 0 }];
    expect(order(rows).ordered.map((r) => r.id)).toEqual([1, 5, 6]);
  });

  it('reports no linking when nothing points anywhere, and treats a self-pointer as the end', () => {
    expect(order([{ id: 1, next: 0 }, { id: 2, next: 0 }]).linked).toBe(false);
    expect(order([{ id: 1, next: 1 }]).ordered).toHaveLength(1);
  });

  it('is bounded on a large hostile chain', () => {
    const rows: R[] = Array.from({ length: 5000 }, (_, i) => ({ id: i + 1, next: ((i + 7) % 5000) + 1 }));
    expect(order(rows).ordered).toHaveLength(5000);
  });
});

describe('normaliseEnginePath', () => {
  it('turns Engine-relative paths into drive paths', () => {
    expect(normaliseEnginePath('../Contents/A/B.aiff')).toBe('/Contents/A/B.aiff');
    expect(normaliseEnginePath('../Music/x.mp3')).toBe('/Music/x.mp3');
    expect(normaliseEnginePath('Contents/A/B.aiff')).toBe('/Contents/A/B.aiff');
    expect(normaliseEnginePath('/Contents/A/B.aiff')).toBe('/Contents/A/B.aiff');
  });
  it('copes with stacked, interior and backslash forms, and a different volume root', () => {
    expect(normaliseEnginePath('../../Contents/x.mp3')).toBe('/Contents/x.mp3');
    expect(normaliseEnginePath('../Contents/./A/../B.mp3')).toBe('/Contents/B.mp3');
    expect(normaliseEnginePath('..\\Contents\\A\\B.mp3')).toBe('/Contents/A/B.mp3');
    expect(normaliseEnginePath('E:\\Contents\\A\\B.mp3')).toBe('/Contents/A/B.mp3');
    expect(normaliseEnginePath('/Volumes/MY USB/Contents/B.mp3')).toBe('/Contents/B.mp3');
    expect(normaliseEnginePath('/media/dj/MYUSB/Contents/B.mp3')).toBe('/Contents/B.mp3');
  });
  it('gives nothing for nothing', () => {
    expect(normaliseEnginePath(null)).toBe('');
    expect(normaliseEnginePath('')).toBe('');
    expect(normaliseEnginePath('../..')).toBe('');
  });
  it('lands where cue attachment looks: the same key as the analysis files give', () => {
    // attach-analysis keys on normalisePath(), which folds case and separators.
    expect(normalisePath(normaliseEnginePath('../Contents/Nova Quill/Glass Harbour.mp3'))).toBe(
      normalisePath('/CONTENTS\\Nova Quill/glass harbour.MP3')
    );
  });
});

describe('where the database is', () => {
  it('finds Engine Library/m.db, the older layout', async () => {
    const root = driveWith({ 'Engine Library/m.db': SCHEMA1 });
    const report = await attemptRecovery(root);
    expect(report.best?.kind).toBe('engine');
    expect(report.best?.path).toBe('Engine Library/m.db');
    expect(report.best?.playlistCount).toBe(4);
    expect(report.xml).toContain('Name="Warm Up"');
  });

  it('matches folder and file names without regard to letter case', async () => {
    const root = driveWith({ 'ENGINE LIBRARY/database2/M.DB': SCHEMA2 });
    const found = await locateEngineDatabases(root);
    expect(found.candidates.map((c) => c.path.join('/'))).toEqual(['ENGINE LIBRARY/database2/M.DB']);
    const report = await attemptRecovery(root);
    expect(report.best?.kind).toBe('engine');
    expect(report.best?.path).toBe('ENGINE LIBRARY/database2/M.DB');
  });

  it('reads both when both exist and keeps the one with more playlists', async () => {
    const root = driveWith({ 'Engine Library/Database2/m.db': SCHEMA2, 'Engine Library/m.db': SCHEMA1 });
    const report = await attemptRecovery(root);
    const engine = report.sources.filter((s) => s.kind === 'engine');
    expect(engine).toHaveLength(1);
    expect(engine[0].path).toBe('Engine Library/m.db');
    expect(engine[0].sidecarNotes.join(' ')).toContain('Engine Library/Database2/m.db was also read');
  });

  it('keeps the one with more tracks when playlists tie', async () => {
    const root = driveWith({ 'Engine Library/Database2/m.db': SCHEMA2, 'Engine Library/m.db': SCHEMA2 });
    const report = await attemptRecovery(root);
    expect(report.sources.filter((s) => s.kind === 'engine')).toHaveLength(1);
  });

  it('reads a library whose order and nesting come from Playlist.nextListId, end to end', async () => {
    const root = driveWith({ 'Engine Library/Database2/m.db': LINKED });
    const report = await attemptRecovery(root);
    expect(report.best?.playlistCount).toBeGreaterThan(0);
    expect(report.xml).toContain('Name="Zulu"');
  });
});

describe('saying why nothing was found', () => {
  it('names an empty file', async () => {
    const report = await attemptRecovery(driveWith({ 'Engine Library/m.db': new Uint8Array(0) }));
    expect(report.recovered).toBe(false);
    const engine = report.sources.find((s) => s.kind === 'engine')!;
    expect(engine.error).toContain('Found Engine Library/m.db, 0 bytes');
    expect(engine.error).toContain('empty');
  });

  it('names a file that is not a database', async () => {
    const report = await attemptRecovery(driveWith({ 'Engine Library/Database2/m.db': new Uint8Array(5000).fill(7) }));
    const engine = report.sources.find((s) => s.kind === 'engine')!;
    expect(engine.error).toContain('Engine Library/Database2/m.db, 5000 bytes');
    expect(engine.error).toContain('could not be read');
  });

  it('lists the tables it saw when none is one it understands', async () => {
    const report = await attemptRecovery(driveWith({ 'Engine Library/Database2/m.db': NO_TRACKS }));
    const engine = report.sources.find((s) => s.kind === 'engine')!;
    expect(report.recovered).toBe(false);
    expect(engine.error).toContain('Engine Library/Database2/m.db');
    expect(engine.error).toContain('no Track table');
    expect(engine.error).toContain('saw tables Information, Settings');
  });

  it('still returns the tracks, and says the playlists are missing and why', async () => {
    const lib = readEngineLibrary(NO_PLAYLISTS);
    expect(lib.tracks).toHaveLength(4);
    expect(lib.problem).toBeUndefined();
    expect(lib.notes?.join(' ')).toContain('No playlist tables this version understands: saw tables Information, Track');
    const report = await attemptRecovery(driveWith({ 'Engine Library/Database2/m.db': NO_PLAYLISTS }));
    expect(report.best?.sidecarNotes.join(' ')).toContain('saw tables Information, Track');
  });

  it('says so when the Engine Library folder holds no m.db, and what it held', async () => {
    const report = await attemptRecovery(driveWith({ 'Engine Library/Database2/hm.db': new Uint8Array(10), 'Engine Library/readme.txt': new Uint8Array(3) }));
    const engine = report.sources.find((s) => s.kind === 'engine')!;
    expect(report.recovered).toBe(false);
    expect(engine.error).toContain('no m.db');
    expect(engine.error).toContain('Engine Library/Database2/hm.db');
  });

  it('adds nothing when there is no Engine Library folder', async () => {
    const report = await attemptRecovery(driveWith({ 'Contents/a.mp3': new Uint8Array(3) }));
    expect(report.sources.filter((s) => s.kind === 'engine')).toHaveLength(0);
  });
});

describe('damaged files never throw or hang', () => {
  const originals = [SCHEMA2, SCHEMA1, LINKED, HIER];

  // The only error allowed out is the typed one the caller already handles.
  const reads = async (bytes: Uint8Array) => {
    for (const read of [() => readEngineLibrary(bytes), () => readEngineLibraryWithCues(bytes)]) {
      try {
        const lib = await read();
        expect(Array.isArray(lib.tracks)).toBe(true);
        expect(Array.isArray(lib.playlists)).toBe(true);
      } catch (err) {
        expect(err).toBeInstanceOf(EngineError);
      }
    }
  };

  it('truncated at 20 offsets', async () => {
    for (const original of originals) {
      for (let i = 0; i < 20; i++) {
        await reads(original.slice(0, Math.floor((original.length * i) / 19)));
      }
    }
  });

  it('with bytes flipped, deterministically', async () => {
    let seed = 12345;
    const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff);
    for (const original of originals) {
      for (let round = 0; round < 25; round++) {
        const copy = original.slice();
        const flips = 1 + (rnd() % 40);
        for (let f = 0; f < flips; f++) copy[100 + (rnd() % (copy.length - 100))] = rnd() & 0xff;
        await reads(copy);
      }
    }
  }, 30_000);

  it('a drive whose files are garbage reports instead of throwing', async () => {
    const garbage = new Uint8Array(20000);
    for (let i = 0; i < garbage.length; i++) garbage[i] = (i * 31 + 7) & 0xff;
    const report = await attemptRecovery(driveWith({ 'Engine Library/m.db': garbage, 'Engine Library/Database2/m.db': SCHEMA1.slice(0, 3000) }));
    expect(report.sources.filter((s) => s.kind === 'engine')).toHaveLength(1);
  });
});
