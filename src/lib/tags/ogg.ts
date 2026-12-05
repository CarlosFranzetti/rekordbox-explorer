/**
 * Ogg Vorbis / Opus. Page 1 holds the identification header, the following
 * packet the comments. Duration is the last page's granule position, found in
 * the final few KB; if no complete page header is there it is left undefined.
 */
import { be32, le32, le64 } from './bin';
import { MAX_TAG_BYTES, Source } from './io';
import { parseVorbisComments } from './vorbis';
import type { Fields } from './types';

const MAX_PAGES = 32;
const TAIL_SMALL = 4 * 1024;
const TAIL_LARGE = 24 * 1024;

export function looksLikeOgg(head: Uint8Array): boolean {
  return head.length >= 4 && head[0] === 0x4f && head[1] === 0x67 && head[2] === 0x67 && head[3] === 0x53;
}

interface Page {
  /** Offset of the page after this one. */
  next: number;
  granule: number;
  /** Lacing values, giving the segment lengths. */
  lacing: Uint8Array;
  bodyStart: number;
}

async function readPage(src: Source, pos: number): Promise<Page | null> {
  const h = await src.peek(pos, 27 + 255, 4096);
  if (h.length < 27 || !looksLikeOgg(h)) return null;
  const nseg = h[26];
  if (h.length < 27 + nseg) return null;
  const lacing = h.slice(27, 27 + nseg);
  let bodyLen = 0;
  for (const l of lacing) bodyLen += l;
  const bodyStart = pos + 27 + nseg;
  return { next: bodyStart + bodyLen, granule: le64(h, 6), lacing, bodyStart };
}

export async function readOgg(src: Source, out: Fields): Promise<void> {
  const first = await readPage(src, 0);
  if (!first) {
    src.warn('The Ogg file has no readable first page.');
    return;
  }
  const id = await src.read(first.bodyStart, Math.min(first.next, first.bodyStart + 64));
  let granuleRate = 0;
  let preSkip = 0;
  let commentOffset = 0;
  if (id[0] === 0x01 && String.fromCharCode(...id.subarray(1, 7)) === 'vorbis') {
    out.codec = 'vorbis';
    out.channels = id[11];
    out.sampleRate = le32(id, 12);
    const nominal = le32(id, 20) | 0;
    if (nominal > 0) out.bitrateKbps = Math.round(nominal / 1000);
    granuleRate = out.sampleRate;
    commentOffset = 7; // "\x03vorbis"
  } else if (String.fromCharCode(...id.subarray(0, 8)) === 'OpusHead') {
    out.codec = 'opus';
    out.channels = id[9];
    preSkip = id[10] | (id[11] << 8);
    out.sampleRate = le32(id, 12); // the original rate; Opus itself always decodes at 48 kHz
    granuleRate = 48000;
    commentOffset = 8; // "OpusTags"
  } else {
    src.warn('This Ogg stream is neither Vorbis nor Opus, so only its container was recognised.');
    return;
  }

  // Gather the comment packet, which may span pages. Capped: an embedded cover
  // can make it megabytes, and everything after the cap is lost with a warning.
  const parts: Uint8Array[] = [];
  let have = 0;
  let pos = first.next;
  let complete = false;
  for (let n = 0; n < MAX_PAGES && !complete; n++) {
    const page = await readPage(src, pos);
    if (!page) break;
    const room = MAX_TAG_BYTES - have;
    // The packet ends at the first lacing value below 255; later bytes on this
    // page belong to the next packet (for Vorbis, the big setup header).
    let packetLen = 0;
    for (const l of page.lacing) {
      packetLen += l;
      if (l < 255) {
        complete = true;
        break;
      }
    }
    const body = await src.read(page.bodyStart, page.bodyStart + Math.min(packetLen, room));
    parts.push(body);
    have += body.length;
    if (have >= MAX_TAG_BYTES && !complete) {
      src.warn('The Ogg comment header is larger than 1 MB; tags after that point were not read.');
      break;
    }
    pos = page.next;
  }
  if (parts.length > 0) {
    const all = new Uint8Array(have);
    let o = 0;
    for (const p of parts) {
      all.set(p, o);
      o += p.length;
    }
    const magicOk = commentOffset === 7 ? all[0] === 0x03 : String.fromCharCode(...all.subarray(0, 8)) === 'OpusTags';
    if (magicOk) parseVorbisComments(all, commentOffset, out);
    else src.warn('The Ogg comment header was not where expected.');
  }

  // Last page: find the final "OggS" in the tail and read its granule position.
  // Pages are mostly a few KB, so try a small tail first and widen once.
  if (src.size > first.next) {
    let granule = -1;
    for (const tailBytes of [TAIL_SMALL, TAIL_LARGE]) {
      const tail = await src.read(Math.max(0, src.size - tailBytes), src.size);
      for (let i = tail.length - 27; i >= 0; i--) {
        if (tail[i] === 0x4f && tail[i + 1] === 0x67 && tail[i + 2] === 0x67 && tail[i + 3] === 0x53 && tail[i + 4] === 0) {
          // 0xFFFFFFFF in both halves means "no granule position on this page".
          if (be32(tail, i + 6) !== 0xffffffff || be32(tail, i + 10) !== 0xffffffff) granule = le64(tail, i + 6);
          break;
        }
      }
      if (granule > 0 || tailBytes >= src.size) break;
    }
    if (granule > 0 && granuleRate > 0) {
      out.durationSeconds = Math.max(0, granule - preSkip) / granuleRate;
      if (!out.bitrateKbps && out.durationSeconds > 0) out.bitrateKbps = Math.round((src.size * 8) / out.durationSeconds / 1000);
    }
  }
  if (out.durationSeconds === undefined) src.warn('The duration of this Ogg file could not be determined.');
}
