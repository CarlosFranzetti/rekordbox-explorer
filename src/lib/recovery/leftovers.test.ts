import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { findLeftovers, readLeftover, mergeLeftovers, leftoverSentence, MIN_STRONG_PAGES, PROBE } from './leftovers';
import { scanFragmentWindow, salvagePdb } from './pdb-salvage';
import { attemptRecovery } from './index';
import { rootFromLibraryFiles } from './from-files';
import { parseRekordboxDatabaseFromFile } from '@/lib/rekordbox-parser';
import { MemoryFileSystem } from '@/test/fixtures/memory-fs';
import type { Playlist, RekordboxDatabase } from '@/types/rekordbox';

/*
 * Every fragment here is a slice of the REAL export (src/test/fixtures/real/export.pdb), copied
 * before it is cut or damaged. The file itself is never written.
 *
 * Pages of the real export (4096 bytes each): 2 tracks (6 rows), 6 artists, 10 labels,
 * 12 keys, 14 colours, 16 playlist tree, 18 playlist entries, 34/36/38 column and
 * unknown tables, 40 history, 44 an unknown table. Page 0 is the file header.
 */

const PAGE = 4096;
const REAL = new Uint8Array(readFileSync(resolve(__dirname, '../../test/fixtures/real/export.pdb')));
const REAL_EXT = new Uint8Array(readFileSync(resolve(__dirname, '../../test/fixtures/real/exportExt.pdb')));
const pages = (from: number, to: number) => REAL.slice(from * PAGE, to * PAGE);

/** A File-shaped object: size, slice and arrayBuffer, which is all the reader uses. */
function fileOf(bytes: Uint8Array, name = 'FILE0000.CHK'): File {
  const buf = (b: Uint8Array) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
  return {
    name,
    size: bytes.length,
    arrayBuffer: async () => buf(bytes),
    slice: (a = 0, b?: number) => ({ arrayBuffer: async () => buf(bytes.subarray(a, b)) }),
  } as unknown as File;
}

/** Deterministic noise, so a failure can be repeated. */
function noise(length: number, seed = 1): Uint8Array {
  const out = new Uint8Array(length);
  let x = seed >>> 0 || 1;
  for (let i = 0; i < length; i++) {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    out[i] = x >>> 24;
  }
  return out;
}

const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

const flat = (list: Playlist[]): Playlist[] => list.flatMap((p) => [p, ...flat(p.children)]);
const titles = (db: RekordboxDatabase) => db.tracks.map((t) => t.title).sort();

const asFile = (bytes: Uint8Array) =>
  ({ name: 'export.pdb', size: bytes.length, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) }) as unknown as File;

async function realLibrary(): Promise<RekordboxDatabase> {
  return parseRekordboxDatabaseFromFile(asFile(REAL));
}

async function pieceOf(bytes: Uint8Array, name = 'FILE0000.CHK') {
  const piece = await readLeftover(fileOf(bytes, name), name, 'FOUND.000');
  expect(piece).not.toBeNull();
  return piece!;
}

describe('page alignment without a header', () => {
  it('finds every data page of the real export and none of its index pages', () => {
    const w = scanFragmentWindow(REAL, 0, REAL.length);
    expect(w.phase).toBe(0);
    expect(w.pages).toHaveLength(12);
    expect(w.exportEvidence).toBeGreaterThan(0);
    expect(w.extEvidence).toBe(0);
  });

  it('finds the alignment at any of the 4096 offsets', () => {
    // Sampled, not all 4096: each takes a full pass over 170 KB.
    for (const lead of [0, 1, 2, 511, 512, 1233, 2047, 2048, 3000, 4095]) {
      const shifted = concat(noise(lead, 7), pages(2, 19));
      const w = scanFragmentWindow(shifted, 0, shifted.length);
      expect([lead, w.phase, w.pages.length]).toEqual([lead, lead % PAGE, 7]);
    }
  });
});

