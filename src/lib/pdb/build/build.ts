/**
 * Builds a complete `export.pdb` in memory from a recovered library.
 *
 * Pure: no drive, no UI. The result is refused (`ok: false`, no bytes) unless it
 * passes `verifyBuiltPdb`. Nothing this produces has been tried on a CDJ or in
 * rekordbox — see README.md beside this file.
 */

import { FILE_HEADER_SIZE, PAGE_TYPE, TABLE_POINTER_SIZE } from '../structure';
import { encodeIndexPage, encodeDataPage, INDEX_NO_PAGE, LEN_PAGE, packRows } from './pages';
import {
  COLOR_NAMES,
  TRACK_STRING,
  TRACK_STRING_COUNT,
  encodeAlbumRow,
  encodeArtistRow,
  encodeArtworkRow,
  encodeColorRow,
  encodeEntryRow,
  encodeIdNameRow,
  encodeKeyRow,
  encodeTrackRow,
  encodeTreeRow,
  fileTypeFor,
  indexShift,
} from './rows';
import { normalizeLibrary, type NormLibrary } from './normalize';
import { readTemplate, type Template } from './template';
import type { BuildLibrary, BuildReport, BuildResult } from './types';
import { verifyBuiltPdb } from './verify';

/** Tables written from the library. Every other table is copied from the template. */
export const BUILT_TYPES: readonly number[] = [
  PAGE_TYPE.TRACKS,
  PAGE_TYPE.GENRES,
  PAGE_TYPE.ARTISTS,
  PAGE_TYPE.ALBUMS,
  PAGE_TYPE.LABELS,
  PAGE_TYPE.KEYS,
  PAGE_TYPE.COLORS,
  PAGE_TYPE.PLAYLIST_TREE,
  PAGE_TYPE.PLAYLIST_ENTRIES,
  PAGE_TYPE.ARTWORK,
];

/**
 * Types 11 and 12 hold history playlists and their entries, which name track
 * ids. A rebuilt library renumbers or loses tracks, so those rows could point at
 * nothing; they are written in the empty shape the fixture itself has for both.
 */
export const EMPTIED_HISTORY_TYPES: readonly number[] = [PAGE_TYPE.HISTORY_PLAYLISTS, PAGE_TYPE.HISTORY_ENTRIES];

/** Row types whose bytes 2..3 carry `index_shift`, set once the page position is known. */
const SHIFTED_TYPES = new Set<number>([PAGE_TYPE.TRACKS, PAGE_TYPE.ARTISTS, PAGE_TYPE.ALBUMS]);

interface TableRows {
  type: number;
  rows: Uint8Array[];
}

class Ids {
  private readonly map = new Map<string, number>();
  readonly order: { id: number; key: string; name: string; extra: number }[] = [];
  idFor(name: string, extra = 0): number {
    if (name === '') return 0;
    const key = `${name}\u0000${extra}`;
    let id = this.map.get(key);
    if (id === undefined) {
      id = this.order.length + 1;
      this.map.set(key, id);
      this.order.push({ id, key, name, extra });
    }
    return id;
  }
}

function basename(path: string): string {
  const i = path.lastIndexOf('/');
  return i >= 0 ? path.slice(i + 1) : path;
}

