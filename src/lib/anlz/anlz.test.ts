import { describe, expect, it } from 'vitest';
import { mergeAnlz, parseAnlz } from './anlz';

// ---- Independent fixture builder: written from the spec's byte tables, sharing no code with the parser.

const be32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const be16 = (n: number) => [(n >>> 8) & 255, n & 255];
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
const utf16 = (s: string) => [...s].flatMap((c) => be16(c.charCodeAt(0)));

/** A section: fourcc, header length, total length, then header-rest + payload. */
function section(tag: string, headerRest: number[], payload: number[]) {
  const lenHeader = 12 + headerRest.length;
  return [...ascii(tag), ...be32(lenHeader), ...be32(lenHeader + payload.length), ...headerRest, ...payload];
}

function file(...sections: number[][]) {
  const body = sections.flat();
  return new Uint8Array([...ascii('PMAI'), ...be32(28), ...be32(28 + body.length), ...new Array(16).fill(0), ...body]);
}

const ppth = (p: string) => {
  const text = [...utf16(p), 0, 0];
  return section('PPTH', be32(text.length), text);
};

const pqtz = (beats: [number, number, number][]) =>
  section('PQTZ', [...be32(0), ...be32(0x80000), ...be32(beats.length)], beats.flatMap(([n, t, ms]) => [...be16(n), ...be16(t), ...be32(ms)]));

interface RawCue { hot?: number; loop?: boolean; time: number; loopEnd?: number }
const pcpt = (c: RawCue) => [
  ...ascii('PCPT'), ...be32(28), ...be32(56),
  ...be32(c.hot ?? 0), ...be32(1), ...be32(0x10000), ...be16(0xffff), ...be16(0xffff),
  c.loop ? 2 : 1, 0, 3, 232, // type + three bytes
  ...be32(c.time), ...be32(c.loopEnd ?? 0xffffffff),
  ...new Array(16).fill(0),
];
const pcob = (list: 0 | 1, cues: RawCue[]) =>
  section('PCOB', [...be32(list), 0, 0, ...be16(cues.length), ...be32(cues.length)], cues.flatMap(pcpt));

interface RawExt extends RawCue { colorId?: number; comment?: string; rgb?: [number, number, number]; num?: number; den?: number }
const pcp2 = (c: RawExt) => {
  const comment = c.comment ? [...utf16(c.comment), 0, 0] : [];
  const tail = c.rgb ? [1, ...c.rgb] : [0, 0, 0, 0];
  const body = [
    ...be32(c.hot ?? 0), c.loop ? 2 : 1, 0, 3, 232, ...be32(c.time), ...be32(c.loopEnd ?? 0xffffffff),
    c.colorId ?? 0, ...new Array(7).fill(0), ...be16(c.num ?? 0), ...be16(c.den ?? 0),
    ...be32(comment.length), ...comment, ...tail,
  ];
  return [...ascii('PCP2'), ...be32(16), ...be32(12 + body.length), ...body];
};
const pco2 = (list: 0 | 1, cues: RawExt[]) =>
  section('PCO2', [...be32(list), ...be16(cues.length), 0, 0], cues.flatMap(pcp2));

const pwav = (data: number[]) => section('PWAV', [...be32(data.length), ...be32(0x10000)], data);

// PSSI per the spec: body (mood, end beat, bank, 24-byte entries) XOR-masked in newer files.
const MASK = [0xcb, 0xe1, 0xee, 0xfa, 0xe5, 0xee, 0xad, 0xee, 0xe9, 0xd2, 0xe9, 0xeb, 0xe1, 0xe9, 0xf3, 0xe8, 0xe9, 0xf4, 0xe1];
function pssi(mood: number, endBeat: number, phrases: [number, number, number, number?][], masked: boolean) {
  const entries = phrases.flatMap(([idx, beat, kind, fill]) => [
    ...be16(idx), ...be16(beat), ...be16(kind), 0, 0, 0, 0, 0, 0, ...be16(0), ...be16(0), ...be16(0), 0, 0, 0, fill ? 1 : 0, ...be16(fill ?? 0),
  ]);
  const body = [...be16(mood), 0, 0, 0, 0, 0, 0, ...be16(endBeat), 0, 0, 0, 0, ...entries];
  const out = masked ? body.map((b, i) => b ^ ((MASK[i % 19] + phrases.length) & 255)) : body;
  return section('PSSI', be32(24), [...be16(phrases.length), ...out]);
}

