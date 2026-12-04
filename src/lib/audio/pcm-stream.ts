/**
 * Streamed PCM: find the audio inside an AIFF or WAV without reading it all,
 * then turn any frame-aligned slice of it into floats.
 *
 * Why this exists: decoding a 100 MB AIFF in one go means reading the whole
 * file off a USB stick before the first sample can play. Both containers are
 * a list of chunks around one run of raw PCM, so only the header is needed to
 * know where the audio is and how to read it. The player can then fetch it a
 * few seconds at a time. `aiff.ts` and `wav.ts` are thin whole-buffer wrappers
 * over the same two functions, so there is one set of sample conversions and
 * the streamed and whole-file paths cannot drift apart.
 *
 * Rules that live here and must not be "simplified":
 *
 * - `dataBytes` and `frames` are clamped to the bytes actually in the file. A
 *   rescued file declares its original size; trusting the header reads past
 *   the end.
 * - 8-bit AIFF is signed; 8-bit WAV is unsigned. Backwards gives a loud DC
 *   offset rather than an obvious failure.
 * - AIFC `sowt` is little-endian. Any other compression, or a WAV format tag
 *   that is not PCM/float, throws a friendly error instead of playing noise.
 */

export class AiffError extends Error {}
export class WavError extends Error {}

export interface PcmLayout {
  container: 'aiff' | 'wav';
  sampleRate: number;
  channels: number;
  /** As declared by the header (24 for 24-bit, 32 for float32, ...). */
  bitsPerSample: number;
  /** `uint8` is 8-bit WAV (unsigned); 8-bit AIFF is `int`. */
  encoding: 'int' | 'float' | 'uint8';
  bigEndian: boolean;
  bytesPerSample: number;
  /** Bytes per interleaved frame. */
  frameBytes: number;
  /** Absolute offset in the file of the first sample. */
  dataOffset: number;
  /** Audio bytes actually present, never what the header claims. */
  dataBytes: number;
  /** Whole frames playable. */
  frames: number;
  /** Seconds. */
  duration: number;
}

export interface DecodedAudio {
  /** One Float32Array per channel, each `frames` long, samples in -1..1. */
  channels: Float32Array[];
  sampleRate: number;
  frames: number;
}

/** AIFC codec ids that mean "not actually compressed". */
const AIFC_UNCOMPRESSED = new Set(['NONE', 'sowt', 'twos', 'fl32', 'FL32', 'fl64', 'in24', 'in32']);

const FORMAT_PCM = 0x0001;
const FORMAT_FLOAT = 0x0003;
const FORMAT_EXTENSIBLE = 0xfffe;

/** How much to read up front. Enough for any ordinary header. */
export const PROBE_BYTES = 64 * 1024;

function fourCC(view: DataView, offset: number): string {
  return String.fromCharCode(
    view.getUint8(offset),
    view.getUint8(offset + 1),
    view.getUint8(offset + 2),
    view.getUint8(offset + 3)
  );
}

/**
 * Read an IEEE 754 80-bit extended float — the format AIFF stores sample rates
 * in, and the only reason this file needs any floating-point work at all.
 */
function readExtended80(view: DataView, offset: number): number {
  const exponent = view.getUint16(offset);
  const hi = view.getUint32(offset + 2);
  const lo = view.getUint32(offset + 6);
  const sign = exponent & 0x8000 ? -1 : 1;
  const e = exponent & 0x7fff;
  if (e === 0 && hi === 0 && lo === 0) return 0;
  // The mantissa is explicit (no implied leading bit), hence the -16383-63.
  return sign * (hi * 2 ** 32 + lo) * 2 ** (e - 16383 - 63);
}

/** Which container is this, going by the first twelve bytes (never the extension)? */
export function sniffPcmContainer(head: Uint8Array): 'aiff' | 'wav' | null {
  if (head.length < 12) return null;
  const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
  const outer = fourCC(view, 0);
  const form = fourCC(view, 8);
  if (outer === 'FORM' && (form === 'AIFF' || form === 'AIFC')) return 'aiff';
  if (outer === 'RIFF' && form === 'WAVE') return 'wav';
  return null;
}

/** Header fields gathered so far while walking the chunk list. */
interface Scan {
  container: 'aiff' | 'wav';
  /** Absolute offset of the next chunk header. */
  pos: number;
  channels: number;
  sampleRate: number;
  bits: number;
  aiffFrames: number;
  compression: string;
  wavFormat: number;
  haveFormat: boolean;
  dataOffset: number;
  dataBytes: number;
  haveData: boolean;
}

type ScanResult = { layout: PcmLayout } | { need: number };

function newScan(container: 'aiff' | 'wav'): Scan {
  return {
    container,
    pos: 12,
    channels: 0,
    sampleRate: 0,
    bits: 0,
    aiffFrames: 0,
    compression: 'NONE',
    wavFormat: 0,
    haveFormat: false,
    dataOffset: -1,
    dataBytes: 0,
    haveData: false,
  };
}

