import { describe, it, expect } from 'vitest';
import { salvagePdb } from './pdb-salvage';
import { parseRekordboxDatabaseFromFile } from '@/lib/rekordbox-parser';
import {
  buildPdb,
  encodeAlbumRow,
  encodeArtistRow,
  encodeEntryRow,
  encodeIdNameRow,
  encodeTrackRow,
  encodeTreeRow,
  TYPE_ALBUMS,
  TYPE_ARTISTS,
  TYPE_GENRES,
  TYPE_KEYS,
  TYPE_LABELS,
  TYPE_PLAYLIST_ENTRIES,
  TYPE_PLAYLIST_TREE,
  TYPE_TRACKS,
  type FixtureTable,
} from '@/test/fixtures/pdb-fixture';
import type { Playlist } from '@/types/rekordbox';

/*
 * Every image here is SYNTHETIC: built by the fixture encoder, then damaged on purpose.
 * No real export.pdb was available. What these prove is that the scanner agrees with the
 * chain reader on a clean image and keeps working when the chains are gone; they cannot
 * prove it agrees with a real CDJ-exported drive.
 */

const PAGE = 4096;
const TYPE_HISTORY_PLAYLISTS = 11;
const TYPE_HISTORY_ENTRIES = 12;

const asFile = (bytes: Uint8Array) =>
  ({ name: 'export.pdb', size: bytes.length, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) }) as unknown as File;

const TRACKS = 60; // spans several pages at 4096 bytes

const track = (id: number, title = `Track ${id}`) =>
  encodeTrackRow({
    id,
    title,
    filePath: `/Contents/t${id}.mp3`,
    artistId: 1 + (id % 2),
    albumId: 1,
    genreId: 1,
    keyId: 1,
    labelId: 1,
    bpm: 120 + id,
    duration: 200 + id,
    year: 2020,
    rating: 3,
  });

function library(extra: FixtureTable[] = [], options: { lenPage?: number; tracks?: number } = {}): Uint8Array {
  const tracks = Array.from({ length: options.tracks ?? TRACKS }, (_, i) => track(i + 1));
  const tables: FixtureTable[] = [
    { type: TYPE_TRACKS, rows: tracks },
    { type: TYPE_ARTISTS, rows: [encodeArtistRow(1, 'Quadrant'), encodeArtistRow(2, 'Ünïcode Artist', { far: true })] },
    { type: TYPE_ALBUMS, rows: [encodeAlbumRow(1, 'First Light')] },
    { type: TYPE_GENRES, rows: [encodeIdNameRow(1, 'Techno')] },
    { type: TYPE_KEYS, rows: [encodeIdNameRow(1, '8A', 8)] },
    { type: TYPE_LABELS, rows: [encodeIdNameRow(1, 'Nightshade')] },
    {
      type: TYPE_PLAYLIST_TREE,
      rows: [
        { id: 1, parentId: 0, sortOrder: 1, isFolder: true, name: 'Gigs' },
        { id: 2, parentId: 1, sortOrder: 1, isFolder: false, name: 'Late' },
        { id: 3, parentId: 1, sortOrder: 0, isFolder: false, name: 'Early' },
        { id: 4, parentId: 0, sortOrder: 0, isFolder: false, name: 'Peak' },
      ].map(encodeTreeRow),
    },
    {
      type: TYPE_PLAYLIST_ENTRIES,
      rows: [2, 3, 4].flatMap((playlistId) =>
        [0, 1, 2, 3].map((i) => encodeEntryRow({ playlistId, entryIndex: i, trackId: playlistId * 10 + i }))
      ),
    },
    ...extra,
  ];
  return new Uint8Array(buildPdb(tables, { lenPage: options.lenPage }));
}

const flatten = (playlists: Playlist[]): Playlist[] => playlists.flatMap((p) => [p, ...flatten(p.children)]);
const shape = (playlists: Playlist[]): unknown =>
  playlists.map((p) => ({ name: p.name, isFolder: p.isFolder, trackIds: p.trackIds, children: shape(p.children) }));
