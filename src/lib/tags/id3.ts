/**
 * ID3v2 (2.2, 2.3, 2.4) and ID3v1.
 *
 * The tag is walked frame by frame through a window, and only the frames we
 * want are fetched in full. A 5 MB APIC cover sits in the middle of the tag in
 * most DJ libraries; it is skipped by adding its size to the position, never
 * read. The one exception is a tag-wide unsynchronisation flag on 2.2/2.3,
 * where the frame sizes only make sense after the whole body is decoded.
 */
import { MAX_TAG_BYTES, Source } from './io';
import type { Fields } from './types';
import {
  cleanText,
  decode8,
  decodeId3Text,
  findTerminator,
  GENRES,
  parseBpm,
  parseTrackNumber,
  parseYear,
  resolveGenre,
} from './text';

/** Most frames walked per tag: a damaged tag must not loop. */
const MAX_FRAMES = 4000;
const HEADER_WINDOW = 4 * 1024;

/** ID3v2.2 three-letter ids, mapped to the 2.3 names the rest of the code uses. */
const V22_IDS: Record<string, string> = {
  TT2: 'TIT2', TP1: 'TPE1', TAL: 'TALB', TCO: 'TCON', TYE: 'TYER', TBP: 'TBPM',
  TKE: 'TKEY', TRK: 'TRCK', COM: 'COMM', TPB: 'TPUB', TXX: 'TXXX',
};
const WANTED = new Set(['TIT2', 'TPE1', 'TALB', 'TCON', 'TYER', 'TDRC', 'TBPM', 'TKEY', 'TRCK', 'COMM', 'TPUB', 'TXXX']);

export function syncsafe(b: Uint8Array, at: number): number {
  return ((b[at] & 0x7f) << 21) | ((b[at + 1] & 0x7f) << 14) | ((b[at + 2] & 0x7f) << 7) | (b[at + 3] & 0x7f);
}

function u32(b: Uint8Array, at: number): number {
  return ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;
}

/** Undo unsynchronisation: every FF 00 pair was an FF with a byte stuffed after it. */
export function deunsync(b: Uint8Array): Uint8Array {
  const out = new Uint8Array(b.length);
  let n = 0;
  for (let i = 0; i < b.length; i++) {
    out[n++] = b[i];
    if (b[i] === 0xff && b[i + 1] === 0x00) i++;
  }
  return out.subarray(0, n);
}

/**
 * Size of an ID3v2 tag including its header (and footer) when `head` starts
 * with one, else 0. Pure, so format sniffing can skip a prepended tag.
 */
export function id3v2TotalSize(head: Uint8Array): number {
  if (head.length < 10 || head[0] !== 0x49 || head[1] !== 0x44 || head[2] !== 0x33) return 0;
  if (head[3] === 0xff || head[4] === 0xff) return 0;
  if ((head[6] | head[7] | head[8] | head[9]) & 0x80) return 0;
  return 10 + syncsafe(head, 6) + (head[3] === 4 && head[5] & 0x10 ? 10 : 0);
}

type Get = (offset: number, length: number) => Promise<Uint8Array>;

/** Text-frame body to its list of values (v2.4 separates several with NUL). */
function textValues(data: Uint8Array): string[] {
  if (data.length < 1) return [];
  const text = decodeId3Text(data.subarray(1), data[0]);
  return text.split('\u0000').map((v) => cleanText(v) ?? '').filter(Boolean);
}