describe('parseAnlz', () => {
  it('reads a PPTH with non-ASCII characters', () => {
    const f = parseAnlz(file(ppth('/Contents/Björk/Jóga – 東京.mp3')));
    expect(f.path).toBe('/Contents/Björk/Jóga – 東京.mp3');
    expect(f.sections).toEqual(['PPTH']);
    expect(f.warnings).toEqual([]);
  });

  it('reads PQTZ beats, converting tempo from BPM x 100', () => {
    const f = parseAnlz(file(pqtz([[1, 12800, 100], [2, 12800, 569], [3, 12850, 1038], [4, 12850, 1505]])));
    expect(f.beatGrid).toEqual([
      { beatNumber: 1, tempo: 128, timeMs: 100 },
      { beatNumber: 2, tempo: 128, timeMs: 569 },
      { beatNumber: 3, tempo: 128.5, timeMs: 1038 },
      { beatNumber: 4, tempo: 128.5, timeMs: 1505 },
    ]);
  });

  it('skips beats whose beat number is not 1-4, with a warning', () => {
    const f = parseAnlz(file(pqtz([[1, 12000, 0], [9, 12000, 500], [2, 12000, 1000]])));
    expect(f.beatGrid.map((b) => b.beatNumber)).toEqual([1, 2]);
    expect(f.warnings.join()).toMatch(/beat number/);
  });

  it('reads PCOB memory cues, hot cues and a loop', () => {
    const f = parseAnlz(file(
      pcob(0, [{ time: 1500 }, { time: 30000, loop: true, loopEnd: 32000 }]),
      pcob(1, [{ hot: 1, time: 500 }, { hot: 3, time: 90000 }]),
    ));
    expect(f.cues).toEqual([
      { kind: 'memory', timeMs: 1500 },
      { kind: 'memory', timeMs: 30000, loopEndMs: 32000 },
      { kind: 'hot', hotCueNumber: 1, timeMs: 500 },
      { kind: 'hot', hotCueNumber: 3, timeMs: 90000 },
    ]);
  });

  it('reads PCO2 colour, comment and quantised loop', () => {
    const f = parseAnlz(file(pco2(1, [
      { hot: 2, time: 4000, colorId: 5, comment: 'Drop – 落ち', rgb: [255, 0, 128] },
      { hot: 4, time: 8000, loop: true, loopEnd: 12000, num: 4, den: 1 },
    ])));
    expect(f.cues[0]).toEqual({ kind: 'hot', hotCueNumber: 2, timeMs: 4000, colorId: 5, comment: 'Drop – 落ち', rgb: [255, 0, 128] });
    expect(f.cues[1]).toEqual({ kind: 'hot', hotCueNumber: 4, timeMs: 8000, loopEndMs: 12000, loopNumerator: 4, loopDenominator: 1 });
  });

  it('reads the PWAV preview bytes', () => {
    const f = parseAnlz(file(pwav([1, 2, 3, 4, 5])));
    expect([...f.waveformPreview!]).toEqual([1, 2, 3, 4, 5]);
  });

  it.each([false, true])('reads PSSI phrases (masked: %s)', (masked) => {
    const f = parseAnlz(file(pssi(2, 97, [[1, 1, 1], [2, 33, 2, 60], [3, 65, 9]], masked)));
    expect(f.warnings).toEqual([]);
    expect(f.phrases).toEqual({
      mood: 'mid',
      endBeat: 97,
      phrases: [
        { index: 1, beat: 1, kindId: 1, kind: 'intro' },
        { index: 2, beat: 33, kindId: 2, kind: 'verse 1', fillBeat: 60 },
        { index: 3, beat: 65, kindId: 9, kind: 'chorus' },
      ],
    });
  });

  it('skips an unknown section by its length and keeps reading', () => {
    const f = parseAnlz(file(section('PXYZ', [], [9, 9, 9, 9, 9]), ppth('/a.mp3'), pqtz([[1, 12000, 7]])));
    expect(f.sections).toEqual(['PXYZ', 'PPTH', 'PQTZ']);
    expect(f.path).toBe('/a.mp3');
    expect(f.beatGrid).toHaveLength(1);
    expect(f.warnings).toEqual([]);
  });

  it('keeps earlier sections when the file is truncated mid-section', () => {
    const whole = file(ppth('/a.mp3'), pqtz([[1, 12000, 7], [2, 12000, 507]]));
    const cut = whole.slice(0, whole.length - 5);
    const f = parseAnlz(cut);
    expect(f.path).toBe('/a.mp3');
    expect(f.beatGrid).toEqual([]);
    expect(f.warnings.join()).toMatch(/remain/);
  });

  it.each([
    ['zero', 0],
    ['0xFFFFFFFF', 0xffffffff],
    ['smaller than the header', 8],
  ])('stops safely on a section length of %s', (_n, len) => {
    const bad = [...ascii('PXYZ'), ...be32(12), ...be32(len), 1, 2, 3, 4];
    const f = parseAnlz(file(ppth('/a.mp3'), bad, pqtz([[1, 12000, 7]])));
    expect(f.path).toBe('/a.mp3');
    expect(f.beatGrid).toEqual([]);
    expect(f.warnings).toHaveLength(1);
  });

  it('bounds a PQTZ beat count by the bytes present', () => {
    const s = section('PQTZ', [...be32(0), ...be32(0x80000), ...be32(0xffffffff)], [...be16(1), ...be16(12000), ...be32(5)]);
    const f = parseAnlz(file(s));
    expect(f.beatGrid).toHaveLength(1);
    expect(f.warnings.join()).toMatch(/only 1 fit/);
  });

  it('returns an empty result with a warning for non-ANLZ input', () => {
    for (const input of [new Uint8Array(), new Uint8Array(100), new Uint8Array(ascii('SQLite format 3\0'))]) {
      const f = parseAnlz(input);
      expect(f.path).toBeNull();
      expect(f.cues).toEqual([]);
      expect(f.beatGrid).toEqual([]);
      expect(f.warnings.length).toBeGreaterThan(0);
    }
  });

  it('finishes a 1 MB buffer of noise quickly, with or without a valid header', () => {
    const noise = new Uint8Array(1 << 20);
    let x = 12345;
    for (let i = 0; i < noise.length; i++) { x = (x * 1103515245 + 12345) >>> 0; noise[i] = x >>> 24; }
    const t = Date.now();
    parseAnlz(noise);
    noise.set([...ascii('PMAI'), ...be32(28)]);
    parseAnlz(noise);
    // A header followed by thousands of minimal valid sections, to stress the loop.
    const tiny = file(...Array.from({ length: 50000 }, () => section('PXYZ', [], [])));
    expect(parseAnlz(tiny).sections).toHaveLength(50000);
    expect(Date.now() - t).toBeLessThan(1000);
  });
});

