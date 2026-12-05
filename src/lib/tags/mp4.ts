/**
 * M4A / MP4: a tree of atoms (size, type). Walked by headers only, so `mdat`
 * (the audio, most of the file) is skipped by its size, and `moov` is found
 * whether it comes first or after a 100 MB `mdat`. Inside `moov` only `mvhd`,
 * the first audio `stsd` and the `ilst` items we want are read; `covr` and the
 * sample tables (hundreds of KB) are stepped over.
 */
import { be16, be32, be64, fourcc } from './bin';
import { MAX_TAG_BYTES, Source } from './io';
import { GENRES, cleanText, parseBpm, parseTrackNumber, parseYear } from './text';
import type { Fields } from './types';

const MAX_ATOMS = 2000;

interface Atom {
  type: string;
  /** Offset of the atom header. */
  pos: number;
  /** Offset of the body. */
  body: number;
  /** End of the atom, clamped to its parent and the file. */
  end: number;
}

/** Walk the children in [start, end). `visit` returns true to stop. */
async function children(src: Source, start: number, end: number, visit: (a: Atom) => Promise<boolean | void>): Promise<void> {
  let pos = start;
  for (let n = 0; n < MAX_ATOMS && pos + 8 <= end; n++) {
    const h = await src.peek(pos, 16, 4096);
    if (h.length < 8) return;
    let size = be32(h, 0);
    let headerLen = 8;
    if (size === 1) {
      if (h.length < 16) return;
      size = be64(h, 8);
      headerLen = 16;
    } else if (size === 0) {
      size = end - pos; // "to the end of the enclosing atom"
    }
    if (size < headerLen) {
      src.warn('An MP4 atom has an impossible size; the rest of the file was ignored.');
      return;
    }
    const atomEnd = Math.min(pos + size, end);
    if ((await visit({ type: fourcc(h, 4), pos, body: pos + headerLen, end: atomEnd })) === true) return;
    pos = pos + size; // unclamped: a lying size must end the walk, not wrap it
  }
}

function utf8(b: Uint8Array): string | undefined {
  return cleanText(new TextDecoder('utf-8').decode(b));
}

/** The first `data` atom inside an ilst item, as {flags, bytes}. */
function dataAtom(b: Uint8Array): { type: number; bytes: Uint8Array } | null {
  let pos = 0;
  for (let n = 0; n < 16 && pos + 16 <= b.length; n++) {
    const size = be32(b, pos);
    if (size < 16) return null;
    if (fourcc(b, pos + 4) === 'data') {
      return { type: be32(b, pos + 8) & 0xffffff, bytes: b.subarray(pos + 16, Math.min(pos + size, b.length)) };
    }
    pos += size;
  }
  return null;
}

function intValue(bytes: Uint8Array): number | undefined {
  if (bytes.length === 1) return bytes[0];
  if (bytes.length === 2) return be16(bytes, 0);
  if (bytes.length === 4) return be32(bytes, 0);
  return undefined;
}

function applyItem(type: string, item: Uint8Array, out: Fields): void {
  if (type === '----') {
    // Freeform: mean (namespace), name, data. Seen for Mixed In Key and Traktor.
    let name = '';
    let pos = 0;
    for (let n = 0; n < 16 && pos + 8 <= item.length; n++) {
      const size = be32(item, pos);
      if (size < 8) return;
      if (fourcc(item, pos + 4) === 'name') name = (utf8(item.subarray(pos + 12, Math.min(pos + size, item.length))) ?? '').toLowerCase();
      pos += size;
    }
    const d = dataAtom(item);
    const value = d ? utf8(d.bytes) : undefined;
    if (!value) return;
    if (name === 'initialkey' || name === 'key') out.key ??= value;
    else if (name === 'bpm') out.bpm ??= parseBpm(value);
    else if (name === 'label' || name === 'organization' || name === 'publisher') out.label ??= value;
    return;
  }
  const d = dataAtom(item);
  if (!d) return;
  switch (type) {
    case '©nam': out.title ??= utf8(d.bytes); break;
    case '©ART': out.artist ??= utf8(d.bytes); break;
    case '©alb': out.album ??= utf8(d.bytes); break;
    case '©gen': out.genre ??= utf8(d.bytes); break;
    case 'gnre': {
      const n = intValue(d.bytes);
      if (n !== undefined && n >= 1) out.genre ??= GENRES[n - 1];
      break;
    }
    case '©day': out.year ??= parseYear(utf8(d.bytes)); break;
    case 'tmpo': {
      const n = intValue(d.bytes);
      if (n) out.bpm ??= parseBpm(String(n));
      break;
    }
    case 'trkn':
      // 2 bytes padding, track, total, 2 bytes padding
      if (d.bytes.length >= 4) out.trackNumber ??= parseTrackNumber(String(be16(d.bytes, 2)));
      break;
    case '©cmt': out.comment ??= utf8(d.bytes); break;
  }
}