function applyFrame(id: string, data: Uint8Array, out: Fields): void {
  if (id === 'COMM') {
    if (data.length < 5) return;
    const enc = data[0];
    const body = data.subarray(4);
    const end = findTerminator(body, enc);
    const desc = end < 0 ? '' : (cleanText(decodeId3Text(body.subarray(0, end), enc)) ?? '');
    // iTunes stores its normalisation and gapless data as COMM frames with
    // names like "iTunNORM"; those are not the user's comment.
    if (desc.toLowerCase().startsWith('itun')) return;
    const termLen = enc === 1 || enc === 2 ? 2 : 1;
    const text = cleanText(decodeId3Text(end < 0 ? body : body.subarray(end + termLen), enc));
    if (text && out.comment === undefined) out.comment = text;
    return;
  }
  if (id === 'TXXX') {
    if (data.length < 2) return;
    const enc = data[0];
    const body = data.subarray(1);
    const end = findTerminator(body, enc);
    if (end < 0) return;
    const desc = (cleanText(decodeId3Text(body.subarray(0, end), enc)) ?? '').toUpperCase();
    const value = cleanText(decodeId3Text(body.subarray(end + (enc === 1 || enc === 2 ? 2 : 1)), enc));
    if (!value) return;
    if ((desc === 'INITIALKEY' || desc === 'KEY') && out.key === undefined) out.key = value;
    else if (desc === 'BPM' && out.bpm === undefined) out.bpm = parseBpm(value);
    else if ((desc === 'LABEL' || desc === 'ORGANIZATION') && out.label === undefined) out.label = value;
    return;
  }
  const values = textValues(data);
  if (values.length === 0) return;
  const first = values[0];
  switch (id) {
    case 'TIT2': out.title ??= values.join('; '); break;
    case 'TPE1': out.artist ??= values.join('; '); break;
    case 'TALB': out.album ??= first; break;
    case 'TCON': out.genre ??= values.map(resolveGenre).filter(Boolean).join('; ') || undefined; break;
    case 'TYER':
    case 'TDRC': out.year ??= parseYear(first); break;
    case 'TBPM': out.bpm ??= parseBpm(first); break;
    case 'TKEY': out.key ??= first; break;
    case 'TRCK': out.trackNumber ??= parseTrackNumber(first); break;
    case 'TPUB': out.label ??= first; break;
  }
}

export interface Id3v2Result {
  fields: Fields;
  /** Header + body (+ footer) as declared, clamped to what is present. */
  totalSize: number;
}

/**
 * Parse an ID3v2 tag that starts at `offset`. `limit` is the absolute end of
 * whatever contains it (an AIFF chunk, say); the declared size never extends
 * past it or past the file.
 */
