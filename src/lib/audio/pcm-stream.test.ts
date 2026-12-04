import { describe, it, expect } from 'vitest';
import {
  AiffError,
  WavError,
  decodePcmBuffer,
  decodePcmChunk,
  probePcm,
  probePcmBlob,
  PROBE_BYTES,
} from './pcm-stream';

const w4 = (v: DataView, o: number, s: string) => {
  for (let i = 0; i < 4; i++) v.setUint8(o + i, s.charCodeAt(i));
};

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** A chunk with an even-padded body. */
function chunk(id: string, body: Uint8Array, little: boolean): Uint8Array {
  const pad = body.length % 2;
  const out = new Uint8Array(8 + body.length + pad);
  const v = new DataView(out.buffer);
  w4(v, 0, id);
  v.setUint32(4, body.length, little);
  out.set(body, 8);
  return out;
}

function ext80(rate: number): Uint8Array {
  const b = new Uint8Array(10);
  const v = new DataView(b.buffer);
  let exp = 16383 + 31;
  let mant = rate;
  while (mant && !(mant & 0x80000000)) {
    mant = (mant << 1) >>> 0;
    exp -= 1;
  }
  v.setUint16(0, exp);
  v.setUint32(2, mant >>> 0);
  return b;
}

/** Deterministic sample for frame f, channel c, as a signed integer of the given depth. */
const sampleInt = (f: number, c: number, bits: number) => {
  const max = 2 ** (bits - 1);
  return ((f * 7919 + c * 104729) % (2 * max)) - max;
};

function packInt(v: DataView, at: number, value: number, bytes: number, little: boolean) {
  for (let i = 0; i < bytes; i++) {
    const shift = 8 * (little ? i : bytes - 1 - i);
    v.setUint8(at + i, Math.floor(value / 2 ** shift) & 0xff);
  }
}

interface Spec {
  bits: number;
  channels?: number;
  frames?: number;
  rate?: number;
  /** Bytes of junk chunk placed before the audio. */
  leading?: number;
  /** AIFC codec id, or WAV format tag. */
  compression?: string;
  float?: boolean;
  /** An odd-sized chunk (to exercise padding) before the audio. */
  oddChunk?: boolean;
}

function makeAiff(s: Spec): Uint8Array {
  const channels = s.channels ?? 2;
  const frames = s.frames ?? 50;
  const bytes = s.bits / 8;
  const little = s.compression === 'sowt';
  const comm = new Uint8Array(s.compression ? 24 : 18);
  const cv = new DataView(comm.buffer);
  cv.setUint16(0, channels);
  cv.setUint32(2, frames);
  cv.setUint16(6, s.bits);
  comm.set(ext80(s.rate ?? 44100), 8);
  if (s.compression) {
    w4(cv, 18, s.compression);
  }
  const pcm = new Uint8Array(8 + frames * channels * bytes);
  const pv = new DataView(pcm.buffer);
  for (let f = 0; f < frames; f++) {
    for (let c = 0; c < channels; c++) {
      const at = 8 + (f * channels + c) * bytes;
      if (s.float) pv.setFloat32(at, (sampleInt(f, c, 16) / 32768) * 0.5, false);
      else packInt(pv, at, sampleInt(f, c, s.bits), bytes, little);
    }
  }
  const parts = [new Uint8Array(12), chunk('COMM', comm, false)];
  if (s.leading) parts.push(chunk('ID3 ', new Uint8Array(s.leading), false));
  if (s.oddChunk) parts.push(chunk('ANNO', new Uint8Array(7), false));
  parts.push(chunk('SSND', pcm, false));
  const file = concat(parts);
  const v = new DataView(file.buffer);
  w4(v, 0, 'FORM');
  v.setUint32(4, file.length - 8);
  w4(v, 8, s.compression ? 'AIFC' : 'AIFF');
  return file;
}

function makeWav(s: Spec & { tag?: number; extensible?: boolean }): Uint8Array {
  const channels = s.channels ?? 2;
  const frames = s.frames ?? 50;
  const bytes = s.bits / 8;
  const tag = s.tag ?? (s.float ? 3 : 1);
  const fmt = new Uint8Array(s.extensible ? 40 : 16);
  const fv = new DataView(fmt.buffer);
  fv.setUint16(0, s.extensible ? 0xfffe : tag, true);
  fv.setUint16(2, channels, true);
  fv.setUint32(4, s.rate ?? 44100, true);
  fv.setUint32(8, (s.rate ?? 44100) * channels * bytes, true);
  fv.setUint16(12, channels * bytes, true);
  fv.setUint16(14, s.bits, true);
  if (s.extensible) {
    fv.setUint16(16, 22, true);
    fv.setUint16(18, s.bits, true);
    fv.setUint16(24, tag, true);
  }
  const pcm = new Uint8Array(frames * channels * bytes);
  const pv = new DataView(pcm.buffer);
  for (let f = 0; f < frames; f++) {
    for (let c = 0; c < channels; c++) {
      const at = (f * channels + c) * bytes;
      if (s.float) pv.setFloat32(at, (sampleInt(f, c, 16) / 32768) * 0.5, true);
      else if (s.bits === 8) pv.setUint8(at, sampleInt(f, c, 8) + 128);
      else packInt(pv, at, sampleInt(f, c, s.bits), bytes, true);
    }
  }
  const parts = [new Uint8Array(12), chunk('fmt ', fmt, true)];
  if (s.leading) parts.push(chunk('LIST', new Uint8Array(s.leading), true));
  if (s.oddChunk) parts.push(chunk('junk', new Uint8Array(7), true));
  parts.push(chunk('data', pcm, true));
  const file = concat(parts);
  const v = new DataView(file.buffer);
  w4(v, 0, 'RIFF');
  v.setUint32(4, file.length - 8, true);
  w4(v, 8, 'WAVE');
  return file;
}