/**
 * Walk chunk headers through `win`, a slice of the file that starts at absolute
 * offset `winStart`. Returns the layout once both the format and the audio have
 * been located, or `{ need }` — an absolute offset to re-read from because the
 * next header lies outside the window. Chunks can be huge and in any order (a
 * large ID3 or LIST chunk before the audio is common), so the window is never
 * assumed to reach the data.
 */
function scanPcm(win: Uint8Array, winStart: number, fileSize: number, s: Scan): ScanResult {
  const view = new DataView(win.buffer, win.byteOffset, win.byteLength);
  const winEnd = winStart + win.length;
  const name = s.container === 'aiff' ? 'AIFF' : 'WAV';
  const Err = s.container === 'aiff' ? AiffError : WavError;
  const big = s.container === 'aiff';

  while (s.pos + 8 <= fileSize && !(s.haveFormat && s.haveData)) {
    if (s.pos < winStart || s.pos + 8 > winEnd) return { need: s.pos };
    const at = s.pos - winStart;
    const id = fourCC(view, at);
    const size = view.getUint32(at + 4, !big);
    const body = s.pos + 8;

    if (s.container === 'aiff' && id === 'COMM') {
      if (body + 18 > fileSize) throw new Err(`This ${name} is truncated — its header is incomplete.`);
      const want = size >= 22 && body + 22 <= fileSize ? 22 : 18;
      if (body + want > winEnd) return { need: s.pos };
      const b = body - winStart;
      s.channels = view.getUint16(b);
      s.aiffFrames = view.getUint32(b + 2);
      s.bits = view.getUint16(b + 6);
      s.sampleRate = readExtended80(view, b + 8);
      if (want === 22) s.compression = fourCC(view, b + 18);
      s.haveFormat = true;
    } else if (s.container === 'aiff' && id === 'SSND') {
      if (body + 8 > fileSize) throw new Err(`This ${name} is truncated — its audio data is missing.`);
      if (body + 8 > winEnd) return { need: s.pos };
      const offset = view.getUint32(body - winStart);
      s.dataOffset = body + 8 + offset;
      // Clamp to what the file really holds, not what the chunk claims.
      s.dataBytes = Math.max(0, Math.min(size - 8 - offset, fileSize - s.dataOffset));
      s.haveData = true;
    } else if (s.container === 'wav' && id === 'fmt ') {
      if (body + 16 > fileSize) throw new Err(`This ${name} is truncated — its header is incomplete.`);
      const extensible = size >= 40 && body + 26 <= fileSize;
      if (body + (extensible ? 26 : 16) > winEnd) return { need: s.pos };
      const b = body - winStart;
      s.wavFormat = view.getUint16(b, true);
      s.channels = view.getUint16(b + 2, true);
      s.sampleRate = view.getUint32(b + 4, true);
      s.bits = view.getUint16(b + 14, true);
      // WAVE_FORMAT_EXTENSIBLE hides the real format in a GUID whose first two
      // bytes are the original format tag.
      if (s.wavFormat === FORMAT_EXTENSIBLE && extensible) s.wavFormat = view.getUint16(b + 24, true);
      s.haveFormat = true;
    } else if (s.container === 'wav' && id === 'data') {
      s.dataOffset = body;
      s.dataBytes = Math.max(0, Math.min(size, fileSize - body));
      s.haveData = true;
    }

    s.pos = body + size + (size % 2); // chunks are padded to even lengths
  }

  if (!s.channels || !s.sampleRate) throw new Err(`This ${name} has no readable format header.`);
  if (!s.haveData) throw new Err(`This ${name} contains no audio data.`);

  let encoding: PcmLayout['encoding'] = 'int';
  let bigEndian = big;
  if (s.container === 'aiff') {
    if (!AIFC_UNCOMPRESSED.has(s.compression)) {
      throw new Err(
        `This is a compressed AIFF (${s.compression}), which cannot be played here. ` +
          'The track itself is fine — only previewing it in the browser is not possible.'
      );
    }
    // `sowt` is the little-endian variant; everything else here is big-endian.
    bigEndian = s.compression !== 'sowt';
    if (s.compression === 'fl32' || s.compression === 'FL32' || s.compression === 'fl64') encoding = 'float';
  } else {
    if (s.wavFormat !== FORMAT_PCM && s.wavFormat !== FORMAT_FLOAT) {
      throw new Err(
        `This WAV uses a compressed format (0x${s.wavFormat.toString(16)}) that cannot be played here. ` +
          'The track itself is fine — only previewing it in the browser is not possible.'
      );
    }
    if (s.wavFormat === FORMAT_FLOAT) encoding = 'float';
    else if (Math.ceil(s.bits / 8) === 1) encoding = 'uint8'; // 8-bit WAV is unsigned
  }

  const bytesPerSample = Math.ceil(s.bits / 8);
  const depthOk = encoding === 'float' ? bytesPerSample === 4 || bytesPerSample === 8 : [1, 2, 3, 4].includes(bytesPerSample);
  if (!depthOk) throw new Err(`This ${name} uses an unsupported bit depth (${s.bits}).`);

  const frameBytes = bytesPerSample * s.channels;
  let frames = Math.floor(s.dataBytes / frameBytes);
  // AIFF also declares a frame count; trust whichever is smaller.
  if (s.container === 'aiff') frames = Math.min(frames, s.aiffFrames);
  if (frames <= 0) throw new Err(`This ${name} contains no audio data.`);

  return {
    layout: {
      container: s.container,
      sampleRate: s.sampleRate,
      channels: s.channels,
      bitsPerSample: s.bits,
      encoding,
      bigEndian,
      bytesPerSample,
      frameBytes,
      dataOffset: s.dataOffset,
      dataBytes: s.dataBytes,
      frames,
      duration: frames / s.sampleRate,
    },
  };
}

