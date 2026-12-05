import { describe, it, expect } from 'vitest';
import { parseRekordboxDatabaseFromFile } from './rekordbox-parser';
import {
  buildPdb,
  encodeArtistRow,
  encodeEntryRow,
  encodeTrackRow,
  encodeTreeRow,
  TYPE_ARTISTS,
  TYPE_PLAYLIST_ENTRIES,
  TYPE_PLAYLIST_TREE,
  TYPE_TRACKS,
  type FixtureTable,
} from '@/test/fixtures/pdb-fixture';
import type { Playlist } from '@/types/rekordbox';

/**
 * This parser is the product. It had no tests on this branch, which is how it
 * came to drop real tracks over one implausible number without anyone noticing.
 *
 * The images are built by a fixture written independently of the parser, so
 * these check two implementations against each other rather than one against
 * itself. Every case here is something a real or damaged drive can produce.
 */

// jsdom's File has no arrayBuffer(); the parser only needs that and a size.
const asFile = (buffer: ArrayBuffer) =>
  ({ name: 'export.pdb', size: buffer.byteLength, arrayBuffer: async () => buffer }) as unknown as File;

const parse = (tables: FixtureTable[]) => parseRekordboxDatabaseFromFile(asFile(buildPdb(tables)));

const track = (id: number, fields: Partial<Parameters<typeof encodeTrackRow>[0]> = {}) =>
  encodeTrackRow({ id, title: `Track ${id}`, filePath: `/Contents/t${id}.mp3`, artistId: 1, bpm: 128, duration: 300, ...fields });

const artists: FixtureTable = { type: TYPE_ARTISTS, rows: [encodeArtistRow(1, 'Quadrant')] };

const flatten = (playlists: Playlist[]): Playlist[] => playlists.flatMap((p) => [p, ...flatten(p.children)]);

describe('tracks', () => {
  it('reads titles, artists, paths, tempo and length', async () => {
    const db = await parse([{ type: TYPE_TRACKS, rows: [track(1, { title: 'Afterglow', bpm: 128, duration: 463 })] }, artists]);
    expect(db.tracks).toHaveLength(1);
    expect(db.tracks[0]).toMatchObject({ id: 1, title: 'Afterglow', artist: 'Quadrant', bpm: 128, duration: 463, filePath: '/Contents/t1.mp3' });
  });

  // A 32-bit 192 kHz WAV is 12,288 kbps. The old ceiling of 10,000 removed
  // the whole track from the library and from every playlist it was in.
  it('keeps a hi-res track whose bitrate is above the old ceiling', async () => {
    const db = await parse([{ type: TYPE_TRACKS, rows: [track(1, { bitrate: 12288 })] }, artists]);
    expect(db.tracks).toHaveLength(1);
    expect(db.tracks[0].bitrate).toBe(12288);
  });

  it('blanks an absurd number instead of dropping the track', async () => {
    const db = await parse([{ type: TYPE_TRACKS, rows: [track(1, { bpm: 99999 }), track(2)] }, artists]);
    expect(db.tracks.map((t) => t.id).sort()).toEqual([1, 2]);
    expect(db.tracks.find((t) => t.id === 1)!.bpm).toBe(0);
  });
});