/** Encode every built table's rows from the normalised library. */
export function buildRows(norm: NormLibrary, template: Template): TableRows[] {
  const artists = new Ids();
  const albums = new Ids();
  const genres = new Ids();
  const labels = new Ids();
  const keys = new Ids();
  const artIds = new Set(norm.artwork.map((a) => a.id));

  const trackRows = norm.tracks.map((t) => {
    const s = t.source;
    const strings = new Array<string>(TRACK_STRING_COUNT).fill('');
    // Slots 2 and 3 hold an ASCII number ("may be a version, increments on
    // re-export" — Deep Symmetry). The fixture has "1" or "2"; "1" is written.
    strings[TRACK_STRING.unknown2] = '1';
    strings[TRACK_STRING.unknown3] = '1';
    strings[TRACK_STRING.autoloadHotcues] = 'ON'; // every fixture track
    strings[TRACK_STRING.dateAdded] = t.dateAdded;
    strings[TRACK_STRING.releaseDate] = t.strings.releaseDate;
    strings[TRACK_STRING.mixName] = t.strings.mixName;
    strings[TRACK_STRING.analyzePath] = t.strings.analyzePath;
    strings[TRACK_STRING.analyzeDate] = t.strings.analyzeDate;
    strings[TRACK_STRING.comment] = t.strings.comment;
    strings[TRACK_STRING.title] = t.title;
    strings[TRACK_STRING.filename] = basename(t.filePath);
    strings[TRACK_STRING.filePath] = t.filePath;
    const artistId = artists.idFor(t.artist);
    const n = (v: unknown, max: number) =>
      typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= max ? v : 0;
    return encodeTrackRow(
      {
        id: t.id,
        sampleRate: n(s.sampleRate, 0xffffffff),
        composerId: artists.idFor(t.composer),
        fileSize: n(s.fileSize, 0xffffffff),
        u2: 0,
        u3u4: template.trackU3U4,
        artworkId: artIds.has(n(s.artworkId, 0xffffffff)) ? n(s.artworkId, 0xffffffff) : 0,
        keyId: keys.idFor(t.key),
        originalArtistId: artists.idFor(t.originalArtist),
        labelId: labels.idFor(t.label),
        remixerId: artists.idFor(t.remixer),
        bitrate: t.bitrate,
        trackNumber: n(s.trackNumber, 0xffffffff),
        tempo: t.tempo,
        genreId: genres.idFor(t.genre),
        albumId: albums.idFor(t.album, artists.idFor(t.albumArtist)),
        artistId,
        discNumber: n(s.discNumber, 0xffff),
        playCount: n(s.playCount, 0xffff),
        year: t.year,
        sampleDepth: n(s.sampleDepth, 0xffff),
        duration: t.duration,
        colorId: n(s.colorId, 8),
        rating: t.rating,
        fileType: fileTypeFor(t.filePath),
        strings,
      },
      0
    );
  });

  const treeRows = norm.playlists.map((p) => encodeTreeRow(p.id, p.parentId, p.sortOrder, p.isFolder, p.name));
  const entryRows: Uint8Array[] = [];
  for (const p of norm.playlists) {
    p.trackIds.forEach((trackId, i) => entryRows.push(encodeEntryRow(i + 1, trackId, p.id)));
  }

  return [
    { type: PAGE_TYPE.TRACKS, rows: trackRows },
    { type: PAGE_TYPE.GENRES, rows: genres.order.map((g) => encodeIdNameRow(g.id, g.name)) },
    { type: PAGE_TYPE.ARTISTS, rows: artists.order.map((a) => encodeArtistRow(a.id, a.name, 0)) },
    { type: PAGE_TYPE.ALBUMS, rows: albums.order.map((a) => encodeAlbumRow(a.id, a.extra, a.name, 0)) },
    { type: PAGE_TYPE.LABELS, rows: labels.order.map((l) => encodeIdNameRow(l.id, l.name)) },
    { type: PAGE_TYPE.KEYS, rows: keys.order.map((k) => encodeKeyRow(k.id, k.name)) },
    { type: PAGE_TYPE.COLORS, rows: COLOR_NAMES.map((name, i) => encodeColorRow(i + 1, name)) },
    { type: PAGE_TYPE.PLAYLIST_TREE, rows: treeRows },
    { type: PAGE_TYPE.PLAYLIST_ENTRIES, rows: entryRows },
    { type: PAGE_TYPE.ARTWORK, rows: norm.artwork.map((a) => encodeArtworkRow(a.id, a.path)) },
  ];
}

interface PlannedTable {
  type: number;
  /** Fresh pages (index first) or copied template pages (index first). */
  kind: 'built' | 'copied';
  dataPages: Uint8Array[][] | Uint8Array[]; // built: rows per page; copied: page bytes
  copiedIndex?: Uint8Array;
  first: number;
  last: number;
  emptyCandidate: number;
  dataIndices: number[];
}

