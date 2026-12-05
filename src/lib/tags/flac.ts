/**
 * FLAC: "fLaC", then metadata blocks (type, length) until the "last" flag.
 * PICTURE blocks are skipped by length. A prepended ID3v2 tag is skipped by its
 * own size, since some taggers add one and decoders cope.
 */
import { be32 } from './bin';
import { id3v2TotalSize } from './id3';
import { MAX_TAG_BYTES, Source } from './io';
import type { Fields } from './types';
import { parseVorbisComments } from './vorbis';

const MAX_BLOCKS = 256;

/** Offset of "fLaC" after any number of ID3v2 tags, or -1. */
export async function flacStart(src: Source): Promise<number> {
  let pos = 0;
  for (let i = 0; i < 4; i++) {
    const h = await src.peek(pos, 10, 4096);
    if (h.length >= 4 && h[0] === 0x66 && h[1] === 0x4c && h[2] === 0x61 && h[3] === 0x43) return pos;
    const skip = id3v2TotalSize(h);
    if (skip === 0) return -1;
    pos += skip;
  }
  return -1;
}

export async function readFlac(src: Source, out: Fields, start: number): Promise<void> {
  let pos = start + 4;
  let totalSamples = 0;
  for (let n = 0; n < MAX_BLOCKS; n++) {
    const h = await src.peek(pos, 4, 4096);
    if (h.length < 4) {
      src.warn('The FLAC metadata ends before its last block.');
      break;
    }
    const last = (h[0] & 0x80) !== 0;
    const type = h[0] & 0x7f;
    const len = (h[1] << 16) | (h[2] << 8) | h[3];
    const body = pos + 4;
    if (type === 0 && len >= 34) {
      const b = await src.peek(body, 34, 4096);
      if (b.length >= 34) {
        out.sampleRate = (b[10] << 12) | (b[11] << 4) | (b[12] >> 4);
        out.channels = ((b[12] >> 1) & 7) + 1;
        out.bitsPerSample = (((b[12] & 1) << 4) | (b[13] >> 4)) + 1;
        totalSamples = (b[13] & 0x0f) * 4294967296 + be32(b, 14);
      }
    } else if (type === 4) {
      const take = Math.min(len, MAX_TAG_BYTES, Math.max(0, src.size - body));
      if (len > MAX_TAG_BYTES) src.warn('A FLAC comment block is larger than 1 MB; only the first 1 MB was read.');
      parseVorbisComments(await src.read(body, body + take), 0, out);
    }
    // Type 6 (PICTURE) and everything else: seek past by length, never read.
    pos = body + len;
    if (last) break;
    if (pos >= src.size) {
      src.warn('The FLAC file ends inside its metadata.');
      break;
    }
  }
  if (out.sampleRate && totalSamples > 0) {
    out.durationSeconds = totalSamples / out.sampleRate;
    // Average over everything after the metadata; the audio really is that long.
    const audioBytes = src.size - pos;
    if (audioBytes > 0 && out.durationSeconds > 0) out.bitrateKbps = Math.round((audioBytes * 8) / out.durationSeconds / 1000);
  } else if (out.sampleRate) {
    src.warn('The FLAC header does not give a total length, so there is no duration.');
  }
}
