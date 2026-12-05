import { describe, it, expect } from 'vitest';
import { compressBeatGrid, toRekordboxXml, toRekordboxXmlWithReport } from './xml';
import type { RekordboxDatabase, Track, TrackCue, TrackTempo } from '@/types/rekordbox';

// UNVERIFIED against rekordbox itself: these pin the format in the official XML
// list and the pyrekordbox docs, nothing more.

const track = (fields: Partial<Track> = {}): Track => ({
  id: 1,
  title: 'Afterglow',
  artist: 'Quadrant',
  album: 'In Order To Dance',
  genre: 'Techno',
  duration: 463,
  bpm: 128,
  key: '8A',
  rating: 0,
  bitrate: 1411,
  filePath: '/Contents/Quadrant/Afterglow.aiff',
  dateAdded: new Date(0),
  ...fields,
});

const tempo = (timeMs: number, bpm: number, beatInBar: 1 | 2 | 3 | 4 = 1): TrackTempo => ({ timeMs, bpm, beatInBar });
const lib = (tracks: Track[]): RekordboxDatabase => ({
  tracks,
  playlists: [{ id: 1, name: 'P', parentId: null, isFolder: false, children: [], trackIds: tracks.map((t) => t.id) }],
});
const gen = (tracks: Track[]) => toRekordboxXmlWithReport(lib(tracks), { volumeName: 'X' });
const parse = (xml: string) => new DOMParser().parseFromString(xml, 'application/xml');
const trackNode = (xml: string, id: string) =>
  Array.from(parse(xml).querySelectorAll('COLLECTION > TRACK')).find((n) => n.getAttribute('TrackID') === id)!;

describe('compressBeatGrid', () => {
  it('reduces a constant-tempo per-beat grid to one element', () => {
    const grid = Array.from({ length: 1000 }, (_, i) => tempo(i * 468.75, 128, ((i % 4) + 1) as 1 | 2 | 3 | 4));
    const out = compressBeatGrid(grid);
    expect(out).toHaveLength(1);
    expect(out[0]).toEqual(grid[0]);
  });
  it('keeps the point where the tempo changes, with its own beat-in-bar', () => {
    const grid = [tempo(0, 128, 1), tempo(468.75, 128, 2), tempo(937.5, 128, 3), tempo(1500, 120, 4), tempo(2000, 120, 1)];
    expect(compressBeatGrid(grid)).toEqual([grid[0], grid[3]]);
  });
  it('treats BPM float noise under 0.005 as no change', () => {
    expect(compressBeatGrid([tempo(0, 128), tempo(500, 128.004), tempo(1000, 127.9961)])).toHaveLength(1);
    expect(compressBeatGrid([tempo(0, 128), tempo(500, 128.006)])).toHaveLength(2);
  });
  it('skips unusable entries', () => {
    expect(compressBeatGrid([tempo(NaN, 128), tempo(-5, 128), tempo(0, 0), tempo(10, 128)])).toEqual([tempo(10, 128)]);
    expect(compressBeatGrid([])).toEqual([]);
  });
});

