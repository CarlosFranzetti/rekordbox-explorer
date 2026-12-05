import { describe, it, expect } from 'vitest';
import { deflateSync } from 'node:zlib'; // tests only: shipped code uses DecompressionStream
import {
  qUncompress,
  decodeQuickCues,
  decodeLoops,
  decodeBeatData,
  decodeTrackDataSampleRate,
  beatGridFromMarkers,
  cuesFromSlots,
} from './engine-blobs';

/**
 * Blobs here are built by a deliberately independent writer, from the layouts in
 * the Mixxx wiki and libdjinterop. They prove the decoders agree with those
 * descriptions; they cannot prove the descriptions match Engine DJ's real files.
 */

const cat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};
const f64 = (x: number, le: boolean) => {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setFloat64(0, x, le);
  return b;
};
const i64 = (x: number, le: boolean) => {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigInt64(0, BigInt(x), le);
  return b;
};
const i32 = (x: number, le: boolean) => {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setInt32(0, x, le);
  return b;
};
const str = (s: string) => cat(Uint8Array.of(new TextEncoder().encode(s).length), new TextEncoder().encode(s));
const qCompress = (raw: Uint8Array) => {
  const prefix = new Uint8Array(4);
  new DataView(prefix.buffer).setUint32(0, raw.length, false);
  return cat(prefix, new Uint8Array(deflateSync(raw)));
};

const quickCues = (slots: ({ label: string; pos: number; rgb: [number, number, number] } | null)[]) =>
  cat(
    i64(slots.length, false),
    ...slots.map((s) =>
      s
        ? cat(str(s.label), f64(s.pos, false), Uint8Array.of(255, ...s.rgb))
        : cat(str(''), f64(-1, false), Uint8Array.of(255, 0, 0, 0)),
    ),
    // main cue, override flag, default main cue, as the sources describe
    f64(0, false),
    Uint8Array.of(0),
    f64(0, false),
  );

const loopsBlob = (slots: ({ label: string; start: number; end: number } | null)[]) =>
  cat(
    i64(slots.length, true),
    ...slots.map((s) =>
      s
        ? cat(str(s.label), f64(s.start, true), f64(s.end, true), Uint8Array.of(1, 1, 255, 10, 20, 30))
        : cat(str(''), f64(-1, true), f64(-1, true), Uint8Array.of(0, 0, 255, 0, 0, 0)),
    ),
  );

const marker = (offset: number, beat: number, toNext: number) =>
  cat(f64(offset, true), i64(beat, true), i32(toNext, true), i32(0, true));
const beatData = (rate: number, markers: Uint8Array[], isSet = 1) => {
  const grid = cat(i64(markers.length, false), ...markers);
  return cat(f64(rate, false), f64(441000, false), Uint8Array.of(isSet), grid, grid);
};

describe('qUncompress', () => {
  it('inflates a qCompress blob', async () => {
    const raw = new TextEncoder().encode('hello hello hello hello');
    expect(new TextDecoder().decode(await qUncompress(qCompress(raw)))).toBe('hello hello hello hello');
  });
  it('rejects garbage, a short blob, and a blob that inflates past its stated length', async () => {
    await expect(qUncompress(Uint8Array.of(0, 0, 0, 9, 1, 2, 3, 4, 5, 6))).rejects.toThrow();
    await expect(qUncompress(Uint8Array.of(1, 2))).rejects.toThrow();
    const lying = qCompress(new Uint8Array(1000));
    new DataView(lying.buffer).setUint32(0, 10, false);
    await expect(qUncompress(lying)).rejects.toThrow();
  });
  it('rejects an absurd claimed size without allocating it', async () => {
    const b = qCompress(new Uint8Array(10));
    new DataView(b.buffer).setUint32(0, 0xffffffff, false);
    await expect(qUncompress(b)).rejects.toThrow();
  });
});

describe('decodeQuickCues', () => {
  it('reads set slots, skips empty ones, keeps slot numbers and colours', () => {
    const slots = decodeQuickCues(
      quickCues([{ label: 'Intro', pos: 44100, rgb: [234, 197, 50] }, null, { label: 'Dröp', pos: 441000, rgb: [1, 2, 3] }, null, null, null, null, null]),
    );
    expect(slots).toEqual([
      { slot: 0, label: 'Intro', startSamples: 44100, rgb: [234, 197, 50] },
      { slot: 2, label: 'Dröp', startSamples: 441000, rgb: [1, 2, 3] },
    ]);
  });
  it('throws a catchable error on a truncated blob or an absurd count', () => {
    const full = quickCues([{ label: 'A', pos: 1, rgb: [1, 1, 1] }]);
    expect(() => decodeQuickCues(full.subarray(0, 12))).toThrow();
    expect(() => decodeQuickCues(i64(1e9, false))).toThrow();
    expect(() => decodeQuickCues(new Uint8Array(0))).toThrow();
  });
});