describe('fragments of the real export', () => {
  it('reads a slice that starts mid-file on a page boundary', async () => {
    const piece = await pieceOf(pages(2, 19));
    const { db, addedTracks, addedPlaylists } = mergeLeftovers(undefined, [piece]);
    const real = await realLibrary();
    expect(titles(db)).toEqual(titles(real));
    expect(addedTracks).toBe(6);
    expect(addedPlaylists).toBe(flat(real.playlists).filter((p) => !p.isFolder).length);
    const demo = db.tracks.find((t) => t.title === 'Demo Track 1')!;
    expect(demo).toMatchObject({ artist: 'Loopmasters', bpm: 128, filePath: '/Contents/Loopmasters/UnknownAlbum/Demo Track 1.mp3' });
    // The playlists keep their tracks.
    const sub = flat(db.playlists).find((p) => p.name === 'Sub Playlist')!;
    expect(sub.trackIds).toHaveLength(2);
  });

  it('reads a slice that starts 1234 bytes off a page boundary', async () => {
    const start = 2 * PAGE - 1234;
    const piece = await pieceOf(REAL.slice(start, 19 * PAGE - 1234));
    expect(titles(mergeLeftovers(undefined, [piece]).db)).toEqual(titles(await realLibrary()));
  });

  it('reads a slice with garbage before and after it', async () => {
    const piece = await pieceOf(concat(noise(5000, 3), pages(2, 19), noise(7777, 4)));
    expect(mergeLeftovers(undefined, [piece]).db.tracks).toHaveLength(6);
  });

  it('keeps no duplicates from two overlapping slices', async () => {
    const a = await pieceOf(pages(2, 11), 'FILE0000.CHK');
    const b = await pieceOf(pages(6, 19), 'FILE0001.CHK');
    const merged = mergeLeftovers(undefined, [a, b]);
    const ids = merged.db.tracks.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(merged.db.tracks).toHaveLength(6);
    const names = flat(merged.db.playlists).map((p) => p.name);
    expect(new Set(names).size).toBe(names.length);
    // The same two pieces in the other order say the same.
    expect(titles(mergeLeftovers(undefined, [b, a]).db)).toEqual(titles(merged.db));
  });

  it('adds nothing to a library that already has everything', async () => {
    const piece = await pieceOf(pages(2, 19));
    const real = await realLibrary();
    const merged = mergeLeftovers(real, [piece]);
    expect([merged.addedTracks, merged.addedPlaylists]).toEqual([0, 0]);
    expect(merged.db.tracks).toEqual(real.tracks);
    expect(merged.notes).toEqual([]);
  });

  it('adds only what is missing, and never changes what is there', async () => {
    const real = await realLibrary();
    const some = { tracks: real.tracks.slice(0, 2), playlists: [] };
    const merged = mergeLeftovers(some, [await pieceOf(pages(2, 19))]);
    expect(merged.addedTracks).toBe(4);
    expect(merged.db.tracks.slice(0, 2)).toEqual(some.tracks);
    expect(merged.db.tracks).toHaveLength(6);
  });

  it('keeps only the playlist entries whose tracks came back, and says how many did not', async () => {
    const real = await realLibrary();
    const some: RekordboxDatabase = { tracks: real.tracks.slice(0, 2), playlists: [] };
    // Pages 14 to 18: the playlist tree and the entries, but no track rows at all.
    const merged = mergeLeftovers(some, [await pieceOf(pages(14, 19))]);
    const kept = flat(merged.db.playlists).flatMap((p) => p.trackIds);
    expect(kept.every((id) => some.tracks.some((t) => t.id === id))).toBe(true);
    expect(merged.droppedEntries).toBeGreaterThan(0);
    expect(merged.notes.join(' ')).toMatch(/pointed at tracks that were not recovered/);
  });

  it('does not rebuild a deleted-then-restored tree under a different id', async () => {
    const piece = await pieceOf(pages(2, 19));
    const real = await realLibrary();
    // A library whose playlist ids differ but whose names are the same: nothing is added twice.
    const renumbered: RekordboxDatabase = {
      tracks: real.tracks,
      playlists: flat(real.playlists).length ? JSON.parse(JSON.stringify(real.playlists)) : [],
    };
    flat(renumbered.playlists).forEach((p) => (p.id += 500));
    expect(mergeLeftovers(renumbered, [piece]).addedPlaylists).toBe(0);
  });

  it('says in one sentence what came from the pieces', async () => {
    const piece = await pieceOf(pages(2, 19));
    const m = mergeLeftovers(undefined, [piece]);
    expect(leftoverSentence(m, [piece])).toBe(
      `6 tracks and ${m.addedPlaylists} playlists were read from pieces a disk check left in FOUND.000; they may include things you had deleted.`
    );
  });
});

