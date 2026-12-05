/**
 * Decoders for Engine DJ `PerformanceData` blobs (cue points, loops, beat grid).
 *
 * Sources, cited per field below:
 *   [MX]  Mixxx wiki, "Engine library format" -
 *         https://github.com/mixxxdj/mixxx/wiki/Engine%20library%20format
 *   [LDJ] libdjinterop, src/djinterop/engine/v2/{quick_cues,loops,beat_data,
 *         track_data}_blob.cpp - https://github.com/xsco/libdjinterop
 *
 * Where the two disagree or are silent, it is said so. Nothing here has been
 * checked against a real Engine DJ library: the tests build blobs from these
 * descriptions, so they prove self-consistency with the sources, not that the
 * sources are right.
 *
 * Every decoder bounds itself by the bytes present and throws only `BlobError`,
 * which callers catch: a bad blob costs one track its cues, never the library.
 */

import type { TrackCue, TrackTempo } from '@/types/rekordbox';

export class BlobError extends Error {}

/** Nothing legitimate inflates past this. */
const MAX_BLOB_BYTES = 8 * 1024 * 1024;
/** Engine has 8 hot cue / loop slots [MX]. A count far above that is damage. */
const MAX_SLOTS = 64;

/**
 * Qt `qUncompress`: a 4-byte big-endian uncompressed length, then a zlib stream
 * [MX: "uint32 giving the uncompressed length ... Qt qCompress"]. Uses the
 * browser's `DecompressionStream('deflate')`, which is zlib-wrapped deflate.
 */