function emptyReport(): BuildReport {
  return { ok: false, reasons: [], repairs: [], notes: [], stats: { tracks: 0, playlists: 0, entries: 0, pages: 0, bytes: 0 } };
}

/**
 * Lay the tables out and write the file. Exposed for tests; callers use
 * `buildExportPdb`, which also verifies.
 */
export function assemble(
  tableRows: TableRows[],
  template: Template,
  report: BuildReport
): Uint8Array | null {
  const rowsByType = new Map(tableRows.map((t) => [t.type, t.rows]));
  const planned: PlannedTable[] = [];

  for (const t of template.tables) {
    const rows = rowsByType.get(t.type);
    if (rows !== undefined) {
      const packed = packRows(rows);
      if (packed === null) {
        report.reasons.push(`A row of table ${t.type} is larger than a page can hold (a name or path far too long).`);
        return null;
      }
      planned.push({ type: t.type, kind: 'built', dataPages: packed, first: 0, last: 0, emptyCandidate: 0, dataIndices: [] });
    } else if (EMPTIED_HISTORY_TYPES.includes(t.type) || !t.hasRows) {
      if (t.hasRows) {
        report.notes.push(
          `History table ${t.type} of the template held rows naming track ids; it was written empty, as the template's own empty tables are.`
        );
      }
      planned.push({ type: t.type, kind: 'built', dataPages: [], first: 0, last: 0, emptyCandidate: 0, dataIndices: [] });
    } else {
      planned.push({
        type: t.type,
        kind: 'copied',
        copiedIndex: t.pages[0],
        dataPages: t.pages.slice(1),
        first: 0,
        last: 0,
        emptyCandidate: 0,
        dataIndices: [],
      });
    }
  }
  for (const type of rowsByType.keys()) {
    if (!template.tables.some((t) => t.type === type)) {
      const rows = rowsByType.get(type)!;
      if (rows.length > 0) {
        report.reasons.push(`The template has no table ${type}, so its rows cannot be written.`);
        return null;
      }
    }
  }

  // Page numbers. Pass 1, in the template's table order: the index page, then
  // the data pages, and for a table with no data its empty candidate right
  // after (fixture: genres 3 → 4). Pass 2: the empty candidates of tables with
  // data, past the end of the file (fixture: tracks 49, artists 47 in a
  // 45-page file). `next_unused_page` is one past everything allocated.
  let next = 1;
  for (const p of planned) {
    p.first = next++;
    p.dataIndices = p.dataPages.map(() => next++);
    p.last = p.dataIndices.length > 0 ? p.dataIndices[p.dataIndices.length - 1] : p.first;
    if (p.dataIndices.length === 0) p.emptyCandidate = next++;
  }
  for (const p of planned) if (p.dataIndices.length > 0) p.emptyCandidate = next++;
  const nextUnused = next;
  const pageCount = Math.max(...planned.map((p) => p.last)) + 1;

  const out = new Uint8Array(pageCount * LEN_PAGE);
  const view = new DataView(out.buffer);
  // Built data pages: sequence 2, 3, … in file order, as the fixture's tables
  // written once at creation have (colours 2, columns 3, 17 → 4, 18 → 5). Built
  // index pages: 1, like every fixture index page of a table never edited.
  let sequence = 2;
  let maxSequence = 1;

  for (const p of planned) {
    const firstData = p.dataIndices.length > 0 ? p.dataIndices[0] : null;
    const headerNext = firstData ?? p.emptyCandidate;
    if (p.kind === 'built') {
      out.set(encodeIndexPage(p.type, p.first, headerNext, firstData, 1), p.first * LEN_PAGE);
      (p.dataPages as Uint8Array[][]).forEach((rows, i) => {
        if (SHIFTED_TYPES.has(p.type)) {
          rows.forEach((row, pos) => new DataView(row.buffer, row.byteOffset).setUint16(2, indexShift(pos), true));
        }
        const index = p.dataIndices[i];
        const nextPage = i + 1 < p.dataIndices.length ? p.dataIndices[i + 1] : p.emptyCandidate;
        maxSequence = Math.max(maxSequence, sequence);
        out.set(encodeDataPage(rows, p.type, index, nextPage, sequence++), index * LEN_PAGE);
      });
    } else {
      // Copied byte for byte, except the four fields that name page numbers:
      // header page_index / next_page, and the index body's page_index / next_page.
      const index = p.copiedIndex!.slice();
      const iv = new DataView(index.buffer);
      iv.setUint32(0x04, p.first, true);
      iv.setUint32(0x0c, headerNext, true);
      iv.setUint32(0x28, p.first, true);
      if (iv.getUint32(0x2c, true) !== INDEX_NO_PAGE) iv.setUint32(0x2c, firstData ?? INDEX_NO_PAGE, true);
      maxSequence = Math.max(maxSequence, iv.getUint32(0x10, true));
      out.set(index, p.first * LEN_PAGE);
      (p.dataPages as Uint8Array[]).forEach((bytes, i) => {
        const page = bytes.slice();
        const pv = new DataView(page.buffer);
        pv.setUint32(0x04, p.dataIndices[i], true);
        pv.setUint32(0x0c, i + 1 < p.dataIndices.length ? p.dataIndices[i + 1] : p.emptyCandidate, true);
        maxSequence = Math.max(maxSequence, pv.getUint32(0x10, true));
        out.set(page, p.dataIndices[i] * LEN_PAGE);
      });
    }
  }

  // File header. Sequence: one past every page's (baken's field notes: a lower
  // one is refused by players; fixture: 60 over a highest page of 59).
  view.setUint32(0x00, 0, true);
  view.setUint32(0x04, LEN_PAGE, true);
  view.setUint32(0x08, planned.length, true);
  view.setUint32(0x0c, nextUnused, true);
  view.setUint32(0x10, template.headerUnknown10, true);
  view.setUint32(0x14, maxSequence + 1, true);
  view.setUint32(0x18, 0, true);
  planned.forEach((p, i) => {
    const at = FILE_HEADER_SIZE + i * TABLE_POINTER_SIZE;
    view.setUint32(at, p.type, true);
    view.setUint32(at + 4, p.emptyCandidate, true);
    view.setUint32(at + 8, p.first, true);
    view.setUint32(at + 12, p.last, true);
  });

  report.notes.push(`${pageCount} pages; tables copied from the template: ${planned.filter((p) => p.kind === 'copied').map((p) => p.type).join(', ') || 'none'}.`);
  return out;
}

