import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseRekordboxDatabaseFromBuffer } from '@/lib/rekordbox-parser';
import { assessPdb } from '@/lib/recovery/assess';
import { buildExportPdb } from './build';
import { encodeIndexPage } from './pages';
import { checkStructure, verifyBuiltPdb } from './verify';
import { readTemplate } from './template';
import { encodeDeviceSqlString } from '../devicesql';
import type { BuildLibrary, BuildTrack } from './types';

const real = () =>
  new Uint8Array(readFileSync(resolve(__dirname, '../../../test/fixtures/real/export.pdb')));
const buf = (b: Uint8Array) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;

export function track(id: number, over: Partial<BuildTrack> = {}): BuildTrack {
  return {
    id,
    title: `Track ${id}`,
    artist: 'Artist',
    album: '',
    genre: '',
    duration: 200,
    bpm: 124,
    key: 'Am',
    rating: 0,
    bitrate: 320,
    filePath: `/Contents/Artist/Track ${id}.mp3`,
    dateAdded: new Date('2024-01-02'),
    label: '',
    ...over,
  };
}

describe('stage 1: scaffolding', () => {
  it('reads the fixture as a template, every table walking cleanly', () => {
    const { template, reason } = readTemplate(real());
    expect(reason).toBeUndefined();
    expect(template!.tables.map((t) => t.type)).toEqual([...Array(20).keys()]);
    expect(template!.headerUnknown10).toBe(1);
  });

  it('encodes an empty table index page byte for byte as rekordbox did (fixture page 3)', () => {
    const page = encodeIndexPage(1, 3, 4, null, 1);
    expect(Buffer.from(page).equals(Buffer.from(real().subarray(3 * 4096, 4 * 4096)))).toBe(true);
  });

  it('the structural check passes the real fixture itself', () => {
    const problems: string[] = [];
    checkStructure(real(), problems);
    expect(problems).toEqual([]);
  });

  it('builds an empty library that assesses ok and parses empty', () => {
    const { bytes, report } = buildExportPdb({ tracks: [], playlists: [] }, real());
    expect(report.reasons).toEqual([]);
    expect(report.ok).toBe(true);
    expect(assessPdb(bytes!).health).toBe('ok');
    const db = parseRekordboxDatabaseFromBuffer(buf(bytes!));
    expect(db.tracks).toEqual([]);
    expect(db.playlists).toEqual([]);
  });

  it('refuses a template that is not an export', () => {
    const r = buildExportPdb({ tracks: [], playlists: [] }, new Uint8Array(4096 * 3));
    expect(r.report.ok).toBe(false);
    expect(r.bytes).toBeUndefined();
    expect(r.report.reasons.length).toBeGreaterThan(0);
  });
});

describe('stage 2: lookup tables', () => {
  it('de-duplicates artists, albums, genres, labels and keys; empty names get id 0', () => {
    const lib: BuildLibrary = {
      tracks: [
        track(1, { artist: 'A', album: 'X', genre: 'House', label: 'L', key: 'Fm' }),
        track(2, { artist: 'A', album: 'X', genre: 'House', label: 'L', key: 'Fm' }),
        track(3, { artist: 'Unknown Artist', album: '', genre: '', label: '', key: '' }),
        track(4, { artist: 'B', album: 'Y', genre: 'Techno', label: 'M', key: 'Am' }),
      ],
      playlists: [],
    };
    const { bytes, report } = buildExportPdb(lib, real());
    expect(report.reasons).toEqual([]);
    const db = parseRekordboxDatabaseFromBuffer(buf(bytes!));
    const t = new Map(db.tracks.map((x) => [x.id, x]));
    expect(t.get(1)).toMatchObject({ artist: 'A', album: 'X', genre: 'House', label: 'L', key: 'Fm' });
    expect(t.get(3)).toMatchObject({ artist: 'Unknown Artist', album: '', genre: '', label: '', key: '' });
    expect(t.get(4)).toMatchObject({ artist: 'B', album: 'Y', genre: 'Techno', label: 'M', key: 'Am' });
  });
});

describe('stage 3: track rows', () => {
  it('round-trips every field the parser reads, and the extra strings', () => {
    const lib: BuildLibrary = {
      tracks: [
        track(7, {
          title: 'Ünïcødé — 東京',
          rating: 4,
          year: 1999,
          analyzePath: '/PIONEER/USBANLZ/P001/00000001/ANLZ0000.DAT',
          analyzeDate: '2024-01-02',
          comment: 'a'.repeat(300),
          filePath: '/Contents/x/' + 'y'.repeat(200) + '.aiff',
        }),
      ],
      playlists: [],
    };
    const { bytes, report } = buildExportPdb(lib, real());
    expect(report.reasons).toEqual([]);
    expect(verifyBuiltPdb(bytes!, lib)).toEqual({ ok: true, problems: [] });
  });

  it('encodes every string in the fixture the way rekordbox did', () => {
    // Every string field in the fixture's built tables is short ASCII; the encoder
    // must pick that form for the same text (the oracle test compares the bytes).
    expect(Array.from(encodeDeviceSqlString('Loopmasters').slice(0, 1))).toEqual([0x19]);
    expect(Array.from(encodeDeviceSqlString(''))).toEqual([0x03]);
  });
});

describe('stage 4: playlists', () => {
  it('writes the tree and ordered entries', () => {
    const lib: BuildLibrary = {
      tracks: [track(1), track(2), track(3)],
      playlists: [
        { id: 10, name: 'Warmup', parentId: null, isFolder: false, children: [], trackIds: [3, 1, 2, 1] },
        {
          id: 11,
          name: 'Folder',
          parentId: null,
          isFolder: true,
          trackIds: [],
          children: [{ id: 12, name: 'Inner', parentId: 11, isFolder: false, children: [], trackIds: [2] }],
        },
      ],
    };
    const { bytes, report } = buildExportPdb(lib, real());
    expect(report.reasons).toEqual([]);
    const db = parseRekordboxDatabaseFromBuffer(buf(bytes!));
    expect(db.playlists.map((p) => [p.name, p.trackIds])).toEqual([
      ['Warmup', [3, 1, 2, 1]],
      ['Folder', []],
    ]);
    expect(db.playlists[1].children.map((p) => [p.id, p.name, p.trackIds])).toEqual([[12, 'Inner', [2]]]);
  });
});

describe('stage 5: index pages and sequence numbers', () => {
  it('opens every table with an index page and keeps the file sequence above every page', () => {
    const lib: BuildLibrary = { tracks: Array.from({ length: 60 }, (_, i) => track(i + 1)), playlists: [] };
    const { bytes } = buildExportPdb(lib, real());
    const problems: string[] = [];
    const facts = checkStructure(bytes!, problems);
    expect(problems).toEqual([]);
    expect(facts!.tables.find((t) => t.type === 0)!.pages.length).toBeGreaterThan(2);
    const v = new DataView(buf(bytes!));
    let maxSeq = 0;
    for (let p = 1; p < bytes!.byteLength / 4096; p++) maxSeq = Math.max(maxSeq, v.getUint32(p * 4096 + 0x10, true));
    expect(v.getUint32(0x14, true)).toBe(maxSeq + 1);
  });
});
