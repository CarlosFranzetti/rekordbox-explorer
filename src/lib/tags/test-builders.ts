/**
 * Fixture builders for the tag tests. Real files were generated with ffmpeg
 * while writing the parser to learn the layouts; CI has no ffmpeg and binary
 * fixtures do not belong in the repo, so every input is built here, in code.
 *
 * Big files are never materialised as one array: `blobOf` takes parts, and a
 * `Zeros(n)` part stands in for megabytes of audio.
 */

export type Part = Uint8Array | number[] | string | Zeros;

/** A run of zero bytes, kept symbolic until a Blob is built. */
export class Zeros {
  constructor(readonly length: number) {}
}

export function bytesOf(s: string): Uint8Array {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff;
  return out;
}

export function cat(...parts: (Uint8Array | number[] | string)[]): Uint8Array {
  const arrays = parts.map((p) => (typeof p === 'string' ? bytesOf(p) : p instanceof Uint8Array ? p : Uint8Array.from(p)));
  const out = new Uint8Array(arrays.reduce((n, a) => n + a.length, 0));
  let o = 0;
  for (const a of arrays) {
    out.set(a, o);
    o += a.length;
  }
  return out;
}

export const u16be = (n: number) => [(n >>> 8) & 0xff, n & 0xff];
export const u16le = (n: number) => [n & 0xff, (n >>> 8) & 0xff];
export const u24be = (n: number) => [(n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
export const u32be = (n: number) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
export const u32le = (n: number) => [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff];
export const u64be = (n: number) => [...u32be(Math.floor(n / 4294967296)), ...u32be(n >>> 0)];
export const u64le = (n: number) => [...u32le(n >>> 0), ...u32le(Math.floor(n / 4294967296))];
export const syncsafe = (n: number) => [(n >>> 21) & 0x7f, (n >>> 14) & 0x7f, (n >>> 7) & 0x7f, n & 0x7f];

/** A Blob from parts, plus the list of byte ranges the reader asked for. */
export function blobOf(...parts: Part[]): Blob {
  return new Blob(parts.map((p) => (p instanceof Zeros ? new Uint8Array(p.length) : typeof p === 'string' ? bytesOf(p) : p instanceof Uint8Array ? p : Uint8Array.from(p))) as BlobPart[]);
}

export interface SpyBlob {
  blob: Blob;
  /** Every [start, end) slice requested. */
  ranges: [number, number][];
  /** Sum of requested slice lengths, counted independently of the library. */
  total(): number;
  /** How many requested bytes fall inside [start, end)? (Overlapping requests count twice.) */
  bytesIn(start: number, end: number): number;
}

/** Wrap a Blob so the test can see what was asked for without trusting `bytesRead`. */
export function spy(inner: Blob): SpyBlob {
  const ranges: [number, number][] = [];
  const blob = {
    size: inner.size,
    slice(start = 0, end = inner.size) {
      const s = Math.max(0, Math.min(start, inner.size));
      const e = Math.max(s, Math.min(end, inner.size));
      ranges.push([s, e]);
      return inner.slice(s, e);
    },
  } as unknown as Blob;
  return {
    blob,
    ranges,
    total: () => ranges.reduce((n, [s, e]) => n + (e - s), 0),
    bytesIn: (a, b) => ranges.reduce((n, [s, e]) => n + Math.max(0, Math.min(e, b) - Math.max(s, a)), 0),
  };
}

// ---------------------------------------------------------------- ID3

export type Enc = 0 | 1 | 2 | 3;

export function textEnc(e: Enc, s: string): Uint8Array {
  if (e === 0) return bytesOf(s);
  if (e === 3) return new TextEncoder().encode(s);
  const units: number[] = [];
  for (let i = 0; i < s.length; i++) units.push(s.charCodeAt(i));
  const body = units.flatMap((u) => (e === 1 ? u16le(u) : u16be(u)));
  return Uint8Array.from(e === 1 ? [0xff, 0xfe, ...body] : body);
}

const term = (e: Enc) => (e === 1 || e === 2 ? [0, 0] : [0]);

export const textFrameBody = (e: Enc, s: string) => cat([e], textEnc(e, s));
export const commBody = (e: Enc, desc: string, text: string, lang = 'eng') =>
  cat([e], lang, textEnc(e, desc), term(e), textEnc(e, text));
export const txxxBody = (e: Enc, desc: string, text: string) => cat([e], textEnc(e, desc), term(e), textEnc(e, text));

export function id3Frame(version: 2 | 3 | 4, id: string, body: Uint8Array, flags: [number, number] = [0, 0]): Uint8Array {
  if (version === 2) return cat(id, u24be(body.length), body);
  return cat(id, version === 4 ? syncsafe(body.length) : u32be(body.length), flags, body);
}

/** Insert the stuffed 00 after every FF that needs one. */
export function unsync(b: Uint8Array): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < b.length; i++) {
    out.push(b[i]);
    if (b[i] === 0xff && (i + 1 === b.length || b[i + 1] === 0 || b[i + 1] >= 0xe0)) out.push(0);
  }
  return Uint8Array.from(out);
}

