/**
 * AIFF / AIFF-C and WAV: both are a list of chunks. Chunk headers are 8 bytes,
 * so the whole file can be walked by seeking from header to header; the sample
 * data (tens of MB) is never touched. The metadata chunk is often AFTER it.
 *
 * `audio/pcm-stream.ts` walks the same containers for playback, but it stops at
 * the audio chunk and throws on compressed AIFF-C, and neither is what a tag
 * reader wants, so this walks on its own. The 80-bit float and RIFF/FORM
 * layouts are the same facts, restated.
 */
import { be16, be32, extended80, fourcc, le16, le32 } from './bin';
import { mergeMissing, readId3v2 } from './id3';
import { MAX_TAG_BYTES, Source } from './io';
import { cleanText, decode8, parseYear, parseTrackNumber } from './text';
import type { Fields } from './types';

/** A damaged file with endless tiny chunks must not spin. */
const MAX_CHUNKS = 512;

/** AIFF-C ids that mean "uncompressed"; anything else is a real codec. */
const AIFC_PLAIN = new Set(['NONE', 'sowt', 'twos', 'fl32', 'FL32', 'fl64', 'FL64', 'in24', 'in32', '42ni', '23ni']);

interface Chunk {
  id: string;
  /** Offset of the body. */
  body: number;
  /** Declared size, clamped to the bytes present. */
  size: number;
  declared: number;
  /** Offset of the next chunk header. */
  next: number;
}

/** Walk chunk headers; `visit` returns true to stop. Pure seeking: bodies are read only on request. */
async function walk(
  src: Source,
  first: number,
  le: boolean,
  visit: (c: Chunk) => Promise<boolean>
): Promise<void> {
  let pos = first;
  for (let n = 0; n < MAX_CHUNKS; n++) {
    const h = await src.peek(pos, 8, 4096);
    if (h.length < 8) return;
    const declared = le ? le32(h, 4) : be32(h, 4);
    const body = pos + 8;
    const size = Math.max(0, Math.min(declared, src.size - body));
    // Chunks are padded to an even length. The final chunk's pad byte may be
    // missing, which is why `next` is only used while it is inside the file.
    const next = body + declared + (declared & 1);
    if (!(await visit({ id: fourcc(h, 0), body, size, declared, next }))) return;
    if (declared > size || next <= pos || next >= src.size) return; // truncated, or no more room
    pos = next;
  }
  src.warn('Stopped walking chunks: the file has an implausible number of them.');
}

async function chunkText(src: Source, c: Chunk): Promise<string | undefined> {
  if (c.size > MAX_TAG_BYTES) {
    src.warn(`The ${c.id} chunk is larger than 1 MB and was skipped.`);
    return undefined;
  }
  return cleanText(decode8(await src.read(c.body, c.body + c.size)));
}

export async function readAiff(src: Source, out: Fields): Promise<void> {
  let frames = 0;
  let frameBytes = 0;
  let ssnd: { body: number; size: number } | null = null;
  const fallback: Fields = {};
  let id3Seen = false;

  await walk(src, 12, false, async (c) => {
    if (c.id === 'COMM') {
      const b = await src.read(c.body, c.body + Math.min(c.size, 64));
      if (b.length >= 18) {
        out.channels = be16(b, 0);
        frames = be32(b, 2);
        out.bitsPerSample = be16(b, 6);
        out.sampleRate = Math.round(extended80(b, 8));
        frameBytes = out.channels * Math.ceil(out.bitsPerSample / 8);
        if (b.length >= 22) {
          const comp = fourcc(b, 18);
          if (!AIFC_PLAIN.has(comp)) {
            out.codec = comp;
            src.warn(`This AIFF-C file is compressed (${comp}).`);
          }
        }
      } else src.warn('The AIFF COMM chunk is too short to read.');
    } else if (c.id === 'SSND') {
      ssnd = { body: c.body, size: c.size };
    } else if ((c.id === 'ID3 ' || c.id === 'id3 ') && !id3Seen) {
      id3Seen = true;
      const tag = await readId3v2(src, c.body, c.body + c.size);
      if (tag) mergeMissing(out, tag.fields);
    } else if (c.id === 'NAME') fallback.title = await chunkText(src, c);
    else if (c.id === 'AUTH') fallback.artist = await chunkText(src, c);
    else if (c.id === 'ANNO') fallback.comment = await chunkText(src, c);
    return true;
  });
  mergeMissing(out, fallback);

  if (out.sampleRate && out.sampleRate > 0 && frames > 0 && frameBytes > 0) {
    // The header claims `frames`; a rescued file may hold fewer. Believe the bytes.
    const s = ssnd as { body: number; size: number } | null;
    if (s) {
      const present = Math.max(0, s.size - 8); // 8 = offset + blockSize fields
      const avail = Math.floor(present / frameBytes);
      if (avail < frames) {
        src.warn('The file is shorter than its header says; the duration covers only what is present.');
        frames = avail;
      }
    }
    out.durationSeconds = frames / out.sampleRate;
    if (!out.codec && out.bitsPerSample) out.bitrateKbps = Math.round((out.sampleRate * frameBytes * 8) / 1000);
  } else if (out.sampleRate === 0) {
    src.warn('The AIFF header gives no usable sample rate.');
  }
}

