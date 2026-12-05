import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseRekordboxDatabaseFromFile } from './rekordbox-parser';
import { assessPdb } from './recovery';
import { salvagePdb } from './recovery/pdb-salvage';
import { describeLibraryDamage } from './library-damage';

/**
 * The only tests in this project that read a file rekordbox itself wrote.
 * See src/test/fixtures/real/README.md for where it comes from and why it matters.
 */

const real = (name: string) => new Uint8Array(readFileSync(resolve(__dirname, '../test/fixtures/real', name)));
const asFile = (b: Uint8Array) =>
  ({ name: 'export.pdb', size: b.byteLength, arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) }) as unknown as File;

describe('a real rekordbox export', () => {
  it('is read by the parser: tracks, names, tempo, key, paths and the playlist tree', async () => {
    const db = await parseRekordboxDatabaseFromFile(asFile(real('export.pdb')));
    expect(db.tracks).toHaveLength(6);
    const demo = db.tracks.find((t) => t.title === 'Demo Track 1')!;
    expect(demo).toMatchObject({ artist: 'Loopmasters', bpm: 128, key: 'Fm', duration: 172, filePath: '/Contents/Loopmasters/UnknownAlbum/Demo Track 1.mp3' });
    expect(db.playlists.map((p) => p.name)).toEqual(['Playlist 1', 'Folder']);
    expect(db.playlists[1].isFolder).toBe(true);
    expect(db.playlists[1].children.map((p) => [p.name, p.trackIds.length])).toEqual([['Sub Playlist', 2]]);
  });

  // The bug this file found. The header's next_unused_page (53) counts page
  // numbers rekordbox has reserved, not pages in the file (45), so every
  // healthy library was called "truncated — only 85% written".
  it('is assessed as healthy, not as cut short', () => {
    for (const name of ['export.pdb', 'exportExt.pdb']) {
      const a = assessPdb(real(name));
      expect([name, a.health]).toEqual([name, 'ok']);
      expect(a.completeness).toBe(1);
    }
  });

  it('raises no damage warning when it loads', async () => {
    expect(await describeLibraryDamage(new Blob([real('export.pdb')]), 6)).toBeNull();
  });

  it('is still caught when it really is cut short', () => {
    const bytes = real('export.pdb');
    const a = assessPdb(bytes.slice(0, 20 * 4096));
    expect(a.health).toBe('truncated');
    expect(a.pagesExpected).toBe(45);
    expect(a.pagesPresent).toBe(20);
  });

  it('is caught when a page a table needs was never written', () => {
    const bytes = real('export.pdb').slice();
    const view = new DataView(bytes.buffer);
    const firstOfTracks = view.getUint32(0x1c + 8, true);
    const next = view.getUint32(firstOfTracks * 4096 + 12, true);
    bytes.fill(0, next * 4096, (next + 1) * 4096);
    expect(assessPdb(bytes).health).not.toBe('ok');
  });

  it('reads the same library by scanning pages as by following the index', async () => {
    const bytes = real('export.pdb');
    const db = await parseRekordboxDatabaseFromFile(asFile(bytes));
    const salvage = salvagePdb(bytes);
    const scanned = new Map(salvage.database.tracks.map((t) => [t.id, t]));
    expect(scanned.size).toBe(db.tracks.length);
    for (const t of db.tracks) {
      expect(scanned.get(t.id)).toMatchObject({ title: t.title, filePath: t.filePath, bpm: t.bpm });
    }
    expect(salvage.pages.unreadable).toBe(0);
  });

  it('is still readable by scanning when the index in its header is destroyed', async () => {
    const bytes = real('export.pdb').slice();
    bytes.fill(0, 0x1c, 0x1c + 16 * 20);
    const ordinary = await parseRekordboxDatabaseFromFile(asFile(bytes)).catch(() => ({ tracks: [] }));
    expect(ordinary.tracks).toHaveLength(0);
    const salvage = salvagePdb(bytes);
    expect(salvage.database.tracks).toHaveLength(6);
    expect(salvage.database.playlists.length).toBeGreaterThan(0);
  });
});

describe('a real export with pages overwritten', () => {
  // Found by an independent tester: with its middle third overwritten by 0xFF
  // (what erased flash reads back as) the file was called "Complete · 100%
  // present" and loaded with a success message, while both playlists were gone.
  it('is not called complete when pages are overwritten with 0xFF', () => {
    const bytes = real('export.pdb').slice();
    const third = Math.floor(bytes.length / 3 / 4096) * 4096;
    bytes.fill(0xff, third, third * 2);
    const a = assessPdb(bytes);
    expect(a.health).toBe('damaged');
    expect(a.summary).toMatch(/overwritten/);
    expect(a.summary).not.toMatch(/cut short\b.*%/);
  });

  it('warns when such a library loads with tracks but without its playlists', async () => {
    const bytes = real('export.pdb').slice();
    const third = Math.floor(bytes.length / 3 / 4096) * 4096;
    bytes.fill(0xff, third, third * 2);
    const damage = await describeLibraryDamage(new Blob([bytes]), 6);
    expect(damage).not.toBeNull();
    expect(damage!.message).toMatch(/incomplete/i);
  });

  it('still calls the untouched file healthy', () => {
    expect(assessPdb(real('export.pdb')).health).toBe('ok');
    expect(assessPdb(real('exportExt.pdb')).health).toBe('ok');
  });
});