/** Expected float for the deterministic signal. */
const expected = (f: number, c: number, bits: number, float = false) =>
  float ? Math.fround((sampleInt(f, c, 16) / 32768) * 0.5) : sampleInt(f, c, bits) / 2 ** (bits - 1);

describe('probePcm and decodePcmChunk', () => {
  for (const bits of [8, 16, 24, 32]) {
    it(`AIFF ${bits}-bit big-endian decodes exactly`, () => {
      const file = makeAiff({ bits });
      const layout = probePcm(file, file.length)!;
      expect(layout).toMatchObject({ container: 'aiff', bitsPerSample: bits, bigEndian: true, encoding: 'int', frames: 50 });
      const out = decodePcmChunk(file.subarray(layout.dataOffset), layout);
      for (let f = 0; f < 50; f++) for (let c = 0; c < 2; c++) expect(out[c][f]).toBeCloseTo(expected(f, c, bits), 6);
    });

    it(`WAV ${bits}-bit little-endian decodes exactly`, () => {
      const file = makeWav({ bits });
      const layout = probePcm(file, file.length)!;
      expect(layout).toMatchObject({
        container: 'wav',
        bitsPerSample: bits,
        bigEndian: false,
        encoding: bits === 8 ? 'uint8' : 'int',
      });
      const out = decodePcmChunk(file.subarray(layout.dataOffset), layout);
      for (let f = 0; f < 50; f++) for (let c = 0; c < 2; c++) expect(out[c][f]).toBeCloseTo(expected(f, c, bits), 6);
    });
  }

  it('AIFC sowt is little-endian', () => {
    const file = makeAiff({ bits: 16, compression: 'sowt' });
    const layout = probePcm(file, file.length)!;
    expect(layout.bigEndian).toBe(false);
    const out = decodePcmChunk(file.subarray(layout.dataOffset), layout);
    expect(out[1][3]).toBeCloseTo(expected(3, 1, 16), 6);
  });

  it('AIFF 8-bit is signed while WAV 8-bit is unsigned', () => {
    const a = makeAiff({ bits: 8, frames: 1, channels: 1 });
    const al = probePcm(a, a.length)!;
    a[al.dataOffset] = 0xff; // -1 signed
    expect(decodePcmChunk(a.subarray(al.dataOffset), al)[0][0]).toBeCloseTo(-1 / 128, 8);
    const w = makeWav({ bits: 8, frames: 1, channels: 1 });
    const wl = probePcm(w, w.length)!;
    w[wl.dataOffset] = 0xff; // 255 unsigned
    expect(decodePcmChunk(w.subarray(wl.dataOffset), wl)[0][0]).toBeCloseTo(127 / 128, 8);
    w[wl.dataOffset] = 128;
    expect(decodePcmChunk(w.subarray(wl.dataOffset), wl)[0][0]).toBe(0);
  });

  it('reads 32-bit float in both containers', () => {
    const a = makeAiff({ bits: 32, float: true, compression: 'fl32' });
    const al = probePcm(a, a.length)!;
    expect(al.encoding).toBe('float');
    expect(decodePcmChunk(a.subarray(al.dataOffset), al)[0][5]).toBeCloseTo(expected(5, 0, 32, true), 7);
    const w = makeWav({ bits: 32, float: true });
    const wl = probePcm(w, w.length)!;
    expect(wl.encoding).toBe('float');
    expect(decodePcmChunk(w.subarray(wl.dataOffset), wl)[1][9]).toBeCloseTo(expected(9, 1, 32, true), 7);
  });

  it('unwraps WAVE_FORMAT_EXTENSIBLE', () => {
    const w = makeWav({ bits: 24, extensible: true });
    const l = probePcm(w, w.length)!;
    expect(l.encoding).toBe('int');
    expect(decodePcmChunk(w.subarray(l.dataOffset), l)[0][7]).toBeCloseTo(expected(7, 0, 24), 6);
    const wf = makeWav({ bits: 32, float: true, extensible: true });
    expect(probePcm(wf, wf.length)!.encoding).toBe('float');
  });

  it('refuses compressed variants instead of returning noise', () => {
    const aifc = makeAiff({ bits: 16, compression: 'ima4' });
    expect(() => probePcm(aifc, aifc.length)).toThrow(AiffError);
    expect(() => probePcm(aifc, aifc.length)).toThrow(/track itself is fine/);
    const adpcm = makeWav({ bits: 16, tag: 0x11 });
    expect(() => probePcm(adpcm, adpcm.length)).toThrow(WavError);
  });

  it('returns null for anything that is not AIFF or WAV', () => {
    expect(probePcm(new Uint8Array(100), 100)).toBeNull();
    expect(probePcm(new Uint8Array(3), 3)).toBeNull();
  });

  it('computes duration from frames and rate', () => {
    const file = makeAiff({ bits: 16, frames: 4800, rate: 48000, channels: 1 });
    expect(probePcm(file, file.length)!.duration).toBeCloseTo(0.1, 10);
  });

  it('clamps a truncated file to the bytes present, never the header claim', () => {
    for (const make of [makeAiff, makeWav]) {
      const full = make({ bits: 16, frames: 100 });
      const cut = full.slice(0, full.length - 101); // not even frame aligned
      const layout = probePcm(cut, cut.length)!;
      expect(layout.dataOffset + layout.dataBytes).toBeLessThanOrEqual(cut.length);
      expect(layout.frames).toBe(Math.floor(layout.dataBytes / 4));
      expect(layout.frames).toBeLessThan(100);
      expect(layout.frames).toBeGreaterThan(0);
    }
  });

  it('skips an odd-sized chunk by its padded length', () => {
    for (const make of [makeAiff, makeWav]) {
      const file = make({ bits: 16, oddChunk: true });
      const l = probePcm(file, file.length)!;
      const out = decodePcmChunk(file.subarray(l.dataOffset), l);
      expect(out[0][4]).toBeCloseTo(expected(4, 0, 16), 6);
    }
  });
});