describe('what is not a piece of the library', () => {
  it('turns an MP3-sized buffer away from a small sample', async () => {
    const mp3 = noise(30 * 1024 * 1024, 11);
    for (let i = 0; i < mp3.length; i += 417) mp3[i] = 0xff; // frame-sync-like bytes
    const budget = { read: 0, hitTotal: false };
    const t0 = performance.now();
    const piece = await readLeftover(fileOf(mp3, 'f1234567.mp3'), 'f1234567.mp3', '', budget);
    expect(piece).toBeNull();
    expect(performance.now() - t0).toBeLessThan(2000);
    expect(budget.read).toBeLessThanOrEqual(3 * PROBE); // three sampled windows, never the file
  });

  it('turns away silence, which is all zeros', async () => {
    expect(await readLeftover(fileOf(new Uint8Array(3 * 1024 * 1024)), 'x', '')).toBeNull();
  });

  it('turns away a 0-byte file, a 3-byte file, and one shorter than two pages', async () => {
    for (const bytes of [new Uint8Array(0), new Uint8Array([1, 2, 3]), pages(2, 3), new Uint8Array(MIN_STRONG_PAGES * PAGE - 1)]) {
      expect(await readLeftover(fileOf(bytes), 'x', '')).toBeNull();
    }
  });

  it('turns away exportExt.pdb, whole or cut: its tag pages are not export rows', async () => {
    expect(await readLeftover(fileOf(REAL_EXT), 'x', '')).toBeNull();
    expect(await readLeftover(fileOf(REAL_EXT.slice(7 * PAGE)), 'x', '')).toBeNull();
    // A lone tag page is not read as albums even when it is handed to the scanner directly.
    const w = scanFragmentWindow(REAL_EXT, 0, REAL_EXT.length);
    expect(w.extEvidence).toBeGreaterThan(0);
    expect(w.exportEvidence).toBe(0);
  });

  it('does not let exportExt pages into an export fragment', async () => {
    // Ext pages 7 to 8 (tags, 28 rows) glued to export pages 2 to 18 in one file.
    const mixed = concat(pages(2, 19), REAL_EXT.slice(7 * PAGE, 9 * PAGE));
    const piece = await readLeftover(fileOf(mixed), 'x', '');
    expect(piece).not.toBeNull();
    const { db } = mergeLeftovers(undefined, [piece!]);
    expect(db.tracks).toHaveLength(6);
    // None of the tag names ("Genre", "Acid House", "Techno"...) became an album or an artist.
    for (const t of db.tracks) expect(['Genre', 'Acid House', 'Deep House', 'Techno']).not.toContain(t.album);
  });
});