export async function readId3v2(src: Source, offset: number, limit = src.size): Promise<Id3v2Result | null> {
  const h = await src.peek(offset, 10, HEADER_WINDOW);
  const declaredTotal = id3v2TotalSize(h);
  if (declaredTotal === 0) {
    if (h.length >= 10 && h[0] === 0x49 && h[1] === 0x44 && h[2] === 0x33) src.warn('An ID3v2 tag has a damaged size field and was ignored.');
    return null;
  }
  const version = h[3];
  const flags = h[5];
  const fields: Fields = {};
  const bodyStart = offset + 10;
  const hasFooter = version === 4 && (flags & 0x10) !== 0;
  const declaredBody = declaredTotal - 10 - (hasFooter ? 10 : 0);
  const room = Math.max(0, Math.min(limit, src.size) - bodyStart);
  const bodyLen = Math.min(declaredBody, room);
  const totalSize = Math.min(declaredTotal, Math.max(0, Math.min(limit, src.size) - offset));
  if (bodyLen < declaredBody) src.warn(`An ID3v2 tag declares ${declaredBody} bytes but only ${bodyLen} are present.`);
  if (version < 2 || version > 4) {
    src.warn(`ID3v2.${version} is not supported.`);
    return { fields, totalSize };
  }
  if (version === 2 && flags & 0x40) {
    src.warn('A compressed ID3v2.2 tag is not supported.');
    return { fields, totalSize };
  }

  let get: Get;
  let len = bodyLen;
  const wholeTagUnsync = (flags & 0x80) !== 0 && version < 4;
  if (wholeTagUnsync) {
    // Frame sizes in a whole-tag-unsynchronised 2.2/2.3 tag only line up after
    // decoding, so the body has to be in memory. Capped like everything else.
    if (bodyLen > MAX_TAG_BYTES) src.warn('A large unsynchronised ID3v2 tag was only read up to 1 MB.');
    const raw = deunsync(await src.read(bodyStart, bodyStart + Math.min(bodyLen, MAX_TAG_BYTES)));
    len = raw.length;
    get = async (o, l) => raw.subarray(Math.max(0, o), Math.max(0, Math.min(o + l, raw.length)));
  } else {
    get = (o, l) => src.peek(bodyStart + o, Math.min(l, Math.max(0, bodyLen - o)), HEADER_WINDOW);
  }

  let pos = 0;
  if (flags & 0x40 && version >= 3) {
    // Extended header: 2.3 stores its size excluding itself, plain; 2.4 syncsafe, inclusive.
    const eh = await get(0, 6);
    if (eh.length >= 4) pos = version === 4 ? syncsafe(eh, 0) : u32(eh, 0) + 4;
    if (!(pos >= 0 && pos < len)) pos = len;
  }

  const idLen = version === 2 ? 3 : 4;
  const hdrLen = version === 2 ? 6 : 10;
  let warnedCompressed = false;
  for (let n = 0; n < MAX_FRAMES && pos + hdrLen <= len; n++) {
    const fh = await get(pos, hdrLen);
    if (fh.length < hdrLen || fh[0] === 0) break; // zero byte: padding starts here
    let id = '';
    for (let i = 0; i < idLen; i++) id += String.fromCharCode(fh[i]);
    if (!/^[A-Z0-9]+$/.test(id)) {
      src.warn('An ID3v2 tag has garbage where a frame header should be; the rest was ignored.');
      break;
    }
    let size: number;
    let fl1 = 0;
    let fl2 = 0;
    if (version === 2) size = (fh[3] << 16) | (fh[4] << 8) | fh[5];
    else {
      size = version === 4 ? syncsafe(fh, 4) : u32(fh, 4);
      fl1 = fh[8];
      fl2 = fh[9];
    }
    const start = pos + hdrLen;
    if (version === 4 && (fh[4] | fh[5] | fh[6] | fh[7]) & 0x80) {
      src.warn('An ID3v2.4 frame has a damaged size field; the rest of the tag was ignored.');
      break;
    }
    const canonical = version === 2 ? (V22_IDS[id] ?? id) : id;
    pos = start + size;
    if (!WANTED.has(canonical)) continue; // APIC, PRIV, GEOB...: skipped by size, never read
    if (start + size > len) {
      src.warn(`ID3 frame ${id} runs past the end of the tag and was ignored.`);
      break;
    }
    if (size > MAX_TAG_BYTES) {
      src.warn(`ID3 frame ${id} is larger than 1 MB and was skipped.`);
      continue;
    }
    let skipBytes = 0;
    let unsync = false;
    if (version === 3) {
      if (fl2 & 0xc0) {
        if (!warnedCompressed) src.warn('A compressed or encrypted ID3 frame was skipped.');
        warnedCompressed = true;
        continue;
      }
      if (fl2 & 0x20) skipBytes += 1; // grouping identity byte
    } else if (version === 4) {
      if (fl2 & 0x0c) {
        if (!warnedCompressed) src.warn('A compressed or encrypted ID3 frame was skipped.');
        warnedCompressed = true;
        continue;
      }
      if (fl2 & 0x40) skipBytes += 1;
      if (fl2 & 0x01) skipBytes += 4; // data length indicator
      unsync = (fl2 & 0x02) !== 0 || (flags & 0x80) !== 0;
    }
    let data = await get(start, size);
    if (data.length < size) break;
    if (skipBytes) data = data.subarray(Math.min(skipBytes, data.length));
    if (unsync) data = deunsync(data);
    applyFrame(canonical, data, fields);
  }
  return { fields, totalSize };
}

/** ID3v1 / v1.1 in the last 128 bytes. A fallback, so the caller fills only gaps. */
export function parseId3v1(tail: Uint8Array): Fields | null {
  if (tail.length < 128) return null;
  const b = tail.subarray(tail.length - 128);
  if (b[0] !== 0x54 || b[1] !== 0x41 || b[2] !== 0x47) return null;
  const field = (from: number, to: number) => {
    let end = to;
    while (end > from && (b[end - 1] === 0 || b[end - 1] === 0x20)) end--;
    return cleanText(decode8(b.subarray(from, end)));
  };
  const f: Fields = {};
  f.title = field(3, 33);
  f.artist = field(33, 63);
  f.album = field(63, 93);
  f.year = parseYear(field(93, 97));
  // v1.1: a NUL before the last byte means the comment is 28 chars plus a track number.
  const v11 = b[125] === 0 && b[126] !== 0;
  f.comment = field(97, v11 ? 125 : 127);
  if (v11) f.trackNumber = b[126];
  f.genre = b[127] < GENRES.length ? GENRES[b[127]] : undefined;
  return f;
}

/** Fill only the fields `into` does not have yet. */
export function mergeMissing(into: Fields, from: Fields | null | undefined): void {
  if (!from) return;
  for (const k of Object.keys(from) as (keyof Fields)[]) {
    if (into[k] === undefined && from[k] !== undefined) (into as Record<string, unknown>)[k] = from[k];
  }
}