export async function qUncompress(blob: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new BlobError('this browser has no DecompressionStream');
  }
  if (blob.length < 6) throw new BlobError('compressed blob is too short');
  const expected = new DataView(blob.buffer, blob.byteOffset, 4).getUint32(0, false);
  if (expected > MAX_BLOB_BYTES) throw new BlobError('compressed blob claims an implausible size');
  const ds = new DecompressionStream('deflate');
  const writer = ds.writable.getWriter();
  const reader = ds.readable.getReader();
  // Written and read concurrently: awaiting the write first can deadlock once
  // the output backs up.
  const writing = writer.write(blob.slice(4)).then(() => writer.close());
  writing.catch(() => {});
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > expected || total > MAX_BLOB_BYTES) throw new BlobError('blob inflates past its stated length');
      chunks.push(value);
    }
  } catch (err) {
    reader.cancel().catch(() => {});
    if (err instanceof BlobError) throw err;
    throw new BlobError('blob is not valid zlib data');
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

/** Bounds-checked cursor: every read throws `BlobError` instead of running off the end. */
class Cursor {
  private v: DataView;
  pos = 0;
  constructor(private b: Uint8Array) {
    this.v = new DataView(b.buffer, b.byteOffset, b.length);
  }
  get left() {
    return this.b.length - this.pos;
  }
  private need(n: number) {
    if (this.left < n) throw new BlobError('blob ends early');
  }
  u8(): number {
    this.need(1);
    return this.b[this.pos++];
  }
  f64(le: boolean): number {
    this.need(8);
    const x = this.v.getFloat64(this.pos, le);
    this.pos += 8;
    return x;
  }
  i64(le: boolean): number {
    this.need(8);
    const x = Number(this.v.getBigInt64(this.pos, le));
    this.pos += 8;
    return x;
  }
  i32(le: boolean): number {
    this.need(4);
    const x = this.v.getInt32(this.pos, le);
    this.pos += 4;
    return x;
  }
  text(n: number): string {
    this.need(n);
    const s = new TextDecoder('utf-8').decode(this.b.subarray(this.pos, this.pos + n));
    this.pos += n;
    return s;
  }
}

export interface EngineSlot {
  /** 0-based slot, 0 = hot cue A. */
  slot: number;
  label: string;
  startSamples: number;
  /** Loops only. */
  endSamples?: number;
  rgb: [number, number, number];
}

/**
 * Decoded `quickCues` (already inflated): the 8 hot cue slots.
 *
 * - int64 slot count, big-endian [LDJ quick_cues_blob.cpp `decode_int64_be`];
 *   [MX] says uint64, "always 8".
 * - per slot: u8 label length, label bytes (no terminator), f64 BIG-endian
 *   sample offset (-1 when unset), then A,R,G,B bytes [LDJ; MX agrees on order
 *   and that alpha is always 255]. [MX] does not state the doubles' endianness
 *   for this blob; [LDJ] says big-endian, and an Engine DJ community thread
 *   about "hotcues parsing using the libdjinterop format" agrees.
 * - after the slots: main cue (f64), an override byte, a default main cue (f64),
 *   then unknown extra bytes. NOT read: the main cue has no documented mapping
 *   to a rekordbox cue.
 */
export function decodeQuickCues(bytes: Uint8Array): EngineSlot[] {
  const c = new Cursor(bytes);
  const count = c.i64(false);
  if (count < 0 || count > MAX_SLOTS) throw new BlobError('implausible hot cue count');
  const out: EngineSlot[] = [];
  for (let i = 0; i < count; i++) {
    const len = c.u8();
    const label = c.text(len);
    const pos = c.f64(false);
    c.u8(); // alpha
    const r = c.u8();
    const g = c.u8();
    const b = c.u8();
    if (Number.isFinite(pos) && pos >= 0) out.push({ slot: i, label, startSamples: pos, rgb: [r, g, b] });
  }
  return out;
}

/**
 * Decoded `loops` (NOT compressed [MX, LDJ: "loops are not compressed"]).
 *
 * - int64 slot count, LITTLE-endian [LDJ loops_blob.cpp]; [MX]: a count byte
 *   (always 8) plus 7 zero bytes, which is the same thing.
 * - per slot: u8 label length, label, f64 start and f64 end (little-endian,
 *   unlike quickCues), u8 start-set, u8 end-set, A,R,G,B [LDJ, MX].
 */
export function decodeLoops(bytes: Uint8Array): EngineSlot[] {
  const c = new Cursor(bytes);
  const count = c.i64(true);
  if (count < 0 || count > MAX_SLOTS) throw new BlobError('implausible loop count');
  const out: EngineSlot[] = [];
  for (let i = 0; i < count; i++) {
    const len = c.u8();
    const label = c.text(len);
    const start = c.f64(true);
    const end = c.f64(true);
    const startSet = c.u8();
    const endSet = c.u8();
    c.u8(); // alpha
    const r = c.u8();
    const g = c.u8();
    const b = c.u8();
    if (startSet && endSet && Number.isFinite(start) && Number.isFinite(end) && start >= 0 && end > start) {
      out.push({ slot: i, label, startSamples: start, endSamples: end, rgb: [r, g, b] });
    }
  }
  return out;
}

export interface EngineBeatMarker {
  sampleOffset: number;
  beatIndex: number;
}

/**
 * Decoded `beatData` (already inflated). Returns the *adjusted* grid, which is
 * the default grid when the DJ never moved it [MX]; null if the blob says no
 * grid is set.
 *
 * - f64 sample rate, f64 total samples (both big-endian), u8 "grid is set"
 *   [LDJ beat_data_blob.cpp; MX]. Then two grids, default then adjusted.
 * - grid: int64 marker count (big-endian), then 24-byte markers, all
 *   LITTLE-endian: f64 sample offset, int64 beat index, i32 beats-to-next, i32
 *   unknown [LDJ; MX agrees]. [MX]: first marker is beat -4, last is beat N+1.
 */
export function decodeBeatData(bytes: Uint8Array): { sampleRate: number; markers: EngineBeatMarker[] } | null {
  const c = new Cursor(bytes);
  const sampleRate = c.f64(false);
  c.f64(false); // total samples
  const isSet = c.u8();
  const readGrid = (): EngineBeatMarker[] => {
    const n = c.i64(false);
    if (n < 0 || n * 24 > c.left) throw new BlobError('beat grid is missing data');
    const markers: EngineBeatMarker[] = [];
    for (let i = 0; i < n; i++) {
      const sampleOffset = c.f64(true);
      const beatIndex = c.i64(true);
      c.i32(true);
      c.i32(true);
      markers.push({ sampleOffset, beatIndex });
    }
    return markers;
  };
  readGrid(); // the default grid is read only to get past it
  const adjusted = readGrid();
  if (!isSet) return null;
  return { sampleRate, markers: adjusted };
}

/**
 * Sample rate from `trackData` (already inflated): its first field, a big-endian
 * f64 [LDJ track_data_blob.cpp; MX "Sample rate, double, usually 44100"].
 */
export function decodeTrackDataSampleRate(bytes: Uint8Array): number {
  return new Cursor(bytes).f64(false);
}

export const validSampleRate = (r: number) => Number.isFinite(r) && r >= 8000 && r <= 384000;

/**
 * Turn beat markers into tempo points. Between two markers the tempo is
 * `60 * rate * beats / samples` [MX BPM formula]. A point is emitted at the start
 * of each segment; the first starts at the first beat that has index >= 0 and is
 * not before the start of the audio.
 *
 * INFERRED, not documented: that beat index 0 is beat 1 of a bar (so
 * `beatInBar = index mod 4 + 1`). [MX] says the first marker sits at beat -4,
 * which is consistent with that, but no source states it. If a grid lands a beat
 * off the bar line in rekordbox, this is why.
 */
export function beatGridFromMarkers(markers: EngineBeatMarker[], sampleRate: number): TrackTempo[] {
  if (!validSampleRate(sampleRate) || markers.length < 2) return [];
  const out: TrackTempo[] = [];
  const barBeat = (idx: number) => ((((idx % 4) + 4) % 4) + 1) as 1 | 2 | 3 | 4;
  for (let i = 0; i + 1 < markers.length; i++) {
    const a = markers[i];
    const b = markers[i + 1];
    const beats = b.beatIndex - a.beatIndex;
    const samples = b.sampleOffset - a.sampleOffset;
    if (!(beats > 0) || !(samples > 0) || !Number.isFinite(samples)) continue;
    const perBeat = samples / beats;
    const bpm = (60 * sampleRate) / perBeat;
    if (!(bpm >= 20 && bpm <= 400)) continue;
    let idx = a.beatIndex;
    let pos = a.sampleOffset;
    if (out.length === 0) {
      const skip = Math.max(idx < 0 ? -idx : 0, pos < 0 ? Math.ceil(-pos / perBeat) : 0);
      idx += skip;
      pos += skip * perBeat;
      if (idx >= b.beatIndex) continue;
    }
    out.push({ timeMs: (pos / sampleRate) * 1000, bpm, beatInBar: barBeat(idx) });
  }
  return out;
}

/** Slots to cues. Hot slot n is hot cue n+1; loops become memory loops. */
export function cuesFromSlots(hot: EngineSlot[], loops: EngineSlot[], sampleRate: number): TrackCue[] {
  const ms = (samples: number) => (samples / sampleRate) * 1000;
  const cues: TrackCue[] = [];
  for (const h of hot) {
    cues.push({
      kind: 'hot',
      hotCueNumber: h.slot + 1,
      timeMs: ms(h.startSamples),
      rgb: h.rgb,
      comment: h.label || undefined,
    });
  }
  // Engine keeps loops apart from hot cues, so they must not take a hot cue
  // number that a quick cue already holds: they become memory loops.
  for (const l of loops) {
    cues.push({
      kind: 'memory',
      timeMs: ms(l.startSamples),
      loopEndMs: ms(l.endSamples ?? l.startSamples),
      comment: l.label || undefined,
    });
  }
  return cues;
}