export function id3Tag(version: 2 | 3 | 4, frames: Part[], opts: { flags?: number; padding?: number; declaredSize?: number } = {}): Part[] {
  const body = frames.map((f) => (f instanceof Zeros ? f : typeof f === 'string' ? bytesOf(f) : f instanceof Uint8Array ? f : Uint8Array.from(f)));
  const len = body.reduce((n, p) => n + p.length, 0) + (opts.padding ?? 0);
  return [cat('ID3', [version, 0, opts.flags ?? 0], syncsafe(opts.declaredSize ?? len)), ...body, new Zeros(opts.padding ?? 0)];
}

// ---------------------------------------------------------------- MPEG

const BR_V1_L3 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];

/** One MPEG-1 Layer III frame, zero-filled, optionally carrying a Xing/Info or VBRI header. */
export function mpegFrame(opts: { bitrate?: number; mono?: boolean; xing?: { frames: number; bytes?: number; tag?: 'Xing' | 'Info' }; vbri?: { frames: number; bytes: number } } = {}): Uint8Array {
  const bitrate = opts.bitrate ?? 128;
  const idx = BR_V1_L3.indexOf(bitrate);
  const len = Math.floor((144 * bitrate * 1000) / 44100);
  const f = new Uint8Array(len);
  f.set([0xff, 0xfb, (idx << 4) | 0, opts.mono ? 0xc0 : 0x00]);
  if (opts.xing) {
    const at = 4 + (opts.mono ? 17 : 32);
    f.set(bytesOf(opts.xing.tag ?? 'Xing'), at);
    const flags = 1 | (opts.xing.bytes !== undefined ? 2 : 0);
    f.set(u32be(flags), at + 4);
    f.set(u32be(opts.xing.frames), at + 8);
    if (opts.xing.bytes !== undefined) f.set(u32be(opts.xing.bytes), at + 12);
  }
  if (opts.vbri) {
    f.set(bytesOf('VBRI'), 36);
    f.set(u32be(opts.vbri.bytes), 36 + 10);
    f.set(u32be(opts.vbri.frames), 36 + 14);
  }
  return f;
}

export function mpegFrames(n: number, opts: Parameters<typeof mpegFrame>[0] = {}, firstOpts?: Parameters<typeof mpegFrame>[0]): Uint8Array {
  const first = mpegFrame({ ...opts, ...firstOpts });
  const rest = mpegFrame(opts);
  const out = new Uint8Array(first.length + rest.length * Math.max(0, n - 1));
  out.set(first, 0);
  for (let i = 1; i < n; i++) out.set(rest, first.length + (i - 1) * rest.length);
  return out;
}

export function id3v1(f: { title?: string; artist?: string; album?: string; year?: string; comment?: string; track?: number; genre?: number }): Uint8Array {
  const b = new Uint8Array(128);
  b.set(bytesOf('TAG'), 0);
  const put = (s: string | undefined, at: number, max: number) => b.set(bytesOf(s ?? '').subarray(0, max), at);
  put(f.title, 3, 30);
  put(f.artist, 33, 30);
  put(f.album, 63, 30);
  put(f.year, 93, 4);
  if (f.track !== undefined) {
    put(f.comment, 97, 28);
    b[125] = 0;
    b[126] = f.track;
  } else put(f.comment, 97, 30);
  b[127] = f.genre ?? 255;
  return b;
}

// ---------------------------------------------------------------- AIFF / WAV

/** IEEE 80-bit extended, as AIFF stores the sample rate. */
export function ext80(rate: number): number[] {
  const e = Math.floor(Math.log2(rate));
  const mant = BigInt(rate) << BigInt(63 - e);
  const bytes: number[] = [...u16be(e + 16383)];
  for (let i = 7; i >= 0; i--) bytes.push(Number((mant >> BigInt(i * 8)) & 0xffn));
  return bytes;
}

