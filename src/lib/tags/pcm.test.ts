import { describe, expect, it } from 'vitest';
import { readTags } from './index';
import {
  Zeros, aiffParts, blobOf, cat, commBody, ext80, id3Frame, id3Tag, iffChunk, riffInfo, spy, textFrameBody, u32be, u32le,
  wavParts, type Enc, type Part,
} from './test-builders';

const FIVE_MB = 5 * 1024 * 1024;

function tagBytes(frames: Uint8Array[], version: 3 | 4 = 3): Uint8Array {
  return cat(...id3Tag(version, frames).map((p) => (p instanceof Zeros ? new Uint8Array(p.length) : (p as Uint8Array))));
}
const id3Chunk = (frames: Uint8Array[], version: 3 | 4 = 3, id = 'ID3 ', le = false) => iffChunk(id, tagBytes(frames, version), le);

describe('AIFF', () => {
  it('reads the technical fields from COMM, including an 80-bit sample rate', async () => {
    for (const rate of [44100, 48000, 96000, 22050]) {
      const tags = await readTags(blobOf(...aiffParts({ ssndBytes: rate * 4 * 3, rate })), 'a.aif');
      expect(tags).toMatchObject({ format: 'aiff', sampleRate: rate, channels: 2, bitsPerSample: 16, bitrateKbps: Math.round((rate * 4 * 8) / 1000) });
      expect(tags.durationSeconds).toBeCloseTo(3, 6);
    }
    expect(ext80(44100).length).toBe(10);
  });

  it('finds the ID3 chunk after a 5 MB SSND without reading the audio', async () => {
    for (const enc of [0, 1, 2, 3] as Enc[]) {
      const text = enc === 0 ? 'Café' : 'Café 日本語 ★';
      const id3 = id3Chunk([
        id3Frame(3, 'TIT2', textFrameBody(enc, text)),
        id3Frame(3, 'TPE1', textFrameBody(enc, `Artist ${text}`)),
        id3Frame(3, 'TBPM', textFrameBody(enc, '126')),
        id3Frame(3, 'TKEY', textFrameBody(enc, '5A')),
        id3Frame(3, 'COMM', commBody(enc, '', `c ${text}`)),
      ]);
      const blob = blobOf(...aiffParts({ ssndBytes: FIVE_MB, after: [id3] }));
      const s = spy(blob);
      const tags = await readTags(s.blob, 'x.aiff');
      expect(tags).toMatchObject({ format: 'aiff', title: text, artist: `Artist ${text}`, bpm: 126, key: '5A', comment: `c ${text}` });
      expect(tags.durationSeconds).toBeCloseTo(FIVE_MB / 4 / 44100, 6);
      expect(tags.bytesRead).toBe(s.total());
      expect(tags.bytesRead).toBeLessThan(64 * 1024);
      expect(s.bytesIn(100, blob.size - 5000)).toBeLessThan(16 * 1024);
    }
  });

  it('falls back to NAME and AUTH, and pads odd-length chunks', async () => {
    // "Odd" has 3 bytes so a pad byte follows; reading the next header from the wrong place would lose COMM.
    const tags = await readTags(blobOf(...aiffParts({ ssndBytes: 44100 * 4, before: [iffChunk('NAME', 'Odd'), iffChunk('AUTH', 'Me!!'), iffChunk('ANNO', 'x')] })));
    expect(tags).toMatchObject({ title: 'Odd', artist: 'Me!!', comment: 'x', sampleRate: 44100 });
    expect(tags.durationSeconds).toBeCloseTo(1, 6);
  });

  it('prefers ID3 over NAME', async () => {
    const tags = await readTags(
      blobOf(...aiffParts({ ssndBytes: 4000, before: [iffChunk('NAME', 'Old')], after: [id3Chunk([id3Frame(3, 'TIT2', textFrameBody(3, 'New ★'))], 4, 'id3 ')] }))
    );
    expect(tags.title).toBe('New ★');
  });

  it('reports a compressed AIFF-C codec', async () => {
    const tags = await readTags(blobOf(...aiffParts({ ssndBytes: 4000, compression: 'ima4' })));
    expect(tags.format).toBe('aiff');
    expect(tags.codec).toBe('ima4');
    expect(tags.bitrateKbps).toBeUndefined();
    expect(tags.warnings.join(' ')).toMatch(/compressed/);
    const plain = await readTags(blobOf(...aiffParts({ ssndBytes: 4000, compression: 'sowt' })));
    expect(plain.codec).toBeUndefined();
  });

  it('clamps the duration to the audio actually present', async () => {
    // Header claims a 10-minute track; the file holds one second of it.
    const parts = aiffParts({ ssndBytes: 44100 * 4, frames: 44100 * 600 });
    const tags = await readTags(blobOf(...parts));
    expect(tags.durationSeconds).toBeCloseTo(1, 6);
  });

  it('copes with a file cut off inside SSND', async () => {
    const whole = blobOf(...aiffParts({ ssndBytes: 44100 * 4 * 2 }));
    const cut = whole.slice(0, 96 + 8 + 44100 * 4);
    const tags = await readTags(cut);
    expect(tags.format).toBe('aiff');
    expect(tags.durationSeconds).toBeLessThanOrEqual(1.01);
    expect(tags.durationSeconds).toBeGreaterThan(0.9);
  });

  it('survives zero-size and absurd chunk sizes', async () => {
    const zero = cat('JUNK', u32be(0));
    const absurd = cat('JUNK', u32be(0xffffffff));
    const a = await readTags(blobOf(...aiffParts({ ssndBytes: 400, before: [zero, zero, zero] })));
    expect(a.sampleRate).toBe(44100);
    const b = await readTags(blobOf(...aiffParts({ ssndBytes: 400, before: [absurd] })));
    expect(b.format).toBe('aiff');
    expect(b.sampleRate).toBeUndefined(); // COMM sits behind the lying chunk, which ends the walk
    const c = await readTags(blobOf(...aiffParts({ ssndBytes: 400, after: [absurd] })));
    expect(c.sampleRate).toBe(44100);
  });

  it('survives a short COMM and a zero sample rate', async () => {
    const short = await readTags(blobOf(cat('FORM', u32be(30), 'AIFF', iffChunk('COMM', [0, 2, 0]))));
    expect(short.format).toBe('aiff');
    expect(short.warnings.join(' ')).toMatch(/COMM/);
    const zeroRate = await readTags(blobOf(cat('FORM', u32be(40), 'AIFF', iffChunk('COMM', cat([0, 2], u32be(100), [0, 16], new Array(10).fill(0))))));
    expect(zeroRate.durationSeconds).toBeUndefined();
  });

  it('stops walking at an implausible number of tiny chunks', async () => {
    const tiny = cat('JUNK', u32be(0));
    const many = new Uint8Array(tiny.length * 5000);
    for (let i = 0; i < 5000; i++) many.set(tiny, i * tiny.length);
    const tags = await readTags(blobOf(cat('FORM', u32be(many.length + 4), 'AIFF'), many));
    expect(tags.format).toBe('aiff');
    expect(tags.warnings.join(' ')).toMatch(/implausible number/);
  });
});

