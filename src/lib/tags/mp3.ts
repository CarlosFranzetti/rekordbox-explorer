/**
 * MP3: ID3v2 at the front, ID3v1 in the last 128 bytes, and the first MPEG
 * frame for the technical fields. Nothing in between is read.
 */
import { be32 } from './bin';
import { id3v2TotalSize, mergeMissing, parseId3v1, readId3v2 } from './id3';
import type { Source } from './io';
import type { Fields } from './types';

const BITRATES = {
  '1-1': [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448],
  '1-2': [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384],
  '1-3': [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  '2-1': [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256],
  '2-2': [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
  '2-3': [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
} as const;
const SAMPLE_RATES = { 1: [44100, 48000, 32000], 2: [22050, 24000, 16000], 2.5: [11025, 12000, 8000] } as const;

export interface MpegHeader {
  version: 1 | 2 | 2.5;
  layer: 1 | 2 | 3;
  bitrateKbps: number;
  sampleRate: number;
  channels: number;
  protectedByCrc: boolean;
  samplesPerFrame: number;
  frameBytes: number;
}

/** Decode a 4-byte MPEG audio frame header, or null when it is not a valid one. */
export function parseMpegHeader(b: Uint8Array, at: number): MpegHeader | null {
  if (at + 4 > b.length || b[at] !== 0xff || (b[at + 1] & 0xe0) !== 0xe0) return null;
  const vBits = (b[at + 1] >> 3) & 3;
  const lBits = (b[at + 1] >> 1) & 3;
  if (vBits === 1 || lBits === 0) return null;
  const version = vBits === 3 ? 1 : vBits === 2 ? 2 : 2.5;
  const layer = (4 - lBits) as 1 | 2 | 3;
  const brIdx = b[at + 2] >> 4;
  const srIdx = (b[at + 2] >> 2) & 3;
  if (brIdx === 0 || brIdx === 15 || srIdx === 3) return null;
  const table = BITRATES[`${version === 1 ? 1 : 2}-${layer}` as keyof typeof BITRATES];
  const bitrateKbps = table[brIdx];
  const sampleRate = SAMPLE_RATES[version][srIdx];
  const padding = (b[at + 2] >> 1) & 1;
  const samplesPerFrame = layer === 1 ? 384 : layer === 3 && version !== 1 ? 576 : 1152;
  const frameBytes =
    layer === 1
      ? (Math.floor((12 * bitrateKbps * 1000) / sampleRate) + padding) * 4
      : Math.floor(((samplesPerFrame / 8) * bitrateKbps * 1000) / sampleRate) + padding;
  return {
    version,
    layer,
    bitrateKbps,
    sampleRate,
    channels: (b[at + 3] >> 6) === 3 ? 1 : 2,
    protectedByCrc: (b[at + 1] & 1) === 0,
    samplesPerFrame,
    frameBytes,
  };
}

/** Find the first plausible frame in `win`: valid header, and a second frame where it should be. */
export function findFrame(win: Uint8Array): { at: number; header: MpegHeader } | null {
  for (let i = 0; i + 4 <= win.length; i++) {
    if (win[i] !== 0xff) continue;
    const header = parseMpegHeader(win, i);
    if (!header) continue;
    const next = i + header.frameBytes;
    // A second sync in the right place makes a false match on noise very unlikely.
    // When the next frame lies beyond what we hold, accept the first one.
    if (next + 4 <= win.length && !parseMpegHeader(win, next)) continue;
    return { at: i, header };
  }
  return null;
}

/** Does this look like an MPEG audio stream starting at 0 (with or without ID3)? */
export function looksLikeMp3(head: Uint8Array): boolean {
  return parseMpegHeader(head, 0) !== null;
}

/**
 * Xing/Info (offset depends on version and channel mode) or VBRI (fixed at 36):
 * the total frame count, and sometimes the audio byte count.
 */
function readVbrHeader(f: Uint8Array, at: number, h: MpegHeader): { frames?: number; bytes?: number } | null {
  const mono = h.channels === 1;
  const sideInfo = h.version === 1 ? (mono ? 17 : 32) : mono ? 9 : 17;
  for (const crc of h.protectedByCrc ? [2, 0] : [0, 2]) {
    const p = at + 4 + crc + sideInfo;
    const tag = String.fromCharCode(f[p], f[p + 1], f[p + 2], f[p + 3]);
    if (tag === 'Xing' || tag === 'Info') {
      const flags = be32(f, p + 4);
      let q = p + 8;
      const out: { frames?: number; bytes?: number } = {};
      if (flags & 1) { out.frames = be32(f, q); q += 4; }
      if (flags & 2) out.bytes = be32(f, q);
      return out;
    }
  }
  const v = at + 36;
  if (String.fromCharCode(f[v], f[v + 1], f[v + 2], f[v + 3]) === 'VBRI') {
    return { bytes: be32(f, v + 10), frames: be32(f, v + 14) };
  }
  return null;
}

export async function readMp3(src: Source, out: Fields): Promise<void> {
  const head = await src.peek(0, 10, 4 * 1024);
  let audioStart = 0;
  if (head[0] === 0x49 && head[1] === 0x44 && head[2] === 0x33) {
    const tag = await readId3v2(src, 0);
    if (tag) {
      mergeMissing(out, tag.fields);
      audioStart = tag.totalSize;
    }
  }

  // Padding after a tag is usually inside its declared size, but some writers
  // leave zeros or a second tag outside it; scan a little for the first frame.
  // The Xing/VBRI header is within the first ~200 bytes of that frame, so a
  // small window is enough; only widen it when no frame turns up.
  let win = await src.peek(audioStart, 4 * 1024, 4 * 1024);
  let frame = findFrame(win);
  if (!frame) {
    win = await src.peek(audioStart, 64 * 1024, 64 * 1024);
    frame = findFrame(win);
  }
  const v1Tail = src.size >= 128 ? await src.read(src.size - 128, src.size) : null;
  const v1 = v1Tail ? parseId3v1(v1Tail) : null;
  mergeMissing(out, v1);
  if (!frame) {
    src.warn('No MPEG audio frame was found, so there is no duration.');
    return;
  }
  const { header, at } = frame;
  const frameStart = audioStart + at;
  out.sampleRate = header.sampleRate;
  out.channels = header.channels;
  out.bitrateKbps = header.bitrateKbps;

  const vbr = readVbrHeader(win, at, header);
  if (vbr?.frames && vbr.frames > 0) {
    out.durationSeconds = (vbr.frames * header.samplesPerFrame) / header.sampleRate;
    // A VBR file has no single bitrate; report the average the byte count implies.
    const bytes = vbr.bytes && vbr.bytes > 0 ? vbr.bytes : src.size - frameStart - (v1 ? 128 : 0);
    if (bytes > 0) out.bitrateKbps = Math.round((bytes * 8) / out.durationSeconds / 1000);
    return;
  }
  const audioBytes = src.size - frameStart - (v1 ? 128 : 0);
  if (audioBytes > 0) {
    out.durationSeconds = (audioBytes * 8) / (header.bitrateKbps * 1000);
    src.warn("Duration is an estimate from the first frame's bitrate; it is exact only for constant-bitrate files.");
  }
}