export function iffChunk(id: string, body: Uint8Array | number[] | string, le = false): Uint8Array {
  const b = typeof body === 'string' ? bytesOf(body) : body instanceof Uint8Array ? body : Uint8Array.from(body);
  return cat(id, le ? u32le(b.length) : u32be(b.length), b, b.length & 1 ? [0] : []);
}

export function aiffComm(opts: { channels?: number; frames: number; bits?: number; rate?: number; compression?: string }): Uint8Array {
  const body = cat(u16be(opts.channels ?? 2), u32be(opts.frames), u16be(opts.bits ?? 16), ext80(opts.rate ?? 44100));
  return iffChunk('COMM', opts.compression ? cat(body, opts.compression, [0, 0]) : body);
}

/**
 * An AIFF as Blob parts: `before` chunks, COMM, SSND of `ssndBytes` zeros,
 * `after` chunks. The FORM size is correct unless `formSize` overrides it.
 */
export function aiffParts(opts: { channels?: number; bits?: number; rate?: number; ssndBytes: number; before?: Uint8Array[]; after?: Uint8Array[]; compression?: string; formSize?: number; frames?: number }): Part[] {
  const channels = opts.channels ?? 2;
  const bits = opts.bits ?? 16;
  const frameBytes = channels * Math.ceil(bits / 8);
  const frames = opts.frames ?? Math.floor(opts.ssndBytes / frameBytes);
  const before = [...(opts.before ?? []), aiffComm({ channels, frames, bits, rate: opts.rate, compression: opts.compression })];
  const ssndHead = cat('SSND', u32be(opts.ssndBytes + 8), [0, 0, 0, 0, 0, 0, 0, 0]);
  const after = opts.after ?? [];
  const bodyLen = 4 + before.reduce((n, c) => n + c.length, 0) + ssndHead.length + opts.ssndBytes + (opts.ssndBytes & 1) + after.reduce((n, c) => n + c.length, 0);
  return [cat('FORM', u32be(opts.formSize ?? bodyLen), opts.compression ? 'AIFC' : 'AIFF'), ...before, ssndHead, new Zeros(opts.ssndBytes + (opts.ssndBytes & 1)), ...after];
}

export function wavFmt(opts: { channels?: number; bits?: number; rate?: number; format?: number }): Uint8Array {
  const channels = opts.channels ?? 2;
  const bits = opts.bits ?? 16;
  const rate = opts.rate ?? 44100;
  const align = channels * Math.ceil(bits / 8);
  return iffChunk('fmt ', cat(u16le(opts.format ?? 1), u16le(channels), u32le(rate), u32le(rate * align), u16le(align), u16le(bits)), true);
}

export function wavParts(opts: { channels?: number; bits?: number; rate?: number; dataBytes: number; dataSizeField?: number; before?: Uint8Array[]; after?: Uint8Array[]; riff?: string }): Part[] {
  const before = [wavFmt(opts), ...(opts.before ?? [])];
  const dataHead = cat('data', u32le(opts.dataSizeField ?? opts.dataBytes));
  const after = opts.after ?? [];
  const bodyLen = 4 + before.reduce((n, c) => n + c.length, 0) + dataHead.length + opts.dataBytes + (opts.dataBytes & 1) + after.reduce((n, c) => n + c.length, 0);
  return [cat(opts.riff ?? 'RIFF', u32le(bodyLen), 'WAVE'), ...before, dataHead, new Zeros(opts.dataBytes + (opts.dataBytes & 1)), ...after];
}

export function riffInfo(entries: Record<string, string>): Uint8Array {
  const subs = Object.entries(entries).map(([id, v]) => iffChunk(id, cat(new TextEncoder().encode(v), [0]), true));
  return iffChunk('LIST', cat('INFO', ...subs), true);
}

// ---------------------------------------------------------------- FLAC

export function flacStreamInfo(opts: { rate?: number; channels?: number; bits?: number; total: number }): Uint8Array {
  const v =
    (BigInt(opts.rate ?? 44100) << 44n) |
    (BigInt((opts.channels ?? 2) - 1) << 41n) |
    (BigInt((opts.bits ?? 16) - 1) << 36n) |
    BigInt(opts.total);
  const packed: number[] = [];
  for (let i = 7; i >= 0; i--) packed.push(Number((v >> BigInt(i * 8)) & 0xffn));
  return cat(u16be(4096), u16be(4096), u24be(0), u24be(0), packed, new Array(16).fill(0));
}

export function vorbisComments(vendor: string, comments: string[]): Uint8Array {
  const enc = new TextEncoder();
  const v = enc.encode(vendor);
  const parts = comments.map((c) => {
    const b = enc.encode(c);
    return cat(u32le(b.length), b);
  });
  return cat(u32le(v.length), v, u32le(comments.length), ...parts);
}

