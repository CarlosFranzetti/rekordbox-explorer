import { describe, expect, it } from 'vitest';
import { readRange, readTags } from './index';
import {
  Zeros, aiffParts, blobOf, cat, flacBlock, flacStreamInfo, id3Frame, id3Tag, mp4Parts, mpegFrames, mvhd, atom, oggPage,
  riffInfo, iffChunk, textFrameBody, vorbisComments, vorbisIdent, wavParts, ilstText, meta, NAM, stsdTrak,
} from './test-builders';

function flat(parts: unknown[]): Uint8Array {
  return cat(...parts.map((p) => (p instanceof Zeros ? new Uint8Array(p.length) : (p as Uint8Array))));
}

/** One small valid file of every format, flattened. */
const SAMPLES: Record<string, Uint8Array> = {
  mp3: flat([...id3Tag(3, [id3Frame(3, 'TIT2', textFrameBody(3, 'Café'))]), mpegFrames(30, {}, { xing: { frames: 30 } })]),
  aiff: flat(aiffParts({ ssndBytes: 4000, before: [iffChunk('NAME', 'Caf\u00e9')] })),
  wav: flat(wavParts({ dataBytes: 4000, before: [riffInfo({ INAM: 'Café' })] })),
  flac: flat(['fLaC', ...flacBlock(0, flacStreamInfo({ total: 44100 })), ...flacBlock(4, vorbisComments('v', ['TITLE=Café']), true), new Zeros(500)]),
  m4a: flat(mp4Parts({ moov: atom('moov', mvhd(1000, 5000), stsdTrak('mp4a'), atom('udta', meta(ilstText(NAM, 'Café')))), mdatBytes: 300 })),
  ogg: flat([oggPage(vorbisIdent(), { headerType: 2 }), oggPage(cat([3], 'vorbis', vorbisComments('v', ['TITLE=Café']), [1]), { seq: 1 }), oggPage(new Uint8Array(50), { seq: 2, granule: 44100 })]),
};

/** A deterministic noise generator, so a failure can be reproduced. */
function noise(n: number, seed: number): Uint8Array {
  const out = new Uint8Array(n);
  let x = seed >>> 0 || 1;
  for (let i = 0; i < n; i++) {
    x ^= x << 13; x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5; x >>>= 0;
    out[i] = x & 0xff;
  }
  return out;
}

describe('damaged and hostile input', () => {
  it('returns unknown for empty and tiny files', async () => {
    for (const n of [0, 1, 3, 11, 12, 27]) {
      const tags = await readTags(blobOf(new Uint8Array(n)), 'a.mp3');
      expect(tags.format === 'unknown' || tags.format === 'mp3').toBe(true);
      expect(Array.isArray(tags.warnings)).toBe(true);
    }
    const empty = await readTags(blobOf(new Uint8Array(0)));
    expect(empty).toMatchObject({ format: 'unknown', bytesRead: 0 });
    expect(empty.warnings.length).toBeGreaterThan(0);
  });

  it('finishes 1 MB of noise quickly and calls it unknown', async () => {
    const t0 = performance.now();
    const tags = await readTags(blobOf(noise(1024 * 1024, 7)), 'song.mp3');
    expect(performance.now() - t0).toBeLessThan(1500);
    expect(tags.bytesRead).toBeLessThan(200 * 1024);
    expect(tags.format).toBe('unknown');
  });

  it('survives noise behind every format signature', async () => {
    const t0 = performance.now();
    for (const [name, sample] of Object.entries(SAMPLES)) {
      for (const keep of [4, 12, 40]) {
        const body = cat(sample.subarray(0, Math.min(keep, sample.length)), noise(100_000, keep + name.length));
        const tags = await readTags(blobOf(body), `x.${name}`);
        expect(tags.bytesRead).toBeLessThan(300 * 1024);
      }
    }
    expect(performance.now() - t0).toBeLessThan(5000);
  });

  it('never throws on any truncation of any format', async () => {
    for (const [name, sample] of Object.entries(SAMPLES)) {
      for (let n = 0; n <= sample.length; n += n < 200 ? 1 : 37) {
        const tags = await readTags(blobOf(sample.subarray(0, n)), `x.${name}`);
        expect(tags.bytesRead).toBeLessThanOrEqual(n);
        expect(tags.warnings).toBeInstanceOf(Array);
      }
    }
  });

  it('never throws when single bytes are corrupted', async () => {
    for (const [name, sample] of Object.entries(SAMPLES)) {
      const rnd = noise(400, name.length);
      for (let i = 0; i < Math.min(200, sample.length); i++) {
        const copy = sample.slice();
        copy[i] = rnd[i];
        const tags = await readTags(blobOf(copy), `x.${name}`);
        expect(typeof tags.format).toBe('string');
      }
    }
  });

  it('turns a read error into a warning instead of throwing', async () => {
    const real = blobOf(SAMPLES.mp3);
    const broken = {
      size: real.size,
      slice() {
        throw new Error('device unplugged');
      },
    } as unknown as Blob;
    const tags = await readTags(broken, 'x.mp3');
    expect(tags.format).toBe('unknown');
    expect(tags.bytesRead).toBe(0);
    expect(tags.warnings.length).toBeGreaterThan(0);
  });

  it('keeps what it has when a read fails part-way', async () => {
    const real = blobOf(SAMPLES.aiff);
    let calls = 0;
    const flaky = {
      size: real.size,
      slice(a?: number, b?: number) {
        if (++calls > 2) throw new Error('read failed');
        return real.slice(a, b);
      },
    } as unknown as Blob;
    const tags = await readTags(flaky);
    expect(tags.format).toBe('aiff');
  });

  it('reports bytesRead as exactly what was requested from the blob', async () => {
    const calls: number[] = [];
    const real = blobOf(...aiffParts({ ssndBytes: 1_000_000, after: [] }));
    const counting = {
      size: real.size,
      slice(a = 0, b = real.size) {
        calls.push(Math.min(b, real.size) - a);
        return real.slice(a, b);
      },
    } as unknown as Blob;
    const tags = await readTags(counting);
    expect(tags.bytesRead).toBe(calls.reduce((x, y) => x + y, 0));
  });

  it('exposes readRange for callers that want the same FileReader path', async () => {
    const bytes = await readRange(blobOf([1, 2, 3, 4, 5]), 1, 4);
    expect(Array.from(bytes)).toEqual([2, 3, 4]);
    expect((await readRange(blobOf([1, 2]), 5, 9)).length).toBe(0);
  });
});