const ids = (r: { database: { tracks: { id: number }[] } }) => r.database.tracks.map((t) => t.id).sort((a, b) => a - b);
const ALL_IDS = Array.from({ length: TRACKS }, (_, i) => i + 1);

/** Page slots of a given type in an image, in file order. */
function pagesOfType(bytes: Uint8Array, type: number, pageSize = PAGE): number[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const out: number[] = [];
  for (let slot = 1; (slot + 1) * pageSize <= bytes.length; slot++) {
    if (view.getUint32(slot * pageSize + 8, true) === type) out.push(slot);
  }
  return out;
}

const rowsOnPage = (bytes: Uint8Array, slot: number) =>
  (new DataView(bytes.buffer, bytes.byteOffset, bytes.length).getUint32(slot * PAGE + 0x18, true) >> 13) & 0x7ff;

/** Write one data page into `bytes` at `slot` (a minimal independent copy of the page layout). */
function writePage(bytes: Uint8Array, slot: number, type: number, sequence: number, rows: Uint8Array[], pageSize = PAGE): void {
  const base = slot * pageSize;
  bytes.fill(0, base, base + pageSize);
  const view = new DataView(bytes.buffer, bytes.byteOffset + base, pageSize);
  view.setUint32(0x04, slot, true);
  view.setUint32(0x08, type, true);
  view.setUint32(0x0c, 0xfffff, true);
  view.setUint32(0x10, sequence, true);
  let used = 0;
  rows.forEach((row, i) => {
    bytes.set(row, base + 0x28 + used);
    const groupBase = pageSize - Math.floor(i / 16) * 0x24;
    view.setUint16(groupBase - 6 - (i % 16) * 2, used, true);
    view.setUint16(groupBase - 4, view.getUint16(groupBase - 4, true) | (1 << (i % 16)), true);
    used += row.length;
  });
  const n = rows.length;
  view.setUint32(0x18, (n & 0x1fff) | ((n & 0x7ff) << 13) | (0x24 << 24), true);
  view.setUint16(0x1e, used, true);
}

const grow = (bytes: Uint8Array, pages: number): Uint8Array => {
  const out = new Uint8Array(bytes.length + pages * PAGE);
  out.set(bytes);
  return out;
};

describe('salvagePdb on an intact image', () => {
  it('finds the same tracks and playlists as the chain reader', async () => {
    const bytes = library();
    const salvaged = salvagePdb(bytes);
    const parsed = await parseRekordboxDatabaseFromFile(asFile(bytes));

    const strip = (tracks: typeof parsed.tracks) => tracks.map(({ dateAdded: _d, ...rest }) => rest).sort((a, b) => a.id - b.id);
    expect(strip(salvaged.database.tracks)).toEqual(strip(parsed.tracks));
    expect(shape(salvaged.database.playlists)).toEqual(shape(parsed.playlists));

    expect(salvaged.pageSizeInferred).toBe(false);
    expect(salvaged.pageSize).toBe(PAGE);
    expect(salvaged.pages.unreadable).toBe(0);
    expect(salvaged.pages.reachedOnlyByScan).toBe(0);
    expect(salvaged.rows).toMatchObject({ tracks: TRACKS, playlists: 4, playlistEntries: 12, superseded: 0, undecodable: 0 });
    expect(salvaged.pages.byType[TYPE_TRACKS]).toBeGreaterThan(1);
    expect(salvaged.notes.join(' ')).not.toMatch(/never written|not linked|damaged/);
  });

  it('resolves names, orders playlists by sort order and decodes UTF-16 names', () => {
    const r = salvagePdb(library());
    const t = r.database.tracks.find((x) => x.id === 1)!;
    expect(t).toMatchObject({ artist: 'Ünïcode Artist', album: 'First Light', genre: 'Techno', key: '8A', label: 'Nightshade' });
    expect(r.database.playlists.map((p) => p.name)).toEqual(['Peak', 'Gigs']);
    expect(r.database.playlists[1].children.map((p) => p.name)).toEqual(['Early', 'Late']);
  });

  it('uses the header page size rather than assuming 4096', () => {
    const r = salvagePdb(library([], { lenPage: 8192 }));
    expect(r.pageSize).toBe(8192);
    expect(r.pageSizeInferred).toBe(false);
    expect(ids(r)).toEqual(ALL_IDS);
  });
});

