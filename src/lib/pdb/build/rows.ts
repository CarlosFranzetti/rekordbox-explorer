/**
 * Row encoders for the tables the builder writes fresh.
 *
 * Layouts: Deep Symmetry's export analysis and rekordcrate, checked field by
 * field against `src/test/fixtures/real/export.pdb`. Each row is returned padded
 * to the length it occupies in the page heap. Padding rules come from the
 * fixture, not the references (which do not give one).
 */

import { encodeDeviceSqlString } from '../devicesql';
import { align4 } from './pages';

/** `index_shift`: 0x20 times the row's position on its page (fixture tracks, artists, history). */
export function indexShift(positionOnPage: number): number {
  return (positionOnPage * 0x20) & 0xffff;
}

function concat(head: Uint8Array, tail: Uint8Array, padTo: number): Uint8Array {
  const out = new Uint8Array(padTo);
  out.set(head, 0);
  out.set(tail, head.length);
  return out;
}

/** Genre and label rows: u32 id, name at 0x04 (fixture labels page 10: 16 bytes for "Loopmasters"). */
export function encodeIdNameRow(id: number, name: string): Uint8Array {
  const head = new Uint8Array(4);
  new DataView(head.buffer).setUint32(0, id >>> 0, true);
  const text = encodeDeviceSqlString(name);
  return concat(head, text, align4(4 + text.length));
}

/** Key rows: u32 id, u32 id again, name at 0x08 (fixture page 12: 01 00 00 00 01 00 00 00 "Fm"). */
export function encodeKeyRow(id: number, name: string): Uint8Array {
  const head = new Uint8Array(8);
  const view = new DataView(head.buffer);
  view.setUint32(0, id >>> 0, true);
  view.setUint32(4, id >>> 0, true);
  const text = encodeDeviceSqlString(name);
  return concat(head, text, align4(8 + text.length));
}

/** Colour rows (fixture page 14): u32 0, u8 0, u16 id at 0x05, u8 0, name at 0x08. */
export function encodeColorRow(id: number, name: string): Uint8Array {
  const head = new Uint8Array(8);
  new DataView(head.buffer).setUint16(5, id, true);
  const text = encodeDeviceSqlString(name);
  return concat(head, text, align4(8 + text.length));
}

/** The eight colour rows, in the fixture's order and spelling. */
export const COLOR_NAMES = ['Pink', 'Red', 'Orange', 'Yellow', 'Green', 'Aqua', 'Blue', 'Purple'] as const;

/**
 * Artist rows: u16 subtype 0x60, u16 index_shift, u32 id, u8 0x03, u8 name
 * offset (0x0a), name at 0x0a. The fixture's one artist row ("Loopmasters",
 * 22 bytes) occupies 0x1c — four bytes beyond `align4(22)`. With one sample the
 * rule `align4(len + 4)` is a fit, not a fact; it is used so a rebuilt row takes
 * the room rekordbox gave it. The 16-bit `0x64` form is never needed: the name
 * always follows the 10-byte head.
 */
export function encodeArtistRow(id: number, name: string, positionOnPage: number): Uint8Array {
  const head = new Uint8Array(0x0a);
  const view = new DataView(head.buffer);
  view.setUint16(0, 0x60, true);
  view.setUint16(2, indexShift(positionOnPage), true);
  view.setUint32(4, id >>> 0, true);
  head[8] = 0x03;
  head[9] = 0x0a;
  const text = encodeDeviceSqlString(name);
  return concat(head, text, align4(0x0a + text.length + 4));
}

/**
 * Album rows (no sample in the fixture; Deep Symmetry / rekordcrate): u16 subtype
 * 0x80, u16 index_shift, u32 unknown 0, u32 artist id, u32 id, u32 unknown 0,
 * u8 0x03, u8 name offset 0x16, name at 0x16.
 */
export function encodeAlbumRow(id: number, artistId: number, name: string, positionOnPage: number): Uint8Array {
  const head = new Uint8Array(0x16);
  const view = new DataView(head.buffer);
  view.setUint16(0, 0x80, true);
  view.setUint16(2, indexShift(positionOnPage), true);
  view.setUint32(8, artistId >>> 0, true);
  view.setUint32(0x0c, id >>> 0, true);
  head[0x14] = 0x03;
  head[0x15] = 0x16;
  const text = encodeDeviceSqlString(name);
  return concat(head, text, align4(0x16 + text.length));
}

/** Artwork rows (Deep Symmetry; no sample in the fixture): u32 id, path at 0x04. */
export function encodeArtworkRow(id: number, path: string): Uint8Array {
  return encodeIdNameRow(id, path);
}

/** Playlist tree rows (fixture page 16): parent, 0, sort_order, id, is_folder, name. */
export function encodeTreeRow(
  id: number,
  parentId: number,
  sortOrder: number,
  isFolder: boolean,
  name: string
): Uint8Array {
  const head = new Uint8Array(0x14);
  const view = new DataView(head.buffer);
  view.setUint32(0x00, parentId >>> 0, true);
  view.setUint32(0x08, sortOrder >>> 0, true);
  view.setUint32(0x0c, id >>> 0, true);
  view.setUint32(0x10, isFolder ? 1 : 0, true);
  const text = encodeDeviceSqlString(name);
  return concat(head, text, align4(0x14 + text.length));
}