describe('playlist tree', () => {
  const tree = (nodes: Parameters<typeof encodeTreeRow>[0][], entries: [number, number][] = []): FixtureTable[] => [
    { type: TYPE_TRACKS, rows: [track(1), track(2)] },
    artists,
    { type: TYPE_PLAYLIST_TREE, rows: nodes.map(encodeTreeRow) },
    { type: TYPE_PLAYLIST_ENTRIES, rows: entries.map(([playlistId, trackId], i) => encodeEntryRow({ playlistId, trackId, entryIndex: i })) },
  ];

  it('nests playlists in folders and keeps their tracks in order', async () => {
    const db = await parse(
      tree(
        [
          { id: 1, parentId: 0, sortOrder: 0, isFolder: true, name: 'Gigs' },
          { id: 2, parentId: 1, sortOrder: 0, isFolder: false, name: 'Friday' },
        ],
        [[2, 2], [2, 1]]
      )
    );
    expect(db.playlists.map((p) => p.name)).toEqual(['Gigs']);
    expect(db.playlists[0].children[0]).toMatchObject({ name: 'Friday', trackIds: [2, 1] });
  });

  // The folder row sat on a page that was never written. Everything inside
  // used to vanish; the tracks were still there and the lists were not.
  it('shows a playlist at the top level when its folder is missing', async () => {
    const db = await parse(tree([{ id: 2, parentId: 77, sortOrder: 0, isFolder: false, name: 'Friday' }], [[2, 1]]));
    expect(db.playlists.map((p) => p.name)).toEqual(['Friday']);
    expect(db.playlists[0].trackIds).toEqual([1]);
    expect(db.playlists[0].parentId).toBeNull();
  });

  it('orders playlists inside a folder the way the players do, not by where their rows sit', async () => {
    const db = await parse(
      tree([
        { id: 1, parentId: 0, sortOrder: 0, isFolder: true, name: 'Gigs' },
        { id: 2, parentId: 1, sortOrder: 2, isFolder: false, name: 'Third' },
        { id: 3, parentId: 1, sortOrder: 0, isFolder: false, name: 'First' },
        { id: 4, parentId: 1, sortOrder: 1, isFolder: false, name: 'Second' },
      ])
    );
    expect(db.playlists[0].children.map((p) => p.name)).toEqual(['First', 'Second', 'Third']);
  });

  it('survives a folder that claims to contain itself', async () => {
    const db = await parse(tree([{ id: 5, parentId: 5, sortOrder: 0, isFolder: true, name: 'Loop' }]));
    expect(flatten(db.playlists).map((p) => p.name)).toEqual(['Loop']);
  });
});

describe('hostile and damaged files', () => {
  it('does not walk a table again for every time the header lists it', async () => {
    const tables: FixtureTable[] = [{ type: TYPE_TRACKS, rows: Array.from({ length: 300 }, (_, i) => track(i + 1)) }, artists];
    const buffer = buildPdb(tables);
    const view = new DataView(buffer);
    // Repeat the first table pointer 200 times in the header's free space.
    const first = [0, 4, 8, 12].map((o) => view.getUint32(0x1c + o, true));
    const listed = view.getUint32(0x08, true);
    const extra = 200;
    for (let i = 0; i < extra; i++) first.forEach((v, j) => view.setUint32(0x1c + (listed + i) * 16 + j * 4, v, true));
    view.setUint32(0x08, listed + extra, true);

    const started = performance.now();
    const db = await parseRekordboxDatabaseFromFile(asFile(buffer));
    expect(db.tracks).toHaveLength(300);
    expect(performance.now() - started).toBeLessThan(1500);
  });

  it('reads what it can from a file cut short, without throwing', async () => {
    const buffer = buildPdb([{ type: TYPE_TRACKS, rows: Array.from({ length: 200 }, (_, i) => track(i + 1)) }, artists]);
    const cut = buffer.slice(0, buffer.byteLength - 4096 - 100);
    const db = await parseRekordboxDatabaseFromFile(asFile(cut));
    expect(db.tracks.length).toBeGreaterThan(0);
  });

  it('never hangs on noise', async () => {
    const noise = new Uint8Array(64 * 1024);
    for (let i = 0; i < noise.length; i++) noise[i] = (i * 2654435761) >>> 24;
    new DataView(noise.buffer).setUint32(4, 4096, true);
    new DataView(noise.buffer).setUint32(8, 20, true);
    const started = performance.now();
    await parseRekordboxDatabaseFromFile(asFile(noise.buffer)).catch(() => undefined);
    expect(performance.now() - started).toBeLessThan(2000);
  });
});
