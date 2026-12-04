import { act } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { render, cleanup } from '@/test/render';
import { useAudition } from './useAudition';
import type { Track } from '@/types/rekordbox';

vi.mock('@/lib/audio/formats', () => ({
  formatFor: () => ({ playback: 'decode', extension: 'aiff', label: 'AIFF' }),
  unsupportedMessage: () => 'Unsupported',
}));
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const RATE = 8000;
const FRAMES = RATE * 40;

/** Mono 16-bit AIFF whose sample value encodes its frame index (mod 30000). */
function makeAiff(): File {
  const ssnd = 8 + FRAMES * 2;
  const buf = new Uint8Array(12 + 26 + 8 + ssnd);
  const v = new DataView(buf.buffer);
  const w4 = (o: number, s: string) => { for (let i = 0; i < 4; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w4(0, 'FORM'); v.setUint32(4, buf.length - 8); w4(8, 'AIFF');
  w4(12, 'COMM'); v.setUint32(16, 18); v.setUint16(20, 1); v.setUint32(22, FRAMES); v.setUint16(26, 16);
  // 8000 = 0x1F40 has its top bit at bit 12, so the exponent is 16383 + 12.
  v.setUint16(28, 16383 + 12); v.setUint32(30, (RATE << 19) >>> 0);
  w4(38, 'SSND'); v.setUint32(42, ssnd);
  for (let f = 0; f < FRAMES; f++) v.setInt16(54 + f * 2, f % 30000);
  return new File([buf], 'long.aiff');
}

class FakeCtx {
  static last: FakeCtx;
  currentTime = 0;
  state = 'running';
  sampleRate: number;
  destination = {};
  starts: { when: number; frames: number; first: number }[] = [];
  stopped = 0;
  constructor(o?: { sampleRate?: number }) { this.sampleRate = o?.sampleRate ?? 48000; FakeCtx.last = this; }
  resume = async () => {};
  close = async () => {};
  createBuffer(ch: number, length: number, rate: number) {
    const data = Array.from({ length: ch }, () => new Float32Array(length));
    return { length, sampleRate: rate, duration: length / rate, getChannelData: (c: number) => data[c] };
  }
  createBufferSource() {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const ctx = this;
    const node = {
      buffer: null as null | ReturnType<FakeCtx['createBuffer']>,
      onended: null as null | (() => void),
      connect() {},
      start(when: number) {
        ctx.starts.push({
          when,
          frames: node.buffer!.length,
          first: Math.round(node.buffer!.getChannelData(0)[0] * 32768),
        });
      },
      stop() { ctx.stopped += 1; },
    };
    return node;
  }
}

const track = { id: 1, title: 'Long', duration: 40, filePath: '/Contents/long.aiff' } as Track;
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 120)); });

it('streams a decoded track: small first chunk, contiguous frame-exact schedule, bounded read-ahead', async () => {
  vi.stubGlobal('AudioContext', FakeCtx);
  const loose = new Map([['long.aiff', makeAiff()]]);
  let a!: ReturnType<typeof useAudition>;
  function H() { a = useAudition(null, [track], loose); return null; }
  render(<H />);
  await act(async () => { await a.play(track); });
  await settle();

  const ctx = FakeCtx.last;
  expect(ctx.sampleRate).toBe(RATE);
  expect(a.playing).toBe(true);
  expect(a.duration).toBeCloseTo(40, 6);
  expect(ctx.starts[0].frames).toBe(RATE); // about one second first
  let frame = 0;
  for (const s of ctx.starts) {
    expect(s.first).toBe(frame % 30000); // reads the right bytes
    expect(s.when).toBeCloseTo(ctx.starts[0].when + frame / RATE, 9); // exact, not accumulated
    frame += s.frames;
  }
  // 15-20 s ahead, nowhere near the whole 40 s file.
  expect(frame / RATE).toBeGreaterThanOrEqual(15);
  expect(frame / RATE).toBeLessThanOrEqual(21);

  // Seek restarts at the frame-aligned offset and stops what was queued.
  const before = ctx.starts.length;
  await act(async () => { a.seek(20.5); });
  await settle();
  expect(ctx.stopped).toBeGreaterThan(0);
  expect(ctx.starts[before].first).toBe(Math.floor(20.5 * RATE) % 30000);

  // Pause stops reading; resume continues.
  await act(async () => { await a.toggle(); });
  const paused = ctx.starts.length;
  await settle();
  expect(a.playing).toBe(false);
  expect(ctx.starts.length).toBe(paused);
  await act(async () => { await a.toggle(); });
  await settle();
  expect(a.playing).toBe(true);
  expect(ctx.starts.length).toBeGreaterThan(paused);
});

it('a newer play() cancels the older stream', async () => {
  vi.stubGlobal('AudioContext', FakeCtx);
  const file = makeAiff();
  const t2 = { ...track, id: 2, filePath: '/Contents/b.aiff' } as Track;
  const loose = new Map([['long.aiff', file], ['b.aiff', file]]);
  let a!: ReturnType<typeof useAudition>;
  function H() { a = useAudition(null, [track, t2], loose); return null; }
  render(<H />);
  await act(async () => { void a.play(track); void a.play(t2); });
  await settle();
  expect(a.track?.id).toBe(2);
  // Only one stream ever scheduled a first chunk.
  expect(FakeCtx.last.starts.filter((s) => s.first === 0).length).toBe(1);
});

it('allows a fresh Play gesture when the audio context never resumes', async () => {
  class SuspendedCtx extends FakeCtx {
    state = 'suspended';
    resume = vi.fn()
      .mockImplementationOnce(() => {
        vi.useFakeTimers();
        return new Promise<void>(() => {});
      })
      .mockImplementation(async () => { this.state = 'running'; });
  }
  vi.stubGlobal('AudioContext', SuspendedCtx);
  const loose = new Map([['long.aiff', makeAiff()]]);
  let player!: ReturnType<typeof useAudition>;
  function Harness() { player = useAudition(null, [track], loose); return null; }
  render(<Harness />);
  try {
    await act(async () => { await player.play(track); });
    await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
    expect(player.loading).toBe(false);
    expect(player.error).toContain('Press Play');
    expect(FakeCtx.last.starts).toHaveLength(0);
  } finally {
    vi.useRealTimers();
  }
  await act(async () => { await player.toggle(); });
  await settle();
  expect(player.playing).toBe(true);
  expect(player.error).toBeNull();
});
