import { describe, it, expect, vi, afterEach } from 'vitest';
import { deflateSync } from 'node:zlib'; // tests only

// The b-tree walker is replaced by a table of rows: this tests how
// readEngineLibraryWithCues treats PerformanceData, not SQLite parsing (which the
// existing fixture tests cover).
const tables = vi.hoisted(() => ({ rows: {} as Record<string, unknown[]> }));
vi.mock('@/lib/onelibrary/sqlite', () => ({
  SQLiteDatabase: class {
    select(name: string) {
      if (!(name in tables.rows)) throw new Error(`no such table: ${name}`);
      return tables.rows[name];
    }
  },
}));

import { readEngineLibrary, readEngineLibraryWithCues } from './engine';

const cat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};
const f64 = (x: number, le: boolean) => {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setFloat64(0, x, le);
  return b;
};
const i64 = (x: number, le: boolean) => {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigInt64(0, BigInt(x), le);
  return b;
};
const qCompress = (raw: Uint8Array) => {
  const prefix = new Uint8Array(4);
  new DataView(prefix.buffer).setUint32(0, raw.length, false);
  return cat(prefix, new Uint8Array(deflateSync(raw)));
};
const label = (s: string) => cat(Uint8Array.of(s.length), new TextEncoder().encode(s));

const goodRow = (trackId: number) => ({
  trackId,
  trackData: qCompress(cat(f64(44100, false), i64(441000, false))),
  quickCues: qCompress(cat(i64(1, false), label('Drop'), f64(44100, false), Uint8Array.of(255, 9, 8, 7), f64(0, false), Uint8Array.of(0), f64(0, false))),
  loops: cat(i64(0, true)),
  beatData: new Uint8Array(0),
});

const setTables = (perf?: unknown[]) => {
  tables.rows = {
    Track: [
      { id: 1, title: 'A', length: 200, path: '../Contents/a.mp3' },
      { id: 2, title: 'B', length: 200, path: '../Contents/b.mp3' },
    ],
    Playlist: [{ id: 1, title: 'P', parentListId: 0 }],
    PlaylistEntity: [{ listId: 1, trackId: 1 }, { listId: 1, trackId: 2 }],
    ...(perf ? { PerformanceData: perf } : {}),
  };
};
const image = new Uint8Array(16);

afterEach(() => vi.unstubAllGlobals());

describe('readEngineLibraryWithCues', () => {
  it('fills cues for tracks with performance data and leaves the rest alone', async () => {
    setTables([goodRow(1)]);
    const lib = await readEngineLibraryWithCues(image);
    expect(lib.tracks[0].cues).toEqual([{ kind: 'hot', hotCueNumber: 1, timeMs: 1000, rgb: [9, 8, 7], comment: 'Drop' }]);
    expect(lib.tracks[1].cues).toBeUndefined();
    expect(lib.cueWarnings).toBeUndefined();
    expect(lib.playlists).toHaveLength(1);
  });

  it('returns the library untouched when there is no PerformanceData table', async () => {
    setTables();
    const lib = await readEngineLibraryWithCues(image);
    expect(lib.tracks).toHaveLength(2);
    expect(lib.cueWarnings).toBeUndefined();
  });

  it('keeps the track and warns when a blob is malformed', async () => {
    setTables([{ ...goodRow(1), quickCues: Uint8Array.of(0, 0, 0, 9, 1, 2, 3, 4, 5, 6, 7) }, goodRow(2)]);
    const lib = await readEngineLibraryWithCues(image);
    expect(lib.tracks[0].cues).toBeUndefined();
    expect(lib.tracks[1].cues).toHaveLength(1);
    expect(lib.cueWarnings?.[0]).toMatch(/could not be read/);
    expect(lib.tracks).toHaveLength(2);
  });

  it('warns and adds no cues when DecompressionStream is missing', async () => {
    setTables([goodRow(1)]);
    vi.stubGlobal('DecompressionStream', undefined);
    const lib = await readEngineLibraryWithCues(image);
    expect(lib.tracks[0].cues).toBeUndefined();
    expect(lib.cueWarnings?.[0]).toMatch(/cannot decompress/);
    expect(lib.playlists).toHaveLength(1);
  });

  it('ignores rows for tracks that are not in the library', async () => {
    setTables([goodRow(99)]);
    const lib = await readEngineLibraryWithCues(image);
    expect(lib.tracks.every((t) => !t.cues)).toBe(true);
  });

  it('leaves the synchronous reader unchanged', () => {
    setTables([goodRow(1)]);
    expect(readEngineLibrary(image).tracks[0].cues).toBeUndefined();
  });
});