describe('hostile fragments', () => {
  it('never throws or hangs on a fragment cut at 20 offsets or bit-flipped', async () => {
    const base = pages(2, 19);
    const t0 = performance.now();
    for (let i = 0; i < 20; i++) {
      const cut = Math.floor((base.length * (i + 1)) / 21) + (i % 3) * 77;
      const truncated = base.slice(0, cut);
      const flipped = base.slice();
      for (let k = 0; k < 40; k++) flipped[(k * 1597 + i * 389) % flipped.length] ^= 1 << ((k + i) % 8);
      for (const bytes of [truncated, flipped, concat(noise(i * 211, i + 1), truncated)]) {
        const piece = await readLeftover(fileOf(bytes), 'x', '');
        const merged = mergeLeftovers(undefined, piece ? [piece] : []);
        expect(Array.isArray(merged.db.tracks)).toBe(true);
      }
    }
    expect(performance.now() - t0).toBeLessThan(10_000);
  });

  it('survives the salvage reader being handed a damaged page of every kind', () => {
    for (let i = 0; i < 12; i++) {
      const bytes = pages(2, 19);
      // Wreck one field of the page header per round: row count, free/used sizes, type.
      const page = (i % 6) * PAGE;
      bytes[page + 0x18 + (i % 2)] ^= 0xff;
      expect(() => scanFragmentWindow(bytes, 0, bytes.length)).not.toThrow();
    }
  });
});

describe('finding the pieces on a drive', () => {
  function drive(files: Record<string, Uint8Array>): MemoryFileSystem {
    const fs = new MemoryFileSystem();
    for (const [path, bytes] of Object.entries(files)) fs.seed(path, bytes);
    return fs;
  }

  it('looks in FOUND.nnn, LOST.DIR, recup_dir.n, FSCK files and .CHK files at the root', async () => {
    const piece = pages(2, 19);
    const fs = drive({
      'FOUND.000/FILE0000.CHK': piece,
      'FOUND.001/DIR0000.CHK/FILE0001.CHK': pages(2, 19),
      'LOST.DIR/#12': pages(6, 19),
      'recup_dir.1/f1234567.pdb': pages(14, 19),
      'FSCK0000.REC': pages(2, 11),
      'ROOT0000.CHK': pages(10, 19),
      'Contents/other.bin': piece, // not a place a disk check writes
      'FOUND.000/song.mp3': piece, // a name that cannot be a piece
    });
    const found = await findLeftovers(fs.root);
    expect(found.pieces.map((p) => p.path).sort()).toEqual(
      ['FOUND.000/FILE0000.CHK', 'FOUND.001/DIR0000.CHK/FILE0001.CHK', 'FSCK0000.REC', 'LOST.DIR/#12', 'ROOT0000.CHK', 'recup_dir.1/f1234567.pdb'].sort()
    );
  });

  it('finds nothing, and does not throw, on a drive with no leftovers or one that is gone', async () => {
    expect((await findLeftovers(drive({ 'PIONEER/rekordbox/export.pdb': REAL }).root)).pieces).toEqual([]);
    const gone = drive({ 'FOUND.000/FILE0000.CHK': pages(2, 19) });
    gone.faults.unplugged = true;
    expect((await findLeftovers(gone.root)).pieces).toEqual([]);
  });

  it('stops reading at its caps and says so', async () => {
    const files: Record<string, Uint8Array> = {};
    for (let i = 0; i < 450; i++) files[`FOUND.000/FILE${String(i).padStart(4, '0')}.CHK`] = noise(PAGE * 2, i + 1);
    const found = await findLeftovers(drive(files).root);
    expect(found.examined).toBeLessThanOrEqual(400);
    expect(found.notes.join(' ')).toMatch(/first 400 leftover files/);
  });

  it('rebuilds a drive whose export.pdb was zeroed from a piece in FOUND.000', async () => {
    const fs = drive({
      'PIONEER/rekordbox/export.pdb': new Uint8Array(REAL.length),
      'FOUND.000/FILE0000.CHK': pages(2, 19),
    });
    const report = await attemptRecovery(fs.root);
    expect(report.recovered).toBe(true);
    expect(report.best?.kind).toBe('leftover');
    expect(report.best?.library?.tracks).toHaveLength(6);
    expect(report.summary).toMatch(/6 tracks and \d+ playlists were read from pieces a disk check left in FOUND\.000; they may include things you had deleted\./);
    expect(report.xml).toContain('Demo Track 1');
    expect(report.best?.sidecarNotes.join(' ')).toMatch(/From pieces left by a disk check/);
  });

  it('adds to a library that survived only where the pieces have more, and labels it', async () => {
    // export.pdb keeps its header and tracks (pages 0 to 3) but lost everything after them.
    const damaged = REAL.slice();
    damaged.fill(0, 3 * PAGE);
    const fs = drive({ 'PIONEER/rekordbox/export.pdb': damaged, 'FOUND.000/FILE0000.CHK': pages(2, 19) });
    const report = await attemptRecovery(fs.root);
    expect(report.recovered).toBe(true);
    expect(report.best?.library?.tracks).toHaveLength(6);
    expect(report.summary).toMatch(/were read from pieces a disk check left in FOUND\.000/);
    expect(flat(report.best!.library!.playlists).filter((p) => !p.isFolder).length).toBeGreaterThan(0);
  });

  it('says nothing about pieces when the library already holds everything', async () => {
    const fs = drive({ 'PIONEER/rekordbox/export.pdb': REAL, 'FOUND.000/FILE0000.CHK': pages(2, 19) });
    const report = await attemptRecovery(fs.root);
    expect(report.summary).not.toMatch(/disk check/);
    expect(report.best?.library?.tracks).toHaveLength(6);
  });

  it('does not make rows out of an exportExt.pdb the disk check moved', async () => {
    const fs = drive({ 'PIONEER/rekordbox/export.pdb': new Uint8Array(REAL.length), 'FOUND.000/FILE0000.CHK': REAL_EXT });
    const report = await attemptRecovery(fs.root);
    expect(report.recovered).toBe(false);
  });
});