/**
 * Build a whole `export.pdb` for `library`, copying what is not built from
 * `template` (the bytes of a known-good export). Never throws.
 */
export function buildExportPdb(library: BuildLibrary, template: Uint8Array): BuildResult {
  const report = emptyReport();
  try {
    const parsed = readTemplate(template);
    if (!parsed.template) {
      report.reasons.push(parsed.reason ?? 'The template could not be read.');
      return { report };
    }
    const norm = normalizeLibrary(library);
    report.repairs.push(...norm.repairs);
    if (norm.reasons.length > 0) {
      report.reasons.push(...norm.reasons);
      return { report };
    }
    const bytes = assemble(buildRows(norm, parsed.template), parsed.template, report);
    if (!bytes) return { report };

    const verdict = verifyBuiltPdb(bytes, library);
    if (!verdict.ok) {
      report.reasons.push('The built file did not pass its own checks, so it was not kept.', ...verdict.problems.slice(0, 20));
      return { report };
    }
    report.ok = true;
    report.stats = {
      tracks: norm.tracks.length,
      playlists: norm.playlists.length,
      entries: norm.playlists.reduce((n, p) => n + p.trackIds.length, 0),
      pages: bytes.byteLength / LEN_PAGE,
      bytes: bytes.byteLength,
    };
    return { bytes, report };
  } catch (error) {
    report.ok = false;
    report.reasons.push(`The builder stopped unexpectedly: ${(error as Error)?.message ?? String(error)}`);
    return { report };
  }
}
