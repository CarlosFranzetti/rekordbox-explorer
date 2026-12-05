import { describe, expect, it } from 'vitest';
import { readTags } from './index';
import {
  ALB, ART, CMT, DAY, GEN, NAM, Zeros, atom, blobOf, cat, ilstBytes, ilstFreeform, ilstText, meta, mp4Parts, mvhd, spy, stsdTrak,
  u16be, u32be,
} from './test-builders';

const FIVE_MB = 5 * 1024 * 1024;

function moov(opts: { codec?: 'mp4a' | 'alac'; items?: Uint8Array[]; mvhdVersion?: 0 | 1; seconds?: number; timescale?: number } = {}): Uint8Array {
  const ts = opts.timescale ?? 44100;
  const items = opts.items ?? [
    ilstText(NAM, 'Café Tacvba ★'),
    ilstText(ART, '日本語 Ñandú'),
    ilstText(ALB, 'Réveillon'),
    ilstText(GEN, 'Electronic'),
    ilstText(DAY, '2019-03-02T08:00:00Z'),
    ilstText(CMT, 'hola'),
    ilstBytes('tmpo', 21, u16be(128)),
    ilstBytes('trkn', 0, [0, 0, 0, 3, 0, 12, 0, 0]),
    ilstFreeform('initialkey', 'Am'),
    ilstFreeform('LABEL', 'Warp ☃'),
  ];
  return atom(
    'moov',
    mvhd(ts, Math.round((opts.seconds ?? 200) * ts), opts.mvhdVersion ?? 0),
    stsdTrak(opts.codec ?? 'mp4a'),
    atom('udta', meta(...items))
  );
}