describe('salvagePdb when the index is damaged', () => {
  it('finds everything with the table pointers zeroed', () => {
    const bytes = library();
    bytes.fill(0, 0x1c, 0x1c + 16 * 8);
    const r = salvagePdb(bytes);
    expect(ids(r)).toEqual(ALL_IDS);
    expect(r.database.playlists).toHaveLength(2);
    expect(r.pages.reachedOnlyByScan).toBe(r.pages.valid);
    expect(r.notes.join(' ')).toMatch(/not linked from the file's index/);
  });

  it('keeps pages after one overwritten next_page link', async () => {
    const bytes = library();
    const [, second] = pagesOfType(bytes, TYPE_TRACKS).filter((s) => rowsOnPage(bytes, s) > 0);
    new DataView(bytes.buffer).setUint32(second * PAGE + 0x0c, 0xdeadbeef, true);

    // The chain reader loses what follows the break; the scanner does not.
    const parsed = await parseRekordboxDatabaseFromFile(asFile(bytes));
    expect(parsed.tracks.length).toBeLessThan(TRACKS);

    const r = salvagePdb(bytes);
    expect(ids(r)).toEqual(ALL_IDS);
    expect(r.pages.reachedOnlyByScan).toBeGreaterThan(0);
    expect(r.pages.unreadable).toBe(0);
  });

  it('infers the page size when the first 64 bytes are 0xFF', () => {
    const bytes = library();
    bytes.fill(0xff, 0, 64);
    const r = salvagePdb(bytes);
    expect(r.pageSizeInferred).toBe(true);
    expect(r.pageSize).toBe(PAGE);
    expect(ids(r)).toEqual(ALL_IDS);
    expect(r.notes.join(' ')).toMatch(/page size \(4,096 bytes\) was worked out/);
  });

  it('infers a different page size too', () => {
    const bytes = library([], { lenPage: 8192 });
    bytes.fill(0xff, 0, 64);
    const r = salvagePdb(bytes);
    expect(r.pageSize).toBe(8192);
    expect(ids(r)).toEqual(ALL_IDS);
  });

  it('ignores a header page size that is a power of two but wrong', () => {
    const bytes = library();
    new DataView(bytes.buffer).setUint32(4, 1024, true);
    const r = salvagePdb(bytes);
    expect(r.pageSize).toBe(PAGE);
    expect(r.pageSizeInferred).toBe(true);
    expect(ids(r)).toEqual(ALL_IDS);
  });

  it('loses only the rows of a page overwritten with noise', () => {
    const bytes = library();
    const target = pagesOfType(bytes, TYPE_TRACKS).filter((s) => rowsOnPage(bytes, s) > 0)[1];
    const lost = rowsOnPage(bytes, target);
    let x = 12345;
    for (let i = 0; i < PAGE; i++) {
      x = (x * 1103515245 + 12345) & 0x7fffffff;
      bytes[target * PAGE + i] = x >> 16;
    }
    const r = salvagePdb(bytes);
    expect(r.database.tracks).toHaveLength(TRACKS - lost);
    expect(r.pages.unreadable).toBe(1);
    expect(r.notes.join(' ')).toMatch(/1 page was damaged/);
  });
});

describe('duplicates and deleted rows', () => {
  it('keeps the copy on the page with the newest sequence', () => {
    // Sequence in the fixture is 42. A stale page with 7 must lose; the image keeps its title.
    const bytes = grow(library(), 1);
    const slot = bytes.length / PAGE - 1;
    writePage(bytes, slot, TYPE_TRACKS, 7, [track(1, 'STALE TITLE')]);
    const r = salvagePdb(bytes);
    expect(r.database.tracks.find((t) => t.id === 1)!.title).toBe('Track 1');
    expect(r.rows.superseded).toBe(1);
    expect(r.database.tracks).toHaveLength(TRACKS);
    expect(r.notes.join(' ')).toMatch(/found more than once/);
  });

  it('lets a newer page win even when it comes earlier in the file', () => {
    const bytes = grow(library(), 1);
    const slot = bytes.length / PAGE - 1;
    writePage(bytes, slot, TYPE_TRACKS, 99, [track(1, 'EDITED LATER')]);
    const r = salvagePdb(bytes);
    expect(r.database.tracks.find((t) => t.id === 1)!.title).toBe('EDITED LATER');
    expect(r.rows.superseded).toBe(1);
  });

  it('does not return a row whose presence bit is cleared', () => {
    const bytes = library();
    const first = pagesOfType(bytes, TYPE_TRACKS).find((s) => rowsOnPage(bytes, s) > 0)!;
    const view = new DataView(bytes.buffer);
    const flagsAt = first * PAGE + PAGE - 4;
    view.setUint16(flagsAt, view.getUint16(flagsAt, true) & ~1, true); // row 0 = track 1
    const r = salvagePdb(bytes);
    expect(ids(r)).toEqual(ALL_IDS.filter((id) => id !== 1));
  });
});

describe('truncation', () => {
  it('returns what is present and says the rest was never written', () => {
    const bytes = library([], { tracks: 600 });
    const half = bytes.slice(0, Math.floor(bytes.length / 2 / PAGE) * PAGE);
    const r = salvagePdb(half);
    expect(r.database.tracks.length).toBeGreaterThan(0);
    expect(r.database.tracks.length).toBeLessThan(600);
    const text = r.notes.join(' ');
    expect(text).toMatch(/should have/);
    expect(text).toMatch(/cannot bring back what was never written/);
  });

  it('notices a file cut off in the middle of a page', () => {
    const bytes = library();
    const r = salvagePdb(bytes.slice(0, bytes.length - 1000));
    expect(r.pages.unreadable).toBe(1);
    expect(r.notes.join(' ')).toMatch(/cannot bring back/);
    expect(r.notes.join(' ')).not.toMatch(/damaged where/);
  });
});

describe('history tables', () => {
  const historyList = (id: number, name: string) => encodeIdNameRow(id, name);
  // [ksy history_entry_row] track_id, playlist_id, entry_index — not the playlist-entry order.
  const historyEntry = (trackId: number, playlistId: number, index: number) => {
    const row = new Uint8Array(12);
    const v = new DataView(row.buffer);
    v.setUint32(0, trackId, true);
    v.setUint32(4, playlistId, true);
    v.setUint32(8, index, true);
    return row;
  };

  it('returns them under a HISTORY folder in entry order, with ids that do not collide', () => {
    const bytes = library([
      { type: TYPE_HISTORY_PLAYLISTS, rows: [historyList(2, 'HISTORY 002'), historyList(1, 'HISTORY 001')] },
      {
        type: TYPE_HISTORY_ENTRIES,
        rows: [historyEntry(7, 1, 2), historyEntry(5, 1, 0), historyEntry(6, 1, 1), historyEntry(9, 2, 0)],
      },
    ]);
    const r = salvagePdb(bytes);
    const folder = r.database.playlists.find((p) => p.name === 'HISTORY')!;
    expect(folder.isFolder).toBe(true);
    expect(folder.children.map((c) => [c.name, c.trackIds])).toEqual([
      ['HISTORY 001', [5, 6, 7]],
      ['HISTORY 002', [9]],
    ]);
    expect(r.historyPlaylists).toBe(2);
    const all = flatten(r.database.playlists).map((p) => p.id);
    expect(new Set(all).size).toBe(all.length);
    expect(r.notes.join(' ')).toMatch(/2 history playlists were recovered/);
  });

  it('adds no HISTORY folder when there are none', () => {
    expect(salvagePdb(library()).database.playlists.some((p) => p.name === 'HISTORY')).toBe(false);
  });
});

describe('playlists', () => {
  it('promotes a playlist whose folder is lost and keeps tracks of a playlist whose row is lost', () => {
    const bytes = new Uint8Array(
      buildPdb([
        { type: TYPE_PLAYLIST_TREE, rows: [encodeTreeRow({ id: 5, parentId: 99, sortOrder: 0, isFolder: false, name: 'Lost folder child' })] },
        { type: TYPE_PLAYLIST_ENTRIES, rows: [encodeEntryRow({ playlistId: 5, entryIndex: 0, trackId: 1 }), encodeEntryRow({ playlistId: 8, entryIndex: 0, trackId: 2 })] },
      ])
    );
    const r = salvagePdb(bytes);
    expect(r.database.playlists.map((p) => [p.name, p.trackIds])).toEqual([
      ['Lost folder child', [1]],
      ['Playlist 8 (name not recovered)', [2]],
    ]);
  });

  it('breaks a folder loop instead of dropping both folders', () => {
    const bytes = new Uint8Array(
      buildPdb([
        {
          type: TYPE_PLAYLIST_TREE,
          rows: [
            encodeTreeRow({ id: 1, parentId: 2, sortOrder: 0, isFolder: true, name: 'A' }),
            encodeTreeRow({ id: 2, parentId: 1, sortOrder: 0, isFolder: true, name: 'B' }),
          ],
        },
      ])
    );
    const r = salvagePdb(bytes);
    expect(flatten(r.database.playlists).map((p) => p.name).sort()).toEqual(['A', 'B']);
  });
});

describe('hostile input', () => {
  it('handles an empty array', () => {
    const r = salvagePdb(new Uint8Array(0));
    expect(r.database).toEqual({ tracks: [], playlists: [] });
    expect(r.notes[0]).toMatch(/empty/);
  });

  it('handles a tiny array', () => {
    expect(() => salvagePdb(new Uint8Array(7))).not.toThrow();
  });

  it('handles an all-zero file as unwritten, not corrupt', () => {
    const r = salvagePdb(new Uint8Array(PAGE * 10));
    expect(r.pages.valid).toBe(0);
    expect(r.pages.unreadable).toBe(0);
    expect(r.pages.blank).toBe(r.pages.total);
    expect(r.database.tracks).toEqual([]);
    expect(r.notes.join(' ')).toMatch(/No pages/);
  });

  it('handles 2 MB of noise', () => {
    const noise = new Uint8Array(2 * 1024 * 1024);
    let x = 1;
    for (let i = 0; i < noise.length; i++) {
      x = (x * 1664525 + 1013904223) >>> 0;
      noise[i] = x >>> 24;
    }
    const r = salvagePdb(noise);
    expect(r.pages.valid).toBe(0);
    expect(r.database.tracks).toEqual([]);
  });

  it('finishes 50 MB of noise quickly', () => {
    const noise = new Uint8Array(50 * 1024 * 1024);
    let x = 7;
    for (let i = 0; i < noise.length; i++) {
      x = (x * 1664525 + 1013904223) >>> 0;
      noise[i] = x >>> 24;
    }
    const started = Date.now();
    const r = salvagePdb(noise);
    expect(Date.now() - started).toBeLessThan(5000);
    expect(r.pages.valid).toBe(0);
  }, 30000);

  it('does not read past a page when row offsets and string lengths lie', () => {
    const bytes = library();
    const slot = pagesOfType(bytes, TYPE_TRACKS).find((s) => rowsOnPage(bytes, s) > 0)!;
    const view = new DataView(bytes.buffer);
    // Point every row offset at the very end of the page.
    for (let i = 0; i < 16; i++) view.setUint16(slot * PAGE + PAGE - 6 - i * 2, 0xffff, true);
    expect(() => salvagePdb(bytes)).not.toThrow();
    const r = salvagePdb(bytes);
    expect(r.rows.undecodable).toBeGreaterThan(0);
  });

  it('survives a file whose every byte after the header is 0xFF', () => {
    const bytes = library();
    bytes.fill(0xff, PAGE);
    expect(() => salvagePdb(bytes)).not.toThrow();
  });
});