describe('mergeAnlz', () => {
  const dat = () => parseAnlz(file(
    ppth('/a.mp3'),
    pqtz([[1, 12000, 0]]),
    pcob(0, [{ time: 1000 }, { time: 5000, loop: true, loopEnd: 6000 }]),
    pcob(1, [{ hot: 1, time: 2000 }]),
  ));
  const ext = () => parseAnlz(file(
    pco2(0, [{ time: 1000, comment: 'Intro', colorId: 3 }, { time: 5000, loop: true, loopEnd: 6000, num: 4, den: 1 }]),
    pco2(1, [{ hot: 1, time: 2000, comment: 'Kick', rgb: [1, 2, 3] }, { hot: 5, time: 9000 }]),
  ));

  it('lets .EXT supersede .DAT for the same cue, without duplicates', () => {
    const m = mergeAnlz(dat(), ext());
    expect(m.cues).toHaveLength(4);
    expect(m.cues.find((c) => c.timeMs === 1000)!.comment).toBe('Intro');
    expect(m.cues.find((c) => c.hotCueNumber === 1)).toMatchObject({ comment: 'Kick', rgb: [1, 2, 3] });
    expect(m.cues.find((c) => c.hotCueNumber === 5)).toBeDefined();
    expect(m.path).toBe('/a.mp3');
    expect(m.beatGrid).toHaveLength(1);
  });

  it('keeps DAT-only cues and tolerates missing files', () => {
    const m = mergeAnlz(dat(), undefined, undefined);
    expect(m.cues).toHaveLength(3);
    expect(mergeAnlz().cues).toEqual([]);
    const onlyExt = mergeAnlz(undefined, ext());
    expect(onlyExt.cues).toHaveLength(4);
  });

  it('is idempotent when the same file is merged twice', () => {
    expect(mergeAnlz(dat(), dat()).cues).toHaveLength(3);
  });
});