describe('decodeLoops', () => {
  it('reads little-endian loops and skips unset ones', () => {
    expect(decodeLoops(loopsBlob([{ label: 'L', start: 44100, end: 88200 }, null]))).toEqual([
      { slot: 0, label: 'L', startSamples: 44100, endSamples: 88200, rgb: [10, 20, 30] },
    ]);
  });
  it('ignores a loop whose end is not after its start, and survives truncation', () => {
    expect(decodeLoops(loopsBlob([{ label: '', start: 100, end: 50 }]))).toEqual([]);
    expect(() => decodeLoops(loopsBlob([{ label: 'x', start: 1, end: 2 }]).subarray(0, 14))).toThrow();
  });
});

describe('decodeBeatData and beatGridFromMarkers', () => {
  // 44100 Hz, 120 BPM: 22050 samples per beat. Markers at beat -4 and beat 244.
  const blob = beatData(44100, [marker(-4 * 22050 + 5000, -4, 248), marker(244 * 22050 + 5000, 244, 0)]);

  it('reads the adjusted grid', () => {
    const g = decodeBeatData(blob)!;
    expect(g.sampleRate).toBe(44100);
    expect(g.markers).toHaveLength(2);
    expect(g.markers[0].beatIndex).toBe(-4);
  });
  it('returns null when the grid is flagged unset', () => {
    expect(decodeBeatData(beatData(44100, [marker(0, 0, 1), marker(22050, 1, 0)], 0))).toBeNull();
  });
  it('rejects a marker count the bytes cannot hold', () => {
    const bad = cat(f64(44100, false), f64(1, false), Uint8Array.of(1), i64(1000, false));
    expect(() => decodeBeatData(bad)).toThrow();
  });
  it('derives bpm and starts at the first beat with index 0', () => {
    const g = decodeBeatData(blob)!;
    const grid = beatGridFromMarkers(g.markers, g.sampleRate);
    expect(grid).toHaveLength(1);
    expect(grid[0].bpm).toBeCloseTo(120, 6);
    expect(grid[0].timeMs).toBeCloseTo((5000 / 44100) * 1000, 6);
    expect(grid[0].beatInBar).toBe(1);
  });
  it('emits a point per segment for a tempo change and ignores nonsense segments', () => {
    const b = -88200 + 104 * 22050; // beat 100 at 120 bpm
    const g = beatGridFromMarkers(
      [
        { sampleOffset: -88200, beatIndex: -4 },
        { sampleOffset: b, beatIndex: 100 },
        { sampleOffset: b + 64 * 44100, beatIndex: 164 }, // 60 bpm from here
        { sampleOffset: 0, beatIndex: 0 }, // goes backwards: skipped
      ],
      44100,
    );
    expect(g.map((x) => Math.round(x.bpm))).toEqual([120, 60]);
    expect(g[1].timeMs).toBeCloseTo((b / 44100) * 1000, 6);
    expect(g[0].timeMs).toBeCloseTo(0, 6);
    expect(beatGridFromMarkers([], 44100)).toEqual([]);
    expect(beatGridFromMarkers([{ sampleOffset: 0, beatIndex: 0 }], 44100)).toEqual([]);
    expect(beatGridFromMarkers([{ sampleOffset: 0, beatIndex: 0 }, { sampleOffset: 10, beatIndex: 1 }], 44100)).toEqual([]);
  });
});

describe('trackData and cue conversion', () => {
  it('reads the sample rate from the first big-endian double', () => {
    expect(decodeTrackDataSampleRate(cat(f64(48000, false), i64(1, false)))).toBe(48000);
  });
  it('converts samples to milliseconds and makes loops memory loops', () => {
    const cues = cuesFromSlots(
      [{ slot: 2, label: 'Drop', startSamples: 44100, rgb: [1, 2, 3] }],
      [{ slot: 0, label: '', startSamples: 88200, endSamples: 132300, rgb: [0, 0, 0] }],
      44100,
    );
    expect(cues).toEqual([
      { kind: 'hot', hotCueNumber: 3, timeMs: 1000, rgb: [1, 2, 3], comment: 'Drop' },
      { kind: 'memory', timeMs: 2000, loopEndMs: 3000, comment: undefined },
    ]);
  });
});