export async function readWav(src: Source, out: Fields, head: Uint8Array): Promise<void> {
  if (fourcc(head, 0) !== 'RIFF') {
    src.warn('RF64/BW64 files are not supported, so their duration and tags were not read.');
    return;
  }
  let byteRate = 0;
  let dataBytes: number | null = null;
  let id3Seen = false;
  const fallback: Fields = {};

  await walk(src, 12, true, async (c) => {
    if (c.id === 'fmt ') {
      const b = await src.read(c.body, c.body + Math.min(c.size, 40));
      if (b.length >= 16) {
        out.channels = le16(b, 2);
        out.sampleRate = le32(b, 4);
        byteRate = le32(b, 8);
        out.bitsPerSample = le16(b, 14);
        const tag = le16(b, 0);
        if (tag !== 1 && tag !== 3 && tag !== 0xfffe) out.codec = `wav-0x${tag.toString(16)}`;
      } else src.warn('The WAV fmt chunk is too short to read.');
    } else if (c.id === 'data') {
      // Streamed WAVs declare 0 or 0xFFFFFFFF; `size` is already clamped to the file.
      dataBytes = c.size;
    } else if (c.id === 'LIST') {
      if (c.size > MAX_TAG_BYTES) src.warn('A WAV LIST chunk is larger than 1 MB and was skipped.');
      else {
        const b = await src.read(c.body, c.body + c.size);
        if (fourcc(b, 0) === 'INFO') parseInfo(b, fallback);
      }
    } else if ((c.id === 'id3 ' || c.id === 'ID3 ') && !id3Seen) {
      id3Seen = true;
      const tag = await readId3v2(src, c.body, c.body + c.size);
      if (tag) mergeMissing(out, tag.fields);
    }
    return true;
  });
  mergeMissing(out, fallback);

  if (dataBytes !== null && out.channels && out.bitsPerSample && out.sampleRate) {
    const bytesPerSecond = byteRate > 0 ? byteRate : out.sampleRate * out.channels * Math.ceil(out.bitsPerSample / 8);
    if (bytesPerSecond > 0) {
      out.durationSeconds = dataBytes / bytesPerSecond;
      if (!out.codec) out.bitrateKbps = Math.round((bytesPerSecond * 8) / 1000);
    }
  } else if (out.sampleRate === undefined) {
    src.warn('The WAV file has no fmt chunk, so there is no duration.');
  }
}

/** RIFF INFO sub-chunks: INAM IART IPRD IGNR ICRD ITRK ICMT IPUB. */
function parseInfo(b: Uint8Array, into: Fields): void {
  let pos = 4;
  for (let n = 0; n < 256 && pos + 8 <= b.length; n++) {
    const id = fourcc(b, pos);
    const size = le32(b, pos + 4);
    const body = pos + 8;
    const end = Math.min(body + size, b.length);
    const text = cleanText(decode8(b.subarray(body, end)));
    if (text) {
      if (id === 'INAM') into.title ??= text;
      else if (id === 'IART') into.artist ??= text;
      else if (id === 'IPRD') into.album ??= text;
      else if (id === 'IGNR') into.genre ??= text;
      else if (id === 'ICRD') into.year ??= parseYear(text);
      else if (id === 'ITRK') into.trackNumber ??= parseTrackNumber(text);
      else if (id === 'ICMT') into.comment ??= text;
      else if (id === 'IPUB') into.label ??= text;
    }
    pos = body + size + (size & 1);
  }
}