describe('the picked-files route', () => {
  function pick(name: string, bytes: Uint8Array): File {
    const f = new File([bytes as BlobPart], name);
    const buf = (b: Uint8Array) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
    Object.defineProperty(f, 'arrayBuffer', { value: async () => buf(bytes) });
    Object.defineProperty(f, 'slice', { value: (a = 0, b?: number) => ({ arrayBuffer: async () => buf(bytes.subarray(a, b)) }) });
    return f;
  }

  it('treats an unknown name that holds library pages as a piece of a library', async () => {
    const files = [
      pick('FILE0000.CHK', pages(2, 11)),
      pick('FSCK0000.REC', pages(10, 19)),
      pick('f1234567.pdb', pages(14, 19)),
      pick('0001', pages(2, 19)),
      pick('song.mp3', noise(3 * PAGE + 5, 5)),
      pick('notes', noise(100, 6)),
    ];
    const { recognised, ignored, root } = await rootFromLibraryFiles(files);
    expect(recognised.map((r) => r.file).sort()).toEqual(['0001', 'f1234567.pdb', 'FILE0000.CHK', 'FSCK0000.REC'].sort());
    expect(recognised.every((r) => r.note === 'piece of a library')).toBe(true);
    expect(ignored.map((i) => i.split(' ')[0]).sort()).toEqual(['notes', 'song.mp3']);
    const report = await attemptRecovery(root);
    expect(report.best?.library?.tracks).toHaveLength(6);
  });

  it('still takes a whole export.pdb under an odd name for the database it is', async () => {
    const { recognised } = await rootFromLibraryFiles([pick('FILE0009.CHK', REAL)]);
    expect(recognised).toHaveLength(1);
    expect(recognised[0].as).toBe('PIONEER/rekordbox/export.pdb');
  });
});

describe('what the page scan itself still does', () => {
  it('reads the whole real export as before', () => {
    expect(salvagePdb(REAL).database.tracks).toHaveLength(6);
  });
});
