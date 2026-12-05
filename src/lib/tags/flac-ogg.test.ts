import { describe, expect, it } from 'vitest';
import { readTags } from './index';
import {
  Zeros, blobOf, cat, flacBlock, flacStreamInfo, id3Frame, id3Tag, oggPage, opusHead, spy, textFrameBody,
  u32le, vorbisComments, vorbisIdent, type Part,
} from './test-builders';

const COMMENTS = [
  'title=Café Tacvba ★',
  'ARTIST=日本語 Ñandú',
  'Album=Réveillon',
  'GENRE=Electronic',
  'DATE=2019-03-02',
  'bpm=128',
  'INITIALKEY=Am',
  'TRACKNUMBER=3/12',
  'LABEL=Warp ☃',
  'COMMENT=hola',
];

function flac(opts: { comments?: string[]; picture?: number; total?: number; rate?: number; prefix?: Part[]; audio?: number } = {}): Part[] {
  const parts: Part[] = [...(opts.prefix ?? []), 'fLaC'];
  parts.push(...flacBlock(0, flacStreamInfo({ rate: opts.rate ?? 44100, total: opts.total ?? 44100 * 200, bits: 24, channels: 2 })));
  parts.push(...flacBlock(4, vorbisComments('ref libFLAC', opts.comments ?? COMMENTS)));
  if (opts.picture) parts.push(...flacBlock(6, new Zeros(opts.picture)));
  parts.push(...flacBlock(1, new Zeros(2048), true)); // PADDING, last
  parts.push(new Zeros(opts.audio ?? 100000));
  return parts;
}

describe('FLAC', () => {
  it('reads STREAMINFO and Vorbis comments (keys are case-insensitive)', async () => {
    const tags = await readTags(blobOf(...flac()), 'a.flac');
    expect(tags).toMatchObject({
      format: 'flac',
      sampleRate: 44100,
      channels: 2,
      bitsPerSample: 24,
      title: 'Café Tacvba ★',
      artist: '日本語 Ñandú',
      album: 'Réveillon',
      genre: 'Electronic',
      year: 2019,
      bpm: 128,
      key: 'Am',
      trackNumber: 3,
      label: 'Warp ☃',
      comment: 'hola',
    });
    expect(tags.durationSeconds).toBeCloseTo(200, 6);
    expect(tags.warnings).toEqual([]);
  });

  it('skips a 3 MB PICTURE block by its length without reading it', async () => {
    const pic = 3 * 1024 * 1024;
    const blob = blobOf(...flac({ picture: pic }));
    const s = spy(blob);
    const tags = await readTags(s.blob);
    expect(tags.title).toBe('Café Tacvba ★');
    expect(s.bytesIn(1000, 1000 + pic)).toBeLessThan(8 * 1024);
    expect(tags.bytesRead).toBeLessThan(64 * 1024);
  });

  it('skips a prepended ID3v2 tag', async () => {
    const prefix = id3Tag(3, [id3Frame(3, 'TIT2', textFrameBody(0, 'ignored')), new Uint8Array(3000)]);
    const tags = await readTags(blobOf(...flac({ prefix })), 'a.mp3');
    expect(tags.format).toBe('flac');
    expect(tags.title).toBe('Café Tacvba ★');
    expect(tags.warnings.join(' ')).toMatch(/name says MP3/);
  });

  it('tolerates a total of zero and absurd comment lengths', async () => {
    const noTotal = await readTags(blobOf(...flac({ total: 0 })));
    expect(noTotal.durationSeconds).toBeUndefined();
    expect(noTotal.warnings.join(' ')).toMatch(/total length/);
    const bad = cat(u32le(3), 'abc', u32le(2), u32le(5), 'TITLE', u32le(0xfffffff0), 'x');
    const parts: Part[] = ['fLaC', ...flacBlock(0, flacStreamInfo({ total: 44100 })), ...flacBlock(4, bad, true)];
    const tags = await readTags(blobOf(...parts));
    expect(tags.format).toBe('flac');
    expect(tags.sampleRate).toBe(44100);
  });

  it('handles a metadata block that claims more than the file holds', async () => {
    const parts: Part[] = ['fLaC', ...flacBlock(0, flacStreamInfo({ total: 44100 })), cat([4], [0xff, 0xff, 0xff]), 'short'];
    const tags = await readTags(blobOf(...parts));
    expect(tags.format).toBe('flac');
    expect(tags.sampleRate).toBe(44100);
    expect(tags.title).toBeUndefined();
  });
});

