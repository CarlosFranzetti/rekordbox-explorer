import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseRekordboxDatabaseFromBuffer } from '@/lib/rekordbox-parser';
import type { Playlist } from '@/types/rekordbox';
import { buildExportPdb } from './build';
import { verifyBuiltPdb } from './verify';
import type { BuildLibrary, BuildTrack } from './types';

const template = new Uint8Array(readFileSync(resolve(__dirname, '../../../test/fixtures/real/export.pdb')));
const buf = (b: Uint8Array) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;

/** Deterministic PRNG so a failure reproduces. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

const SAMPLES = ['', 'Plain', 'Café del Mar', 'Ølstykke Œuvre', '東京ナイト', '서울', 'Мосва', '🎧🔥 Drop', 'ü'.repeat(60), 'x'.repeat(200), 'Ñandú — “quotes”'];

function track(id: number, over: Partial<BuildTrack> = {}): BuildTrack {
  return {
    id, title: `T${id}`, artist: 'A', album: '', genre: '', duration: 180, bpm: 128, key: '', rating: 0,
    bitrate: 320, filePath: `/Contents/A/T${id}.mp3`, dateAdded: new Date('2023-05-06'), label: '', ...over,
  };
}

function expectBuilt(lib: BuildLibrary) {
  const r = buildExportPdb(lib, template);
  expect(r.report.reasons).toEqual([]);
  expect(r.report.ok).toBe(true);
  expect(verifyBuiltPdb(r.bytes!, lib).ok).toBe(true);
  return r;
}

const pl = (id: number, name: string, trackIds: number[] = [], children: Playlist[] = [], isFolder = false): Playlist => ({
  id, name, parentId: null, isFolder, children, trackIds,
});

describe('property tests', () => {
  it('0 tracks and 1 track', () => {
    expectBuilt({ tracks: [], playlists: [] });
    expectBuilt({ tracks: [track(1)], playlists: [pl(1, 'One', [1])] });
  });

  it('5,000 tracks with long, accented, CJK, emoji and empty strings', () => {
    const rand = rng(42);
    const pick = () => SAMPLES[Math.floor(rand() * SAMPLES.length)];
    const tracks = Array.from({ length: 5000 }, (_, i) =>
      track(i + 1, {
        title: pick(), artist: pick(), album: pick(), genre: pick(), label: pick(), key: pick().slice(0, 3),
        comment: pick(), mixName: pick(), rating: Math.floor(rand() * 6), year: 1950 + Math.floor(rand() * 70),
        bpm: Math.round(rand() * 20000) / 100, duration: Math.floor(rand() * 900),
        filePath: `/Contents/${pick()}/${i}-${pick()}.mp3`,
      })
    );
    const playlists = [pl(1, 'All', tracks.map((t) => t.id)), pl(2, 'Some', tracks.slice(0, 700).map((t) => t.id))];
    const started = Date.now();
    const r = expectBuilt({ tracks, playlists });
    expect(Date.now() - started).toBeLessThan(30_000);
    expect(r.report.stats.tracks).toBe(5000);
    expect(r.report.stats.entries).toBe(5700);
  }, 60_000);

  it('playlists nested 5 deep, an empty playlist, a childless folder, a track in many playlists, duplicate names', () => {
    const deep = pl(5, 'L5', [1, 2]);
    let node = deep;
    for (let d = 4; d >= 1; d--) node = pl(d, `L${d}`, [], [node], true);
    const many = Array.from({ length: 30 }, (_, i) => pl(100 + i, 'Same name', [1]));
    const lib: BuildLibrary = {
      tracks: [track(1), track(2)],
      playlists: [node, pl(50, 'Empty'), pl(51, 'Childless folder', [], [], true), ...many],
    };
    const r = expectBuilt(lib);
    const db = parseRekordboxDatabaseFromBuffer(buf(r.bytes!));
    let n = db.playlists[0];
    for (let d = 1; d < 5; d++) n = n.children[0];
    expect([n.name, n.trackIds]).toEqual(['L5', [1, 2]]);
    expect(db.playlists.filter((p) => p.name === 'Same name')).toHaveLength(30);
  });

  it('paths at the string-length limits', () => {
    const at = (n: number) => '/Contents/' + 'p'.repeat(n - 10);
    expectBuilt({
      tracks: [
        track(1, { filePath: at(126) }), // longest short ASCII
        track(2, { filePath: at(127) }), // shortest long ASCII
        track(3, { filePath: at(1000) }),
        track(4, { filePath: '/Contents/' + 'é'.repeat(1500) + '/a.mp3' }), // long UTF-16
      ],
      playlists: [],
    });
  });

  it('refuses, with a reason, a row too large for any page', () => {
    const r = buildExportPdb({ tracks: [track(1, { filePath: '/Contents/' + 'q'.repeat(5000) })], playlists: [] }, template);
    expect(r.report.ok).toBe(false);
    expect(r.bytes).toBeUndefined();
    expect(r.report.reasons.join(' ')).toMatch(/larger than a page/);
  });
});

describe('malformed input is repaired or refused, never thrown or hung', () => {
  it('duplicate and zero track ids are reassigned', () => {
    const r = expectBuilt({ tracks: [track(1), track(1, { title: 'dup' }), track(0, { title: 'zero' })], playlists: [pl(1, 'P', [1])] });
    expect(r.report.repairs.join(' ')).toMatch(/given a new one/);
    const db = parseRekordboxDatabaseFromBuffer(buf(r.bytes!));
    expect(db.tracks.map((t) => t.id).sort()).toEqual([1, 2, 3]);
    expect(db.playlists[0].trackIds).toEqual([1]);
  });

  it('an entry to a missing track is dropped and reported', () => {
    const r = expectBuilt({ tracks: [track(1)], playlists: [pl(1, 'P', [1, 99, 1])] });
    expect(r.report.repairs.join(' ')).toMatch(/not in the library/);
    expect(parseRekordboxDatabaseFromBuffer(buf(r.bytes!)).playlists[0].trackIds).toEqual([1, 1]);
  });

  it('a cyclic folder is cut, not followed forever', () => {
    const a = pl(1, 'A', [], [], true);
    const b = pl(2, 'B', [], [a], true);
    a.children.push(b);
    const r = expectBuilt({ tracks: [track(1)], playlists: [a] });
    expect(r.report.repairs.join(' ')).toMatch(/loop/);
  });

  it('duplicate playlist ids, empty names, tracks listed on a folder, broken surrogates', () => {
    const r = expectBuilt({
      tracks: [track(1, { title: 'bad \ud800 text' })],
      playlists: [pl(7, '', [1]), pl(7, 'Second', [1]), pl(8, 'Folder', [1], [], true)],
    });
    expect(r.report.repairs.length).toBeGreaterThanOrEqual(4);
  });

  it('garbage in place of a library returns a report, not an exception', () => {
    for (const junk of [null, undefined, 42, { tracks: 'x', playlists: {} }, { tracks: [null, 5, {}], playlists: [null, 3] }]) {
      const r = buildExportPdb(junk as unknown as BuildLibrary, template);
      expect(typeof r.report.ok).toBe('boolean');
    }
  });

  it('a template that is damaged is refused', () => {
    const damaged = template.slice();
    damaged.fill(0xff, 4096 * 33, 4096 * 35); // the columns table
    const r = buildExportPdb({ tracks: [track(1)], playlists: [] }, damaged);
    expect(r.report.ok).toBe(false);
    expect(r.bytes).toBeUndefined();
  });
});

describe('the verifier itself', () => {
  it('catches a built file that was damaged afterwards', () => {
    const lib: BuildLibrary = { tracks: [track(1), track(2)], playlists: [pl(1, 'P', [2, 1])] };
    const { bytes } = buildExportPdb(lib, template);
    const v = new DataView(buf(bytes!));
    const seqHigh = bytes!.slice();
    new DataView(seqHigh.buffer).setUint32(0x14, 1, true); // file sequence below the pages'
    expect(verifyBuiltPdb(seqHigh, lib).ok).toBe(false);
    const entry = bytes!.slice();
    const tracksFirst = v.getUint32(0x1c + 8, true);
    entry[(tracksFirst + 1) * 4096 + 0x28 + 0x48] ^= 0xff; // a track id
    expect(verifyBuiltPdb(entry, lib).ok).toBe(false);
    expect(verifyBuiltPdb(bytes!, { ...lib, playlists: [pl(1, 'P', [1, 2])] }).ok).toBe(false);
  });
});