describe('M4A / MP4', () => {
  it('reads ilst items, freeform atoms and mvhd', async () => {
    const tags = await readTags(blobOf(...mp4Parts({ moov: moov(), mdatBytes: 1000 })), 'a.m4a');
    expect(tags).toMatchObject({
      format: 'm4a',
      codec: 'aac',
      title: 'Café Tacvba ★',
      artist: '日本語 Ñandú',
      album: 'Réveillon',
      genre: 'Electronic',
      year: 2019,
      comment: 'hola',
      bpm: 128,
      trackNumber: 3,
      key: 'Am',
      label: 'Warp ☃',
      channels: 2,
      sampleRate: 44100,
    });
    expect(tags.bitsPerSample).toBeUndefined();
    expect(tags.durationSeconds).toBeCloseTo(200, 6);
    expect(tags.warnings).toEqual([]);
  });

  it('finds moov after a 5 MB mdat by seeking, without reading the audio', async () => {
    const blob = blobOf(...mp4Parts({ moov: moov({ seconds: 30 }), mdatBytes: FIVE_MB }));
    const s = spy(blob);
    const tags = await readTags(s.blob, 'x.m4a');
    expect(tags).toMatchObject({ format: 'm4a', title: 'Café Tacvba ★', key: 'Am' });
    expect(tags.durationSeconds).toBeCloseTo(30, 6);
    expect(tags.bitrateKbps).toBe(Math.round((FIVE_MB * 8) / 30 / 1000));
    expect(tags.bytesRead).toBe(s.total());
    expect(tags.bytesRead).toBeLessThan(64 * 1024);
    expect(s.bytesIn(100, FIVE_MB)).toBeLessThan(8 * 1024);
  });

  it('follows a 64-bit mdat size and handles moov first', async () => {
    const big = await readTags(blobOf(...mp4Parts({ moov: moov(), mdatBytes: FIVE_MB, bigMdat: true })));
    expect(big.title).toBe('Café Tacvba ★');
    const first = await readTags(blobOf(...mp4Parts({ moov: moov(), mdatBytes: FIVE_MB, moovFirst: true })));
    expect(first.title).toBe('Café Tacvba ★');
    expect(first.bitrateKbps).toBeGreaterThan(0);
  });

  it('reads a version 1 mvhd (64-bit duration)', async () => {
    const tags = await readTags(blobOf(...mp4Parts({ moov: moov({ mvhdVersion: 1, seconds: 3600, timescale: 48000 }), mdatBytes: 10 })));
    expect(tags.durationSeconds).toBeCloseTo(3600, 6);
  });

  it('reports Apple Lossless so the UI can say so', async () => {
    const tags = await readTags(blobOf(...mp4Parts({ moov: moov({ codec: 'alac' }), mdatBytes: 100 })));
    expect(tags.codec).toBe('alac');
    expect(tags.bitsPerSample).toBe(16);
    expect(tags.warnings.join(' ')).toMatch(/Apple Lossless/);
  });

  it('steps over a 4 MB covr item', async () => {
    const cover = 4 * 1024 * 1024;
    const covrHead = cat(u32be(8 + 16 + cover), 'covr', u32be(16 + cover), 'data', u32be(14), u32be(0));
    // Build the moov by hand so the cover can stay a symbolic run of zeros.
    const before = cat(
      mvhd(44100, 44100 * 10),
      stsdTrak('mp4a'),
    );
    const ilstItemsBefore = cat(ilstText(NAM, 'Before'));
    const ilstItemsAfter = cat(ilstText(ART, 'After'));
    const ilstLen = 8 + ilstItemsBefore.length + covrHead.length + cover + ilstItemsAfter.length;
    const metaLen = 8 + 4 + 32 + ilstLen;
    const udtaLen = 8 + metaLen;
    const moovLen = 8 + before.length + udtaLen;
    const head = cat(
      u32be(moovLen), 'moov', before,
      u32be(udtaLen), 'udta', u32be(metaLen), 'meta', u32be(0), atom('hdlr', new Array(24).fill(0)),
      u32be(ilstLen), 'ilst', ilstItemsBefore, covrHead
    );
    const blob = blobOf(...mp4Parts({ moov: new Uint8Array(0), mdatBytes: 100 }), head, new Zeros(cover), ilstItemsAfter);
    const s = spy(blob);
    const tags = await readTags(s.blob);
    expect(tags.title).toBe('Before');
    expect(tags.artist).toBe('After');
    expect(s.bytesIn(1000, 1000 + cover)).toBeLessThan(8 * 1024);
  });

  it('maps gnre and tolerates a QuickTime-style meta without version bytes', async () => {
    const qt = atom('meta', atom('hdlr', new Array(24).fill(0)), atom('ilst', ilstBytes('gnre', 0, u16be(19)), ilstText(NAM, 'QT')));
    const tags = await readTags(blobOf(...mp4Parts({ moov: atom('moov', mvhd(1000, 5000), atom('udta', qt)), mdatBytes: 10 })));
    expect(tags).toMatchObject({ genre: 'Techno', title: 'QT' });
    expect(tags.durationSeconds).toBe(5);
  });

  it('survives atoms with zero, tiny or absurd sizes', async () => {
    const ftyp = atom('ftyp', 'M4A ', u32be(0), 'M4A ');
    for (const bad of [cat(u32be(0xffffffff), 'moov', new Array(40).fill(1)), cat(u32be(3), 'free'), cat(u32be(1), 'moov', u32be(0xffffffff), u32be(0xffffffff))]) {
      const tags = await readTags(blobOf(ftyp, bad));
      expect(tags.format).toBe('m4a');
    }
    // A zero size means "to the end of the file".
    const toEnd = await readTags(blobOf(ftyp, cat(u32be(0), 'moov', mvhd(1000, 2000))));
    expect(toEnd.durationSeconds).toBe(2);
    const noMoov = await readTags(blobOf(ftyp, atom('mdat', new Array(10).fill(0))));
    expect(noMoov.warnings.join(' ')).toMatch(/No moov/);
  });

  it('survives truncation at every length', async () => {
    const whole = cat(...mp4Parts({ moov: moov(), mdatBytes: 50 }).map((p) => (p instanceof Zeros ? new Uint8Array(p.length) : (p as Uint8Array))));
    for (let n = 0; n < whole.length; n += 7) {
      const tags = await readTags(blobOf(whole.subarray(0, n)));
      expect(tags.bytesRead).toBeLessThanOrEqual(n);
    }
  });
});
