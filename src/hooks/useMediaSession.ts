import { useEffect, useRef } from 'react';

/**
 * Media keys, headset buttons, the lock screen and the browser's own media
 * panel, through the Media Session API.
 *
 * The page tells the browser what is playing and what Play, Pause, Next and
 * Previous should do; the browser and the operating system decide whether and
 * where to show it. Nothing here can make a key arrive:
 *
 *   - Every call is feature-tested and wrapped. A browser without the API, or
 *     one that rejects an action name it does not know, changes nothing.
 *   - Whether the keys reach a track that plays through Web Audio (AIFF and WAV
 *     are decoded by this app, see `lib/audio/`) rather than an `<audio>`
 *     element is the browser's decision and is NOT verified. The handlers are
 *     registered either way.
 *   - Handlers live in a ref, so they are registered once per track rather
 *     than on every position tick.
 */

export interface MediaSessionInput {
  track: { title?: string; artist?: string; album?: string } | null;
  playing: boolean;
  position: number;
  duration: number;
  hasNext: boolean;
  hasPrevious: boolean;
  onToggle: () => void;
  onNext: () => void;
  onPrevious: () => void;
  onSeek: (seconds: number) => void;
  onStop: () => void;
}

/** How far one press of a seek key moves when the browser does not say. */
export const MEDIA_SEEK_STEP = 10;

const ARTWORK = [
  { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
  { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
];

export function useMediaSession(input: MediaSessionInput): void {
  const latest = useRef(input);
  latest.current = input;

  const title = input.track?.title ?? '';
  const artist = input.track?.artist ?? '';
  const album = input.track?.album ?? '';
  const present = input.track !== null;

  // What is playing.
  useEffect(() => {
    const session = typeof navigator !== 'undefined' ? navigator.mediaSession : undefined;
    if (!session) return;
    try {
      session.metadata =
        present && typeof MediaMetadata !== 'undefined'
          ? new MediaMetadata({ title: title || 'Unknown title', artist, album, artwork: ARTWORK })
          : null;
    } catch {
      // Metadata is decoration; the keys work without it.
    }
  }, [present, title, artist, album]);

  // What the keys do. Registered while a track is loaded, removed when it is not,
  // so a key pressed with nothing loaded is left to whatever else wants it.
  useEffect(() => {
    const session = typeof navigator !== 'undefined' ? navigator.mediaSession : undefined;
    if (!session || !present) return;
    const clamp = (t: number) => {
      const { duration } = latest.current;
      return Math.max(0, duration > 0 ? Math.min(duration, t) : t);
    };
    const handlers: [MediaSessionAction, MediaSessionActionHandler | null][] = [
      ['play', () => { if (!latest.current.playing) latest.current.onToggle(); }],
      ['pause', () => { if (latest.current.playing) latest.current.onToggle(); }],
      ['stop', () => latest.current.onStop()],
      ['seekbackward', (d) => latest.current.onSeek(clamp(latest.current.position - (d.seekOffset || MEDIA_SEEK_STEP)))],
      ['seekforward', (d) => latest.current.onSeek(clamp(latest.current.position + (d.seekOffset || MEDIA_SEEK_STEP)))],
      ['seekto', (d) => { if (typeof d.seekTime === 'number') latest.current.onSeek(clamp(d.seekTime)); }],
    ];
    const set = (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
      try {
        session.setActionHandler(action, handler);
      } catch {
        // This browser does not know the action.
      }
    };
    for (const [action, handler] of handlers) set(action, handler);
    return () => {
      for (const [action] of handlers) set(action, null);
    };
  }, [present]);

  // Next and Previous are offered only when there is somewhere to go, so the
  // operating system greys the button out instead of offering one that does nothing.
  useEffect(() => {
    const session = typeof navigator !== 'undefined' ? navigator.mediaSession : undefined;
    if (!session || !present) return;
    const set = (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
      try {
        session.setActionHandler(action, handler);
      } catch {
        // Not known here.
      }
    };
    set('nexttrack', input.hasNext ? () => latest.current.onNext() : null);
    set('previoustrack', input.hasPrevious ? () => latest.current.onPrevious() : null);
    return () => {
      set('nexttrack', null);
      set('previoustrack', null);
    };
  }, [present, input.hasNext, input.hasPrevious]);

  useEffect(() => {
    const session = typeof navigator !== 'undefined' ? navigator.mediaSession : undefined;
    if (!session) return;
    try {
      session.playbackState = !present ? 'none' : input.playing ? 'playing' : 'paused';
    } catch {
      // Read-only in some older browsers.
    }
  }, [present, input.playing]);

  // The scrubber on a lock screen. Whole seconds only: the position ticks many
  // times a second and the browser extrapolates between updates itself.
  const second = Math.floor(input.position);
  useEffect(() => {
    const session = typeof navigator !== 'undefined' ? navigator.mediaSession : undefined;
    if (!session?.setPositionState || !present) return;
    const { duration, position } = latest.current;
    try {
      if (duration > 0 && Number.isFinite(duration)) {
        session.setPositionState({ duration, position: Math.min(Math.max(0, position), duration), playbackRate: 1 });
      }
    } catch {
      // A position past the duration, mid track change, is refused; the next tick corrects it.
    }
  }, [present, second, input.duration]);
}
