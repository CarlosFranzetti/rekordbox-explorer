import { describe, expect, it } from 'vitest';
import { readTags } from './index';
import {
  Zeros, blobOf, bytesOf, cat, commBody, id3Frame, id3Tag, id3v1, mpegFrame, mpegFrames, spy, syncsafe,
  textFrameBody, txxxBody, unsync, u32be, type Enc,
} from './test-builders';

const AUDIO = mpegFrames(40);
const NON_LATIN = '日本語 ★ Ñandú';

function mp3(version: 2 | 3 | 4, frames: Uint8Array[], extra: { audio?: Uint8Array; tail?: Uint8Array; flags?: number } = {}) {
  return blobOf(...id3Tag(version, frames, { flags: extra.flags }), extra.audio ?? AUDIO, extra.tail ?? []);
}

describe('MP3 / ID3v2', () => {
  for (const version of [3, 4] as const) {
    for (const enc of [0, 1, 2, 3] as Enc[]) {
      it(`reads v2.${version} text in encoding ${enc}`, async () => {
        const text = enc === 0 ? 'Café Tacvba' : `Café ${NON_LATIN}`;
        const f = (id: string, s: string) => id3Frame(version, id, textFrameBody(enc, s));
        const tags = await readTags(
          mp3(version, [
            f('TIT2', text),
            f('TPE1', `Artist ${text}`),
            f('TALB', `Album ${text}`),
            f('TCON', '(17)'),
            f(version === 4 ? 'TDRC' : 'TYER', version === 4 ? '2019-03-02' : '2019'),
            f('TBPM', '128'),
            f('TKEY', 'Am'),
            f('TRCK', '3/12'),
            f('TPUB', `Label ${text}`),
            id3Frame(version, 'COMM', commBody(enc, '', `Note ${text}`)),
          ]),
          'x.mp3'
        );
        expect(tags).toMatchObject({
          format: 'mp3',
          title: text,
          artist: `Artist ${text}`,
          album: `Album ${text}`,
          genre: 'Rock',
          year: 2019,
          bpm: 128,
          key: 'Am',
          trackNumber: 3,
          label: `Label ${text}`,
          comment: `Note ${text}`,
          sampleRate: 44100,
          channels: 2,
          bitrateKbps: 128,
        });
      });
    }
  }

  it('reads ID3v2.2 three-letter frames', async () => {
    const tags = await readTags(
      mp3(2, [
        id3Frame(2, 'TT2', textFrameBody(1, NON_LATIN)),
        id3Frame(2, 'TP1', textFrameBody(0, 'Café')),
        id3Frame(2, 'TAL', textFrameBody(0, 'Alb')),
        id3Frame(2, 'TCO', textFrameBody(0, '(9)')),
        id3Frame(2, 'TYE', textFrameBody(0, '1999')),
        id3Frame(2, 'TBP', textFrameBody(0, '174')),
        id3Frame(2, 'TRK', textFrameBody(0, '7')),
        id3Frame(2, 'COM', commBody(0, '', 'hello')),
        id3Frame(2, 'PIC', cat([0], 'PNG', [3, 0], new Array(500).fill(7))),
      ])
    );
    expect(tags).toMatchObject({ title: NON_LATIN, artist: 'Café', album: 'Alb', genre: 'Metal', year: 1999, bpm: 174, trackNumber: 7, comment: 'hello' });
  });

  it('uses syncsafe sizes for v2.4 frames longer than 127 bytes, and plain sizes for v2.3', async () => {
    const long = 'x'.repeat(300);
    for (const v of [3, 4] as const) {
      const tags = await readTags(mp3(v, [id3Frame(v, 'TIT2', textFrameBody(0, long)), id3Frame(v, 'TPE1', textFrameBody(0, 'After'))]));
      expect(tags.title).toBe(long);
      expect(tags.artist).toBe('After');
    }
  });

  it('splits v2.4 multi-value text on NUL and joins the values', async () => {
    const body = cat([3], 'Alpha', [0], 'Beta');
    const tags = await readTags(mp3(4, [id3Frame(4, 'TPE1', body), id3Frame(4, 'TCON', cat([3], '(17)', [0], 'Techno'))]));
    expect(tags.artist).toBe('Alpha; Beta');
    expect(tags.genre).toBe('Rock; Techno');
  });

  it('undoes per-frame unsynchronisation in v2.4', async () => {
    // U+00FF is the byte FF in Latin-1; followed by a NUL byte (the terminator) it needs stuffing.
    const raw = textFrameBody(0, 'aÿbÿ');
    expect(Array.from(unsync(raw))).toContain(0);
    const tags = await readTags(mp3(4, [id3Frame(4, 'TIT2', unsync(raw), [0, 0x02])]));
    expect(tags.title).toBe('aÿbÿ');
  });

  it('undoes whole-tag unsynchronisation in v2.3', async () => {
    const frames = cat(id3Frame(3, 'TIT2', textFrameBody(0, 'aÿàb')), id3Frame(3, 'TPE1', textFrameBody(0, 'Z')));
    const body = unsync(frames);
    expect(body.length).toBeGreaterThan(frames.length);
    const tags = await readTags(blobOf(cat('ID3', [3, 0, 0x80], syncsafe(body.length), body), AUDIO));
    expect(tags.title).toBe('aÿàb');
    expect(tags.artist).toBe('Z');
  });

  it('skips the extended header', async () => {
    const ext = cat(u32be(6), [0, 0], u32be(0)); // v2.3: size 6, flags, padding size
    const frame = id3Frame(3, 'TIT2', textFrameBody(0, 'Ext'));
    const body = cat(ext, frame);
    const tags = await readTags(blobOf(cat('ID3', [3, 0, 0x40], syncsafe(body.length), body), AUDIO));
    expect(tags.title).toBe('Ext');
  });

  it('resolves genre references in all the usual forms', async () => {
    const g = async (s: string) => (await readTags(mp3(3, [id3Frame(3, 'TCON', textFrameBody(0, s))]))).genre;
    expect(await g('(17)')).toBe('Rock');
    expect(await g('(52)(53)')).toBe('Electronic; Pop-Folk');
    expect(await g('(4)Eurodisco')).toBe('Eurodisco');
    expect(await g('(RX)')).toBe('Remix');
    expect(await g('Deep House')).toBe('Deep House');
  });

  it('ignores iTunes comment frames and takes the real comment', async () => {
    const tags = await readTags(
      mp3(3, [
        id3Frame(3, 'COMM', commBody(0, 'iTunNORM', ' 000001 000002')),
        id3Frame(3, 'COMM', commBody(0, '', 'Peak time')),
      ])
    );
    expect(tags.comment).toBe('Peak time');
  });

  it('reads key and label from TXXX when the standard frames are absent', async () => {
    const tags = await readTags(mp3(3, [id3Frame(3, 'TXXX', txxxBody(3, 'INITIALKEY', '8A')), id3Frame(3, 'TXXX', txxxBody(0, 'LABEL', 'Warp'))]));
    expect(tags).toMatchObject({ key: '8A', label: 'Warp' });
  });

  it('never reads a 5 MB cover picture', async () => {
    const cover = 5 * 1024 * 1024;
    const first = id3Frame(3, 'TIT2', textFrameBody(3, 'Before cover ★'));
    // APIC body: encoding, MIME + NUL, picture type, description NUL, then 5 MB of image.
    const header = cat('APIC', u32be(cover + 13), [0, 0], [0], 'image/png', [0, 3, 0]);
    const last = id3Frame(3, 'TPE1', textFrameBody(3, 'After cover Ñ'));
    const blob = blobOf(...id3Tag(3, [first, header, new Zeros(cover), last]), AUDIO);
    const s = spy(blob);
    const coverStart = 10 + first.length + header.length;
    const tags = await readTags(s.blob, 'cover.mp3');
    expect(tags.title).toBe('Before cover ★');
    expect(tags.artist).toBe('After cover Ñ');
    expect(tags.bpm).toBeUndefined();
    // Windows are a few KB, so a sliver of the cover can ride along with the header read; the other 5 MB cannot.
    expect(s.bytesIn(coverStart, coverStart + cover)).toBeLessThan(8 * 1024);
    expect(tags.bytesRead).toBe(s.total());
    expect(tags.bytesRead).toBeLessThan(64 * 1024);
  });

  it('reports an absurd declared tag size without throwing', async () => {
    const tags = await readTags(blobOf(cat('ID3', [3, 0, 0], syncsafe(0x0fffffff), id3Frame(3, 'TIT2', textFrameBody(0, 'Hi'))), AUDIO));
    expect(tags.title).toBe('Hi');
    expect(tags.warnings.join(' ')).toMatch(/declares/);
    expect(tags.bytesRead).toBeLessThan(200 * 1024);
  });

  it('survives a frame whose size is absurd', async () => {
    const bad = cat('TIT2', u32be(0xffffffff), [0, 0], [0], 'x');
    const tags = await readTags(blobOf(...id3Tag(3, [bad, id3Frame(3, 'TPE1', textFrameBody(0, 'Lost'))]), AUDIO));
    expect(tags.format).toBe('mp3');
    expect(tags.title).toBeUndefined();
    expect(tags.warnings.join(' ')).toMatch(/TIT2/);
  });

  it('survives zero-length frames and a zero-sized tag', async () => {
    const empties = Array.from({ length: 50 }, () => id3Frame(3, 'TIT2', new Uint8Array(0)));
    const tags = await readTags(blobOf(...id3Tag(3, [...empties, id3Frame(3, 'TPE1', textFrameBody(0, 'Found'))]), AUDIO));
    expect(tags.artist).toBe('Found');
    const none = await readTags(blobOf(cat('ID3', [3, 0, 0], syncsafe(0)), AUDIO));
    expect(none.format).toBe('mp3');
    expect(none.durationSeconds).toBeGreaterThan(0);
  });

  it('ignores a damaged syncsafe size', async () => {
    const tags = await readTags(blobOf(cat('ID3', [3, 0, 0, 0xff, 0xff, 0xff, 0xff]), AUDIO), 'x.mp3');
    expect(tags.format).toBe('mp3');
    expect(tags.warnings.join(' ')).toMatch(/size field/);
  });

  it('handles a tag cut off mid-frame', async () => {
    const parts = id3Tag(3, [id3Frame(3, 'TIT2', textFrameBody(0, 'Whole')), id3Frame(3, 'TPE1', textFrameBody(0, 'Truncated artist'))]);
    const full = cat(...(parts.filter((p) => !(p instanceof Zeros)) as Uint8Array[]));
    const tags = await readTags(blobOf(full.subarray(0, full.length - 8)));
    expect(tags.title).toBe('Whole');
    expect(tags.artist).toBeUndefined();
    expect(tags.warnings.length).toBeGreaterThan(0);
  });
});