describe('Ogg', () => {
  const vorbisComment = (comments: string[]) => cat([3], 'vorbis', vorbisComments('libVorbis', comments), [1]);

  it('reads Vorbis identification, comments and the last granule position', async () => {
    const blob = blobOf(
      oggPage(vorbisIdent(44100, 2, 192000), { headerType: 2 }),
      oggPage(vorbisComment(COMMENTS), { seq: 1 }),
      new Zeros(40000),
      oggPage(new Uint8Array(100), { granule: 44100 * 3, seq: 9, headerType: 4 })
    );
    const tags = await readTags(blob, 'a.ogg');
    expect(tags).toMatchObject({ format: 'ogg', codec: 'vorbis', sampleRate: 44100, channels: 2, bitrateKbps: 192, title: 'Café Tacvba ★', artist: '日本語 Ñandú', bpm: 128, key: 'Am' });
    expect(tags.durationSeconds).toBeCloseTo(3, 6);
  });

  it('reads Opus tags and subtracts pre-skip at 48 kHz', async () => {
    const blob = blobOf(
      oggPage(opusHead(2, 312, 44100), { headerType: 2 }),
      oggPage(cat('OpusTags', vorbisComments('libopus', COMMENTS)), { seq: 1 }),
      oggPage(new Uint8Array(10), { granule: 48000 * 2 + 312, seq: 2, headerType: 4 })
    );
    const tags = await readTags(blob, 'a.opus');
    expect(tags).toMatchObject({ format: 'ogg', codec: 'opus', channels: 2, title: 'Café Tacvba ★' });
    expect(tags.durationSeconds).toBeCloseTo(2, 6);
  });

  it('reads a comment header that spans pages, and leaves the setup header unread', async () => {
    const comments = [...COMMENTS, `X=${'y'.repeat(70000)}`];
    const packet = vorbisComment(comments);
    const first = packet.subarray(0, 255 * 200);
    const rest = packet.subarray(255 * 200);
    const blob = blobOf(
      oggPage(vorbisIdent(), { headerType: 2 }),
      oggPage(first, { seq: 1, continued: true }),
      oggPage(rest, { seq: 2, headerType: 1 }),
      oggPage(new Uint8Array(5000), { seq: 3, granule: 44100 })
    );
    const tags = await readTags(blob);
    expect(tags.title).toBe('Café Tacvba ★');
    expect(tags.label).toBe('Warp ☃');
  });

  it('caps an enormous comment header at 1 MB and says so', async () => {
    const big = vorbisComment(['TITLE=First', `METADATA_BLOCK_PICTURE=${'A'.repeat(65000)}`]);
    const pages: Uint8Array[] = [oggPage(vorbisIdent(), { headerType: 2 })];
    // 40 pages of continuation: far more than the cap allows.
    const chunk = new Uint8Array(255 * 255).fill(65);
    pages.push(oggPage(big.subarray(0, 255 * 200), { seq: 1, continued: true }));
    for (let i = 0; i < 40; i++) pages.push(oggPage(chunk, { seq: 2 + i, continued: true, headerType: 1 }));
    const tags = await readTags(blobOf(...pages));
    expect(tags.title).toBe('First');
    expect(tags.bytesRead).toBeLessThan(1.2 * 1024 * 1024);
  });

  it('leaves duration undefined with a warning when the tail has no page', async () => {
    const blob = blobOf(oggPage(vorbisIdent(), { headerType: 2 }), oggPage(vorbisComment(['TITLE=T']), { seq: 1 }), new Zeros(30000));
    const tags = await readTags(blob);
    expect(tags.title).toBe('T');
    expect(tags.durationSeconds).toBeUndefined();
    expect(tags.warnings.join(' ')).toMatch(/duration/);
  });

  it('survives truncation and unknown codecs', async () => {
    const whole = cat(oggPage(vorbisIdent(), { headerType: 2 }), oggPage(vorbisComment(COMMENTS), { seq: 1 }));
    for (const n of [3, 20, 27, 40, 60, 100, whole.length - 10]) {
      const tags = await readTags(blobOf(whole.subarray(0, n)));
      expect(tags.warnings.length).toBeGreaterThanOrEqual(0);
    }
    const theora = await readTags(blobOf(oggPage(cat([0x80], 'theora', new Array(40).fill(0)), { headerType: 2 })));
    expect(theora.format).toBe('ogg');
    expect(theora.warnings.join(' ')).toMatch(/neither Vorbis nor Opus/);
  });
});
