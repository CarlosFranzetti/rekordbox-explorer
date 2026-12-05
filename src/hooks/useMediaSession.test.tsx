import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@/test/render';
import { useMediaSession, type MediaSessionInput } from './useMediaSession';

type Handler = ((details: { seekOffset?: number; seekTime?: number }) => void) | null;

function fakeSession() {
  const handlers = new Map<string, Handler>();
  return {
    handlers,
    metadata: null as unknown,
    playbackState: 'none',
    position: null as unknown,
    setActionHandler(action: string, handler: Handler) {
      if (action === 'skipad') throw new TypeError('unknown action');
      if (handler) handlers.set(action, handler);
      else handlers.delete(action);
    },
    setPositionState(state: unknown) {
      this.position = state;
    },
  };
}

function Probe(props: MediaSessionInput) {
  useMediaSession(props);
  return null;
}

const base = (over: Partial<MediaSessionInput> = {}): MediaSessionInput => ({
  track: { title: 'Sorry', artist: 'Beyoncé', album: 'Lemonade' },
  playing: true,
  position: 30,
  duration: 200,
  hasNext: true,
  hasPrevious: false,
  onToggle: vi.fn(),
  onNext: vi.fn(),
  onPrevious: vi.fn(),
  onSeek: vi.fn(),
  onStop: vi.fn(),
  ...over,
});

describe('useMediaSession', () => {
  let session: ReturnType<typeof fakeSession>;
  beforeEach(() => {
    session = fakeSession();
    Object.defineProperty(navigator, 'mediaSession', { value: session, configurable: true });
    (globalThis as { MediaMetadata?: unknown }).MediaMetadata = class {
      constructor(readonly init: unknown) {}
    };
  });
  afterEach(() => {
    cleanup();
    delete (navigator as { mediaSession?: unknown }).mediaSession;
    delete (globalThis as { MediaMetadata?: unknown }).MediaMetadata;
  });

  it('tells the browser what is playing and where', () => {
    render(<Probe {...base()} />);
    expect((session.metadata as { init: { title: string; artist: string } }).init).toMatchObject({ title: 'Sorry', artist: 'Beyoncé', album: 'Lemonade' });
    expect(session.playbackState).toBe('playing');
    expect(session.position).toEqual({ duration: 200, position: 30, playbackRate: 1 });
  });

  it('play and pause never toggle the wrong way', () => {
    const props = base({ playing: true });
    render(<Probe {...props} />);
    session.handlers.get('play')!({});
    expect(props.onToggle).not.toHaveBeenCalled();
    session.handlers.get('pause')!({});
    expect(props.onToggle).toHaveBeenCalledTimes(1);
  });

  it('offers next and previous only when there is somewhere to go', () => {
    const props = base({ hasNext: true, hasPrevious: false });
    render(<Probe {...props} />);
    expect(session.handlers.has('nexttrack')).toBe(true);
    expect(session.handlers.has('previoustrack')).toBe(false);
    session.handlers.get('nexttrack')!({});
    expect(props.onNext).toHaveBeenCalled();
  });

  it('seeks by the offset the browser gives, or ten seconds, clamped to the track', () => {
    const props = base({ position: 195, duration: 200 });
    render(<Probe {...props} />);
    session.handlers.get('seekforward')!({});
    expect(props.onSeek).toHaveBeenLastCalledWith(200);
    session.handlers.get('seekbackward')!({ seekOffset: 500 });
    expect(props.onSeek).toHaveBeenLastCalledWith(0);
    session.handlers.get('seekto')!({ seekTime: 42 });
    expect(props.onSeek).toHaveBeenLastCalledWith(42);
  });

  it('lets go of every key when nothing is loaded', () => {
    render(<Probe {...base()} />);
    expect(session.handlers.size).toBeGreaterThan(0);
    cleanup();
    expect(session.handlers.size).toBe(0);
    render(<Probe {...base({ track: null, playing: false })} />);
    expect(session.handlers.size).toBe(0);
    expect(session.metadata).toBeNull();
    expect(session.playbackState).toBe('none');
  });

  it('does nothing, and does not throw, where the API does not exist', () => {
    delete (navigator as { mediaSession?: unknown }).mediaSession;
    expect(() => render(<Probe {...base()} />)).not.toThrow();
  });
});