describe('probePcmBlob', () => {
  it('finds audio behind a leading chunk far larger than the first read', async () => {
    for (const make of [makeAiff, makeWav]) {
      const file = make({ bits: 24, leading: PROBE_BYTES * 3 + 1, oddChunk: true });
      // The head alone cannot reach the audio...
      expect(probePcm(file.subarray(0, PROBE_BYTES), file.length)).toBeNull();
      // ...but following the chunk list does.
      const layout = (await probePcmBlob(new Blob([file as BlobPart])))!;
      expect(layout.dataOffset).toBeGreaterThan(PROBE_BYTES * 3);
      const whole = probePcm(file, file.length)!;
      expect(layout).toEqual(whole);
    }
  });

  it('finds a COMM that follows the audio', async () => {
    const f = makeAiff({ bits: 16, frames: 20 });
    // Reorder so SSND precedes COMM.
    const v = new DataView(f.buffer);
    const commSize = v.getUint32(16);
    const comm = f.slice(12, 20 + commSize);
    const ssnd = f.slice(20 + commSize);
    const swapped = concat([f.slice(0, 12), ssnd, comm]);
    const layout = (await probePcmBlob(new Blob([swapped as BlobPart])))!;
    expect(layout.frames).toBe(20);
  });

  it('is null for a non-audio file', async () => {
    expect(await probePcmBlob(new Blob([new Uint8Array(500)]))).toBeNull();
  });
});

describe('chunked decoding', () => {
  it('slices on frame boundaries reproduce the whole-file decode exactly', () => {
    for (const make of [makeAiff, makeWav]) {
      for (const bits of [16, 24]) {
        const file = make({ bits, frames: 1003, channels: 2 });
        const layout = probePcm(file, file.length)!;
        const whole = decodePcmBuffer(file)!;
        const sizes = [1, 7, 128, 333];
        let frame = 0;
        let i = 0;
        const got = [new Float32Array(layout.frames), new Float32Array(layout.frames)];
        while (frame < layout.frames) {
          const n = Math.min(sizes[i++ % sizes.length], layout.frames - frame);
          const start = layout.dataOffset + frame * layout.frameBytes;
          const part = decodePcmChunk(file.subarray(start, start + n * layout.frameBytes), layout);
          got[0].set(part[0], frame);
          got[1].set(part[1], frame);
          frame += n;
        }
        expect(Array.from(got[0])).toEqual(Array.from(whole.channels[0]));
        expect(Array.from(got[1])).toEqual(Array.from(whole.channels[1]));
      }
    }
  });

  it('ignores a trailing partial frame', () => {
    const file = makeWav({ bits: 16, frames: 10 });
    const l = probePcm(file, file.length)!;
    const out = decodePcmChunk(file.subarray(l.dataOffset, l.dataOffset + 4 * 3 + 3), l);
    expect(out[0].length).toBe(3);
  });
});