/**
 * Locate the audio in the first bytes of a file. Returns `null` when this is
 * not an AIFF/WAV, or when the audio chunk lies beyond `head` (use
 * {@link probePcmBlob} to follow it). Throws {@link AiffError}/{@link WavError}
 * for a compressed or damaged file, with a message worth showing.
 */
export function probePcm(head: Uint8Array, fileSize: number): PcmLayout | null {
  const container = sniffPcmContainer(head);
  if (!container) return null;
  const result = scanPcm(head, 0, fileSize, newScan(container));
  return 'layout' in result ? result.layout : null;
}

/**
 * Read a byte range of a File. `Blob.arrayBuffer` is missing in some older
 * browsers and in jsdom, so fall back to FileReader rather than fail there.
 */
export function readRange(blob: Blob, start: number, end: number): Promise<Uint8Array> {
  const part = blob.slice(start, end);
  if (typeof part.arrayBuffer === 'function') return part.arrayBuffer().then((b) => new Uint8Array(b));
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error ?? new Error('The file could not be read.'));
    reader.readAsArrayBuffer(part);
  });
}

/**
 * Locate the audio in a File without reading it: the first 64 KB, then one
 * small slice per chunk header that falls outside what has been read. Null when
 * the file is neither AIFF nor WAV.
 */
export async function probePcmBlob(file: Blob): Promise<PcmLayout | null> {
  let start = 0;
  let win = await readRange(file, 0, PROBE_BYTES);
  const container = sniffPcmContainer(win);
  if (!container) return null;
  const scan = newScan(container);
  for (;;) {
    const result = scanPcm(win, start, file.size, scan);
    if ('layout' in result) return result.layout;
    start = result.need;
    win = await readRange(file, start, start + PROBE_BYTES);
  }
}

type Reader = (view: DataView, at: number) => number;

function readerFor(layout: PcmLayout): Reader {
  const le = !layout.bigEndian;
  const { bytesPerSample } = layout;
  if (layout.encoding === 'float') {
    return bytesPerSample === 8 ? (v, a) => v.getFloat64(a, le) : (v, a) => v.getFloat32(a, le);
  }
  if (layout.encoding === 'uint8') return (v, a) => (v.getUint8(a) - 128) / 128;
  if (bytesPerSample === 1) return (v, a) => v.getInt8(a) / 128;
  if (bytesPerSample === 2) return (v, a) => v.getInt16(a, le) / 32768;
  if (bytesPerSample === 3) {
    // No getInt24; assemble it and sign-extend.
    return (v, a) => {
      const b0 = v.getUint8(a);
      const b1 = v.getUint8(a + 1);
      const b2 = v.getUint8(a + 2);
      let raw = le ? b0 | (b1 << 8) | (b2 << 16) : (b0 << 16) | (b1 << 8) | b2;
      if (raw & 0x800000) raw -= 0x1000000;
      return raw / 8388608;
    };
  }
  return (v, a) => v.getInt32(a, le) / 2147483648;
}

/**
 * Convert a slice of the data region into one Float32Array per channel. The
 * slice should start on a frame boundary; a trailing partial frame is ignored.
 */
export function decodePcmChunk(bytes: Uint8Array, layout: PcmLayout): Float32Array[] {
  const frames = Math.floor(bytes.length / layout.frameBytes);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const read = readerFor(layout);
  const out: Float32Array[] = [];
  for (let c = 0; c < layout.channels; c++) out.push(new Float32Array(frames));
  for (let f = 0; f < frames; f++) {
    const base = f * layout.frameBytes;
    for (let c = 0; c < layout.channels; c++) {
      out[c][f] = read(view, base + c * layout.bytesPerSample);
    }
  }
  return out;
}

/** Decode a whole in-memory file with the streaming layer. */
export function decodePcmBuffer(bytes: Uint8Array): DecodedAudio | null {
  const layout = probePcm(bytes, bytes.length);
  if (!layout) return null;
  const end = layout.dataOffset + layout.frames * layout.frameBytes;
  return {
    channels: decodePcmChunk(bytes.subarray(layout.dataOffset, end), layout),
    sampleRate: layout.sampleRate,
    frames: layout.frames,
  };
}