describe('cues and grids in the XML', () => {
  const cues: TrackCue[] = [
    { kind: 'memory', timeMs: 232 },
    { kind: 'hot', hotCueNumber: 1, timeMs: 31761, rgb: [255, 55, 111], comment: 'Drop' },
    { kind: 'memory', timeMs: 64000, loopEndMs: 72000 },
  ];

  it('writes memory, hot (with colour) and loop marks plus the tempo', () => {
    const { xml, report } = gen([track({ cues, beatGrid: [tempo(232, 172, 1)] })]);
    expect(xml).toContain('<TEMPO Inizio="0.232" Bpm="172.00" Metro="4/4" Battito="1"/>');
    expect(xml).toContain('<POSITION_MARK Name="" Type="0" Start="0.232" Num="-1"/>');
    expect(xml).toContain('<POSITION_MARK Name="Drop" Type="0" Start="31.761" Num="0" Red="255" Green="55" Blue="111"/>');
    expect(xml).toContain('<POSITION_MARK Name="" Type="4" Start="64.000" End="72.000" Num="-1"/>');
    expect(report).toMatchObject({ marksWritten: 3, loopsWritten: 1, gridsWritten: 1, tempoPointsWritten: 1, dropped: 0 });
  });

  it('still parses, with the children inside the right TRACK', () => {
    const { xml } = gen([track({ id: 1, cues, beatGrid: [tempo(0, 128)] }), track({ id: 2 })]);
    const doc = parse(xml);
    expect(doc.querySelector('parsererror')).toBeNull();
    const t1 = trackNode(xml, '1');
    expect(t1.querySelectorAll(':scope > POSITION_MARK')).toHaveLength(3);
    expect(t1.querySelectorAll(':scope > TEMPO')).toHaveLength(1);
    expect(trackNode(xml, '2').children).toHaveLength(0);
    expect(doc.querySelectorAll('PLAYLISTS TRACK')).toHaveLength(2);
    expect(doc.querySelector('COLLECTION')!.getAttribute('Entries')).toBe('2');
  });

  it('escapes a comment and strips illegal control characters', () => {
    const { xml } = gen([track({ cues: [{ kind: 'memory', timeMs: 1000, comment: 'a"<&\u0001b' }] })]);
    expect(xml).toContain('Name="a&quot;&lt;&amp;b"');
    expect(parse(xml).querySelector('POSITION_MARK')!.getAttribute('Name')).toBe('a"<&b');
  });

  it('drops NaN, negative, out-of-range and bad-number cues, and counts them', () => {
    const { xml, report } = gen([
      track({
        duration: 100,
        cues: [
          { kind: 'memory', timeMs: NaN },
          { kind: 'memory', timeMs: -1 },
          { kind: 'memory', timeMs: 500000 },
          { kind: 'hot', timeMs: 1000 },
          { kind: 'hot', hotCueNumber: 9, timeMs: 1000 },
          { kind: 'hot', hotCueNumber: 3, timeMs: 1000 },
        ],
      }),
    ]);
    expect(report.dropped).toBe(5);
    expect(xml.match(/<POSITION_MARK/g)).toHaveLength(1);
    expect(xml).not.toMatch(/NaN|Start="-/);
  });

  it('does not clamp when the duration is unknown', () => {
    const { xml } = gen([track({ duration: 0, cues: [{ kind: 'memory', timeMs: 999000 }] })]);
    expect(xml).toContain('Start="999.000"');
  });

  it('clamps a loop end past the track and demotes an inverted loop to a cue', () => {
    const { xml, report } = gen([
      track({
        duration: 100,
        cues: [
          { kind: 'memory', timeMs: 90000, loopEndMs: 500000 },
          { kind: 'memory', timeMs: 50000, loopEndMs: 40000 },
        ],
      }),
    ]);
    expect(xml).toContain('Start="90.000" End="101.000"');
    expect(xml).toContain('Type="0" Start="50.000" Num="-1"');
    expect(report.clamped).toBe(2);
  });

  it('writes colour only on hot cues that have one', () => {
    const { xml } = gen([
      track({ cues: [{ kind: 'hot', hotCueNumber: 2, timeMs: 1000 }, { kind: 'memory', timeMs: 2000, rgb: [1, 2, 3] }] }),
    ]);
    expect(xml).not.toContain('Red=');
  });

  it('leaves a track with no cues byte-identical to the self-closing form', () => {
    const plain = toRekordboxXml(lib([track()]), { volumeName: 'X' });
    const empty = toRekordboxXml(lib([track({ cues: [], beatGrid: [] })]), { volumeName: 'X' });
    expect(empty).toBe(plain);
    expect(plain).toContain('Location="file://localhost/Volumes/X/Contents/Quadrant/Afterglow.aiff"/>');
  });
});