const WANTED_ITEMS = new Set(['©nam', '©ART', '©alb', '©gen', 'gnre', '©day', 'tmpo', 'trkn', '©cmt', '----']);

async function readIlst(src: Source, a: Atom, out: Fields): Promise<void> {
  await children(src, a.body, a.end, async (item) => {
    if (!WANTED_ITEMS.has(item.type)) return; // covr and friends: stepped over
    if (item.end - item.body > MAX_TAG_BYTES) {
      src.warn(`The MP4 item ${item.type} is larger than 1 MB and was skipped.`);
      return;
    }
    applyItem(item.type, await src.read(item.body, item.end), out);
  });
}

async function readMeta(src: Source, a: Atom, out: Fields): Promise<void> {
  // ISO "meta" is a full box (4 bytes of version/flags before its children);
  // the older QuickTime one is not. An `hdlr` child tells them apart.
  const probe = await src.peek(a.body, 8, 4096);
  const start = fourcc(probe, 4) === 'hdlr' ? a.body : a.body + 4;
  await children(src, start, a.end, async (c) => {
    if (c.type === 'ilst') await readIlst(src, c, out);
  });
}

const AUDIO_ENTRIES: Record<string, string> = { mp4a: 'aac', alac: 'alac', 'ac-3': 'ac-3', 'ec-3': 'ec-3', fLaC: 'flac', Opus: 'opus' };

async function readStsd(src: Source, a: Atom, out: Fields): Promise<void> {
  // full box header (4) + entry count (4), then the first sample entry.
  const b = await src.peek(a.body, 8 + 36, 4096);
  const codec = AUDIO_ENTRIES[fourcc(b, 12)];
  if (!codec || b.length < 8 + 36) return;
  out.codec ??= codec;
  // Sample entry: 8-byte box header, 6 reserved, 2 data-ref, then the audio
  // fields: version, revision, vendor (8), channels, bits, 4, rate (16.16).
  out.channels ??= be16(b, 8 + 24);
  // The sample size field of an AAC entry is a formality (always 16), not a depth.
  if (codec === 'alac') out.bitsPerSample ??= be16(b, 8 + 26);
  const rate = be16(b, 8 + 32);
  if (rate > 0) out.sampleRate ??= rate;
}

async function readMoov(src: Source, moov: Atom, out: Fields): Promise<void> {
  await children(src, moov.body, moov.end, async (a) => {
    if (a.type === 'mvhd') {
      const b = await src.read(a.body, Math.min(a.end, a.body + 32));
      const version = b[0];
      const timescale = be32(b, version === 1 ? 20 : 12);
      const duration = version === 1 ? be64(b, 24) : be32(b, 16);
      // 0xFFFFFFFF means "unknown" in a live-written file.
      if (timescale > 0 && duration > 0 && duration < 0xffffffff * (version === 1 ? 4294967296 : 1)) out.durationSeconds = duration / timescale;
    } else if (a.type === 'trak' && out.codec === undefined) {
      await descend(src, a, ['mdia', 'minf', 'stbl'], async (stbl) => {
        await children(src, stbl.body, stbl.end, async (s) => {
          if (s.type === 'stsd') await readStsd(src, s, out);
        });
      });
    } else if (a.type === 'udta') {
      await children(src, a.body, a.end, async (m) => {
        if (m.type === 'meta') await readMeta(src, m, out);
      });
    } else if (a.type === 'meta') {
      await readMeta(src, a, out); // some writers put it directly under moov
    }
  });
}

/** Follow a fixed path of container atoms (each the first match) and call `then` at the end. */
async function descend(src: Source, from: Atom, path: string[], then: (a: Atom) => Promise<void>): Promise<void> {
  if (path.length === 0) return then(from);
  await children(src, from.body, from.end, async (c) => {
    if (c.type !== path[0]) return;
    await descend(src, c, path.slice(1), then);
    return true;
  });
}

export function looksLikeMp4(head: Uint8Array): boolean {
  const t = fourcc(head, 4);
  return t === 'ftyp' || t === 'moov' || t === 'mdat' || t === 'wide';
}

export async function readMp4(src: Source, out: Fields): Promise<void> {
  let audioBytes = 0;
  let sawMoov = false;
  await children(src, 0, src.size, async (a) => {
    if (a.type === 'mdat') audioBytes += a.end - a.body;
    // Keep walking after moov: finding an mdat that follows it costs one more
    // header read, and its size is what gives the bitrate.
    if (a.type === 'moov' && !sawMoov) {
      sawMoov = true;
      await readMoov(src, a, out);
    }
  });
  if (!sawMoov) {
    src.warn('No moov atom was found, so there are no tags or duration.');
    return;
  }
  if (out.durationSeconds === undefined) src.warn('The MP4 header gives no duration (a fragmented file, perhaps).');
  else if (audioBytes > 0 && out.durationSeconds > 0) out.bitrateKbps = Math.round((audioBytes * 8) / out.durationSeconds / 1000);
  if (out.codec === 'alac') src.warn('This track is Apple Lossless (ALAC), which most browsers cannot play.');
}