describe('MP3 duration and ID3v1', () => {
  it('uses a Xing header for duration and does not call it an estimate', async () => {
    const audio = mpegFrames(100, {}, { xing: { frames: 1000, bytes: 417000 } });
    const tags = await readTags(blobOf(audio), 'x.mp3');
    expect(tags.durationSeconds).toBeCloseTo((1000 * 1152) / 44100, 3);
    expect(tags.warnings.join(' ')).not.toMatch(/estimate/);
    expect(tags.bitrateKbps).toBe(Math.round((417000 * 8) / tags.durationSeconds! / 1000));
  });

  it('uses an Info header, a mono Xing offset, and VBRI', async () => {
    const info = await readTags(blobOf(mpegFrames(10, {}, { xing: { frames: 500, tag: 'Info' } })));
    expect(info.durationSeconds).toBeCloseTo((500 * 1152) / 44100, 3);
    const mono = await readTags(blobOf(mpegFrames(10, { mono: true }, { xing: { frames: 200 } })));
    expect(mono.channels).toBe(1);
    expect(mono.durationSeconds).toBeCloseTo((200 * 1152) / 44100, 3);
    const vbri = await readTags(blobOf(mpegFrames(10, {}, { vbri: { frames: 300, bytes: 120000 } })));
    expect(vbri.durationSeconds).toBeCloseTo((300 * 1152) / 44100, 3);
  });

  it('estimates from the first frame when there is no VBR header, and says so', async () => {
    const tags = await readTags(blobOf(mpegFrames(100)));
    // 100 frames x 417 bytes at 128 kbit/s
    expect(tags.durationSeconds).toBeCloseTo((100 * 417 * 8) / 128000, 3);
    expect(tags.warnings.join(' ')).toMatch(/estimate/);
  });

  it('reads ID3v1 and v1.1, and excludes the tag from the estimate', async () => {
    const v1 = id3v1({ title: 'Café', artist: 'Old', album: 'Disc', year: '1994', comment: 'c', track: 5, genre: 17 });
    const tags = await readTags(blobOf(mpegFrames(100), v1));
    expect(tags).toMatchObject({ title: 'Café', artist: 'Old', album: 'Disc', year: 1994, comment: 'c', trackNumber: 5, genre: 'Rock' });
    expect(tags.durationSeconds).toBeCloseTo((100 * 417 * 8) / 128000, 3);
    expect(tags.bytesRead).toBeLessThan(20 * 1024);
  });

  it('lets ID3v2 win and uses ID3v1 only to fill gaps', async () => {
    const tags = await readTags(
      blobOf(...id3Tag(3, [id3Frame(3, 'TIT2', textFrameBody(0, 'New'))]), mpegFrames(30), id3v1({ title: 'Old', artist: 'Gap fill', genre: 255 }))
    );
    expect(tags.title).toBe('New');
    expect(tags.artist).toBe('Gap fill');
    expect(tags.genre).toBeUndefined();
  });

  it('finds the first frame after padding that is outside the tag', async () => {
    const tags = await readTags(blobOf(...id3Tag(3, [id3Frame(3, 'TIT2', textFrameBody(0, 'Pad'))]), new Zeros(2000), mpegFrames(30)));
    expect(tags.title).toBe('Pad');
    expect(tags.sampleRate).toBe(44100);
  });

  it('says so when no frame is found', async () => {
    const tags = await readTags(blobOf(...id3Tag(3, [id3Frame(3, 'TIT2', textFrameBody(0, 'Only tag'))]), new Zeros(100)));
    expect(tags.format).toBe('mp3');
    expect(tags.title).toBe('Only tag');
    expect(tags.durationSeconds).toBeUndefined();
    expect(tags.warnings.join(' ')).toMatch(/No MPEG audio frame/);
  });
});