describe('WAV', () => {
  it('reads fmt and data sizes', async () => {
    const tags = await readTags(blobOf(...wavParts({ dataBytes: 48000 * 6 * 2, channels: 2, bits: 24, rate: 48000 })), 'a.wav');
    expect(tags).toMatchObject({ format: 'wav', sampleRate: 48000, channels: 2, bitsPerSample: 24, bitrateKbps: 2304 });
    expect(tags.durationSeconds).toBeCloseTo(2, 6);
  });

  it('reads LIST/INFO with non-ASCII text', async () => {
    const info = riffInfo({ INAM: 'Café Tacvba', IART: '日本語 Ñ', IPRD: 'Réveillon', IGNR: 'Electronic', ICRD: '2019-03-02', ITRK: '4', ICMT: 'hola' });
    const tags = await readTags(blobOf(...wavParts({ dataBytes: 8000, before: [info] })));
    expect(tags).toMatchObject({ title: 'Café Tacvba', artist: '日本語 Ñ', album: 'Réveillon', genre: 'Electronic', year: 2019, trackNumber: 4, comment: 'hola' });
  });

  it('reads an id3 chunk after a 5 MB data chunk without reading the audio', async () => {
    for (const id of ['id3 ', 'ID3 ']) {
      const chunk = id3Chunk([id3Frame(4, 'TIT2', textFrameBody(1, 'Café ★')), id3Frame(4, 'TBPM', textFrameBody(3, '140'))], 4, id, true);
      const blob = blobOf(...wavParts({ dataBytes: FIVE_MB, after: [chunk] }));
      const s = spy(blob);
      const tags = await readTags(s.blob, 'x.wav');
      expect(tags).toMatchObject({ format: 'wav', title: 'Café ★', bpm: 140 });
      expect(tags.durationSeconds).toBeCloseTo(FIVE_MB / (44100 * 4), 6);
      expect(tags.bytesRead).toBeLessThan(64 * 1024);
    }
  });

  it('finds INFO before or after the data chunk', async () => {
    const info = riffInfo({ INAM: 'After' });
    const tags = await readTags(blobOf(...wavParts({ dataBytes: 6000, after: [info] })));
    expect(tags.title).toBe('After');
  });

  it('clamps a streaming data size (0xFFFFFFFF) to the bytes present', async () => {
    const tags = await readTags(blobOf(...wavParts({ dataBytes: 44100 * 4 * 3, dataSizeField: 0xffffffff })));
    expect(tags.durationSeconds).toBeCloseTo(3, 6);
  });

  it('says RF64 is out of scope instead of guessing', async () => {
    const tags = await readTags(blobOf(...wavParts({ dataBytes: 4000, riff: 'RF64' })));
    expect(tags.format).toBe('wav');
    expect(tags.durationSeconds).toBeUndefined();
    expect(tags.warnings.join(' ')).toMatch(/RF64/);
  });

  it('survives truncation, zero-size chunks and a missing fmt chunk', async () => {
    const whole = blobOf(...wavParts({ dataBytes: 8000, before: [riffInfo({ INAM: 'Cut' })] }));
    const cut = await readTags(whole.slice(0, 60));
    expect(cut.format).toBe('wav');
    const noFmt = await readTags(blobOf(cat('RIFF', u32le(20), 'WAVE', 'data', u32le(0), 'JUNK', u32le(0))));
    expect(noFmt.format).toBe('wav');
    expect(noFmt.durationSeconds).toBeUndefined();
    expect(noFmt.warnings.join(' ')).toMatch(/fmt/);
  });

  it('flags a non-PCM format tag as a codec', async () => {
    const parts: Part[] = wavParts({ dataBytes: 4000 });
    const fmt = parts[1] as Uint8Array;
    fmt[8] = 0x55; // MP3-in-WAV
    const tags = await readTags(blobOf(...parts));
    expect(tags.codec).toBe('wav-0x55');
    expect(tags.bitrateKbps).toBeUndefined();
  });
});