/** Playlist entry rows (fixture page 18): entry_index (1-based), track id, playlist id. */
export function encodeEntryRow(entryIndex: number, trackId: number, playlistId: number): Uint8Array {
  const row = new Uint8Array(12);
  const view = new DataView(row.buffer);
  view.setUint32(0, entryIndex >>> 0, true);
  view.setUint32(4, trackId >>> 0, true);
  view.setUint32(8, playlistId >>> 0, true);
  return row;
}

/* ------------------------------------------------------------------ tracks */

export const TRACK_FIXED_SIZE = 0x88;
export const TRACK_STRING_COUNT = 21;

/** String slots (Deep Symmetry numbering). */
export const TRACK_STRING = {
  isrc: 0,
  lyricist: 1,
  unknown2: 2,
  unknown3: 3,
  unknown4: 4,
  message: 5,
  kuvoPublic: 6,
  autoloadHotcues: 7,
  unknown5: 8,
  unknown6: 9,
  dateAdded: 10,
  releaseDate: 11,
  mixName: 12,
  unknown7: 13,
  analyzePath: 14,
  analyzeDate: 15,
  comment: 16,
  title: 17,
  unknown8: 18,
  filename: 19,
  filePath: 20,
} as const;

/**
 * Every present track row in the fixture ends 0x34 bytes past its last string,
 * rounded up to 4 (five rows, all agree). Nothing documents why; the rebuilt row
 * takes the same room.
 */
export const TRACK_TAIL_PADDING = 0x34;

export interface TrackRowFields {
  id: number;
  sampleRate: number;
  composerId: number;
  fileSize: number;
  /** 0x14: Deep Symmetry "may be another ID". Unique-looking in the fixture; written 0. */
  u2: number;
  /** 0x18..0x1b, copied from the template's tracks. */
  u3u4: number;
  artworkId: number;
  keyId: number;
  originalArtistId: number;
  labelId: number;
  remixerId: number;
  bitrate: number;
  trackNumber: number;
  tempo: number;
  genreId: number;
  albumId: number;
  artistId: number;
  discNumber: number;
  playCount: number;
  year: number;
  sampleDepth: number;
  duration: number;
  colorId: number;
  rating: number;
  fileType: number;
  strings: string[];
}

export function encodeTrackRow(f: TrackRowFields, positionOnPage: number): Uint8Array {
  const texts = f.strings.map((s) => encodeDeviceSqlString(s));
  let content = TRACK_FIXED_SIZE;
  for (const t of texts) content += t.length;
  const row = new Uint8Array(align4(content + TRACK_TAIL_PADDING));
  const view = new DataView(row.buffer);
  view.setUint16(0x00, 0x24, true); // subtype (fixture, every row)
  view.setUint16(0x02, indexShift(positionOnPage), true);
  view.setUint32(0x04, 0x000c0700, true); // bitmask (fixture, every row)
  view.setUint32(0x08, f.sampleRate >>> 0, true);
  view.setUint32(0x0c, f.composerId >>> 0, true);
  view.setUint32(0x10, f.fileSize >>> 0, true);
  view.setUint32(0x14, f.u2 >>> 0, true);
  view.setUint32(0x18, f.u3u4 >>> 0, true);
  view.setUint32(0x1c, f.artworkId >>> 0, true);
  view.setUint32(0x20, f.keyId >>> 0, true);
  view.setUint32(0x24, f.originalArtistId >>> 0, true);
  view.setUint32(0x28, f.labelId >>> 0, true);
  view.setUint32(0x2c, f.remixerId >>> 0, true);
  view.setUint32(0x30, f.bitrate >>> 0, true);
  view.setUint32(0x34, f.trackNumber >>> 0, true);
  view.setUint32(0x38, f.tempo >>> 0, true);
  view.setUint32(0x3c, f.genreId >>> 0, true);
  view.setUint32(0x40, f.albumId >>> 0, true);
  view.setUint32(0x44, f.artistId >>> 0, true);
  view.setUint32(0x48, f.id >>> 0, true);
  view.setUint16(0x4c, f.discNumber & 0xffff, true);
  view.setUint16(0x4e, f.playCount & 0xffff, true);
  view.setUint16(0x50, f.year & 0xffff, true);
  view.setUint16(0x52, f.sampleDepth & 0xffff, true);
  view.setUint16(0x54, f.duration & 0xffff, true);
  view.setUint16(0x56, 0x29, true); // u5 (fixture and Deep Symmetry: always 0x29)
  row[0x58] = f.colorId & 0xff;
  row[0x59] = f.rating & 0xff;
  view.setUint16(0x5a, f.fileType & 0xffff, true);
  view.setUint16(0x5c, 3, true); // u7 (fixture, every row)
  let at = TRACK_FIXED_SIZE;
  texts.forEach((t, i) => {
    view.setUint16(0x5e + i * 2, at, true);
    row.set(t, at);
    at += t.length;
  });
  return row;
}

/** File type codes (fixture: mp3 = 1, wav = 0x0b; the rest as baken's field notes give them). */
export function fileTypeFor(path: string): number {
  const ext = path.toLowerCase().split('.').pop() ?? '';
  switch (ext) {
    case 'mp3':
      return 1;
    case 'm4a':
    case 'aac':
    case 'mp4':
      return 4;
    case 'flac':
      return 5;
    case 'wav':
      return 0x0b;
    case 'aif':
    case 'aiff':
      return 0x0c;
    default:
      return 0;
  }
}