export function flacBlock(type: number, body: Part, last = false): Part[] {
  const len = body instanceof Zeros ? body.length : typeof body === 'string' ? body.length : body.length;
  return [cat([(last ? 0x80 : 0) | type], u24be(len)), body];
}

// ---------------------------------------------------------------- MP4

export function atom(type: string, ...body: (Uint8Array | number[] | string)[]): Uint8Array {
  const b = cat(...body);
  return cat(u32be(8 + b.length), type, b);
}

const MAC = (s: string) => '©' + s;
export const dataAtom = (flags: number, value: Uint8Array | number[] | string) => atom('data', u32be(flags), u32be(0), value);
export const ilstText = (type: string, s: string) => atom(type, dataAtom(1, new TextEncoder().encode(s)));
export const ilstBytes = (type: string, flags: number, v: number[]) => atom(type, dataAtom(flags, v));
export const ilstFreeform = (name: string, s: string) =>
  atom('----', atom('mean', u32be(0), 'com.apple.iTunes'), atom('name', u32be(0), name), dataAtom(1, new TextEncoder().encode(s)));
export const NAM = MAC('nam');
export const ART = MAC('ART');
export const ALB = MAC('alb');
export const GEN = MAC('gen');
export const DAY = MAC('day');
export const CMT = MAC('cmt');

export function mvhd(timescale: number, duration: number, version: 0 | 1 = 0): Uint8Array {
  const body =
    version === 0
      ? cat([0, 0, 0, 0], u32be(0), u32be(0), u32be(timescale), u32be(duration), new Array(80).fill(0))
      : cat([1, 0, 0, 0], u64be(0), u64be(0), u32be(timescale), u64be(duration), new Array(80).fill(0));
  return atom('mvhd', body);
}

export function stsdTrak(format: 'mp4a' | 'alac', channels = 2, bits = 16, rate = 44100): Uint8Array {
  const entry = atom(format, new Array(6).fill(0), u16be(1), u16be(0), u16be(0), u32be(0), u16be(channels), u16be(bits), u16be(0), u16be(0), u16be(rate), u16be(0));
  const stsd = atom('stsd', u32be(0), u32be(1), entry);
  return atom('trak', atom('tkhd', new Array(84).fill(0)), atom('mdia', atom('mdhd', new Array(24).fill(0)), atom('minf', atom('stbl', stsd))));
}

export function meta(...items: Uint8Array[]): Uint8Array {
  return atom('meta', u32be(0), atom('hdlr', new Array(24).fill(0)), atom('ilst', ...items));
}

/** ftyp, then `mdat` of `mdatBytes` zeros, then moov: how most encoders write it. */
export function mp4Parts(opts: { moov: Uint8Array; mdatBytes: number; moovFirst?: boolean; bigMdat?: boolean }): Part[] {
  const ftyp = atom('ftyp', 'M4A ', u32be(0), 'M4A isom');
  const mdatHead = opts.bigMdat ? cat(u32be(1), 'mdat', u64be(16 + opts.mdatBytes)) : cat(u32be(8 + opts.mdatBytes), 'mdat');
  return opts.moovFirst ? [ftyp, opts.moov, mdatHead, new Zeros(opts.mdatBytes)] : [ftyp, mdatHead, new Zeros(opts.mdatBytes), opts.moov];
}

// ---------------------------------------------------------------- Ogg

export function oggPage(packet: Uint8Array, opts: { granule?: number; seq?: number; headerType?: number; continued?: boolean } = {}): Uint8Array {
  const lacing: number[] = [];
  let left = packet.length;
  while (left >= 255) {
    lacing.push(255);
    left -= 255;
  }
  // A packet that carries on to the next page ends in 255s with no short value;
  // callers pass a multiple-of-255 body for those.
  if (!opts.continued) lacing.push(left);
  return cat('OggS', [0, opts.headerType ?? 0], u64le(opts.granule ?? 0), u32le(1), u32le(opts.seq ?? 0), u32le(0), [lacing.length], lacing, packet);
}

export function vorbisIdent(rate = 44100, channels = 2, nominal = 128000): Uint8Array {
  return cat([1], 'vorbis', u32le(0), [channels], u32le(rate), u32le(0), u32le(nominal), u32le(0), [0xb8, 1]);
}

export function opusHead(channels = 2, preSkip = 312, rate = 48000): Uint8Array {
  return cat('OpusHead', [1, channels], u16le(preSkip), u32le(rate), u16le(0), [0]);
}