describe('format sniffing', () => {
  it('trusts the contents over a .mp3 extension', async () => {
    const wav = blobOf(...(await import('./test-builders')).wavParts({ dataBytes: 44100 * 4 * 2, rate: 44100 }));
    const tags = await readTags(wav, 'Track 01.mp3');
    expect(tags.format).toBe('wav');
    expect(tags.durationSeconds).toBeCloseTo(2, 3);
    expect(tags.warnings.join(' ')).toMatch(/name says MP3/);
  });

  it('does not warn when the name and contents agree', async () => {
    const tags = await readTags(
      mp3(3, [id3Frame(3, 'TIT2', textFrameBody(0, 'T'))], { audio: mpegFrames(20, {}, { xing: { frames: 20 } }) }),
      'a.MP3'
    );
    expect(tags.warnings).toEqual([]);
  });

  it('reads frames even without ID3 and without a name', async () => {
    const tags = await readTags(blobOf(mpegFrames(20)));
    expect(tags.format).toBe('mp3');
    expect(tags.bitrateKbps).toBe(128);
  });

  it('keeps the unknown format for text posing as audio', async () => {
    const tags = await readTags(blobOf(bytesOf('this is a readme, not a song'.repeat(10))), 'song.mp3');
    expect(tags.format).toBe('unknown');
    expect(tags.warnings.length).toBeGreaterThan(0);
  });
});

describe('mpegFrame fixture', () => {
  it('has the length of a 128 kbit/s 44.1 kHz frame', () => {
    expect(mpegFrame().length).toBe(417);
  });
});
