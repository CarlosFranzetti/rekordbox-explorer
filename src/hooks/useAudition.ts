import { useCallback, useEffect, useRef, useState } from 'react';
import { decodePcmChunk, probePcmBlob, readRange, type PcmLayout } from '@/lib/audio/pcm-stream';
import { formatFor, unsupportedMessage } from '@/lib/audio/formats';
import { AudioFileAccessError, fileAtPath } from '@/lib/audio/file';
import { findLoose, type LooseAudio } from '@/lib/audio/loose';
import { picksAreCopied } from '@/lib/device';
import type { Track } from '@/types/rekordbox';

/**
 * Audition tracks straight off the USB.
 *
 * Two playback engines, chosen per file:
 *
 * - **`<audio>`** for anything the browser decodes itself (MP3, FLAC, WAV, M4A).
 *   Streams, so a 60 MB file starts instantly and costs no memory.
 * - **Web Audio, streamed** for AIFF and the WAVs the browser refuses. Chrome
 *   cannot decode AIFF at all, and Chrome is the only browser that can open a
 *   USB folder, so on a vinyl-leaning library that is most of the collection.
 *   `pcm-stream.ts` finds the audio from the header alone; this hook then reads
 *   it in small windows, converts each to an `AudioBuffer`, and schedules them
 *   back to back on the context clock. Playback starts after about one second
 *   of audio has been read — not after the whole file — and memory stays at a
 *   few seconds of floats however large the file is.
 *
 * Gaplessness: every chunk is started at a time computed from the integer frame
 * it begins at (`anchorWhen + (frame - anchorFrame) / rate`), never by adding
 * up durations or reading the wall clock, so rounding cannot accumulate. The
 * context is created at the file's own sample rate where the browser allows
 * it, so no buffer is resampled on its own and chunk edges stay exact.
 *
 * A buffer source cannot be paused, only stopped, so pause and seek both stop
 * everything scheduled and restart the scheduler at a frame-aligned offset.
 */

/** First window is short so sound starts fast; later ones are cheap to read in bulk. */
const FIRST_CHUNK_SECONDS = 1;
const CHUNK_SECONDS = 5;
/** Keep this much audio scheduled ahead of the playhead. */
const AHEAD_SECONDS = 15;
const TOP_UP_MS = 500;
/** Slack between "now" and the first sample, so it is never scheduled in the past. */
const START_LEAD_SECONDS = 0.03;

// A removed USB or a browser waiting for user activation can leave these
// promises pending forever. Bound each operation, including later chunk reads.
const AUDIO_TIMEOUT_MS = 15_000;

async function bounded<T>(operation: Promise<T>, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), AUDIO_TIMEOUT_MS);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

const READ_TIMEOUT = 'The USB did not respond. Check the connection and press Play to retry.';
const PLAY_TIMEOUT = 'Playback did not start. Press Play to retry.';

/** One streamed decode in flight or paused. Everything the scheduler needs. */
interface Stream {
  file: File;
  layout: PcmLayout;
  ctx: AudioContext;
  /** Frame at which the clock below was anchored. */
  anchorFrame: number;
  /** Context time at which `anchorFrame` plays; meaningless until `anchored`. */
  anchorWhen: number;
  anchored: boolean;
  /** Next frame to read and schedule. */
  readFrame: number;
  chunks: number;
  /** Generation of the pump currently running, so a stale one cannot clear a newer one's flag. */
  pumpingGen: number | null;
  nodes: Set<AudioBufferSourceNode>;
  timer: ReturnType<typeof setInterval> | null;
  /** Where playback resumes from while paused (or stopped at the end). */
  resumeFrame: number;
}

/** Frame under the playhead right now, from the context clock. */
function frameNow(st: Stream): number {
  if (!st.anchored) return st.anchorFrame;
  const elapsed = Math.max(0, st.ctx.currentTime - st.anchorWhen);
  return Math.min(st.layout.frames, st.anchorFrame + elapsed * st.layout.sampleRate);
}

const VOLUME_KEY = 'rekordbox-volume';

function readStoredVolume(): number {
  try {
    const stored = Number(localStorage.getItem(VOLUME_KEY));
    return Number.isFinite(stored) && stored > 0 && stored <= 1 ? stored : 1;
  } catch {
    return 1;
  }
}

export interface AuditionState {
  track: Track | null;
  playing: boolean;
  loading: boolean;
  /** Seconds elapsed. */
  position: number;
  /** Seconds total, 0 until known. */
  duration: number;
  error: string | null;
  /**
   * The track audio is unavailable. Offer to connect the music folder, or
   * pick audio files on browsers without folder access.
   */
  needsAudio: boolean;
  hasPrevious: boolean;
  hasNext: boolean;
}

export function useAudition(
  root: FileSystemDirectoryHandle | null,
  queue: Track[],
  loose?: LooseAudio
) {
  const [track, setTrack] = useState<Track | null>(null);
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(false);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [needsAudio, setNeedsAudio] = useState(false);
  // Bumped every time a decoded buffer starts. `playing` alone cannot restart
  // the position clock: going from one playing track straight to a decoded one
  // leaves it `true` throughout, and the readout sat frozen at 0:00.
  const [bufferRun, setBufferRun] = useState(0);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<Stream | null>(null);
  /**
   * Bumped by every play, seek, pause, resume and teardown. Each async step
   * captures it and gives up if it has moved, so a slow read for an old track
   * can never schedule audio over the new one.
   */
  const genRef = useRef(0);
  const rafRef = useRef<number | null>(null);

  const index = track ? queue.findIndex((t) => t.id === track.id) : -1;

  /** Stop the scheduler and every source already handed to the context. */
  // Volume. There was none: playback ran at whatever the system was set to,
  // and a quiet preview in a loud booth meant reaching for the computer's own
  // controls. One level for both engines — the <audio> element's own volume,
  // and a gain node in front of the output for decoded audio. Remembered
  // between visits, since nobody wants to turn it down again every time.
  const [volume, setVolumeState] = useState<number>(() => readStoredVolume());
  const [muted, setMuted] = useState(false);
  const gainsRef = useRef(new WeakMap<AudioContext, GainNode>());
  const levelRef = useRef(1);
  levelRef.current = muted ? 0 : volume;

  /** Where decoded audio is sent: a gain node, made once per context. */
  const outputFor = useCallback((ctx: AudioContext): AudioNode => {
    // No gain node to be had: play at full level rather than not at all.
    if (typeof ctx.createGain !== 'function') return ctx.destination;
    let gain = gainsRef.current.get(ctx);
    if (!gain) {
      gain = ctx.createGain();
      gain.gain.value = levelRef.current;
      gain.connect(ctx.destination);
      gainsRef.current.set(ctx, gain);
    }
    return gain;
  }, []);

  useEffect(() => {
    const level = muted ? 0 : volume;
    if (audioRef.current) audioRef.current.volume = level;
    const ctx = ctxRef.current;
    const gain = ctx ? gainsRef.current.get(ctx) : undefined;
    // A short ramp rather than a jump, which is audible as a click.
    if (ctx && gain) gain.gain.setTargetAtTime(level, ctx.currentTime, 0.015);
  }, [volume, muted]);

  const setVolume = useCallback((next: number) => {
    const clamped = Math.min(1, Math.max(0, Number.isFinite(next) ? next : 1));
    setVolumeState(clamped);
    if (clamped > 0) setMuted(false);
    try {
      localStorage.setItem(VOLUME_KEY, String(clamped));
    } catch {
      // Private mode or blocked storage: the level just is not remembered.
    }
  }, []);
  const toggleMute = useCallback(() => setMuted((m) => !m), []);

  const haltStream = useCallback(() => {
    genRef.current += 1;
    const st = streamRef.current;
    if (!st) return;
    if (st.timer !== null) clearInterval(st.timer);
    st.timer = null;
    for (const node of st.nodes) {
      try {
        node.onended = null;
        node.stop();
      } catch {
        // Already stopped; nothing to do.
      }
    }
    st.nodes.clear();
  }, []);

  const teardown = useCallback(() => {
    haltStream();
    streamRef.current = null;
    if (audioRef.current) {
      audioRef.current.onerror = null;
      audioRef.current.onloadedmetadata = null;
      audioRef.current.ontimeupdate = null;
      audioRef.current.onended = null;
      audioRef.current.pause();
      audioRef.current.removeAttribute('src');
      audioRef.current.load();
      audioRef.current = null;
    }
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, [haltStream]);

  // Drive the position readout for the Web Audio path, which has no timeupdate.
  // `bufferRun` restarts it when a decoded track starts while another is
  // already playing, which leaves `playing` true throughout.
  useEffect(() => {
    if (!playing || !streamRef.current) return;
    const tick = () => {
      const st = streamRef.current;
      if (!st) return;
      setPosition(frameNow(st) / st.layout.sampleRate);
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    };
  }, [playing, bufferRun]);

  // Native audio can run out of bytes after play() has already resolved.
  useEffect(() => {
    const audio = audioRef.current;
    if (!playing || !audio || streamRef.current) return;
    const gen = genRef.current;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const clear = () => {
      clearTimeout(timer);
      timer = undefined;
    };
    const waiting = () => {
      if (timer !== undefined) return;
      timer = setTimeout(() => {
        if (genRef.current !== gen || audio.paused || audio.ended) return;
        audio.pause();
        setPlaying(false);
        setError(READ_TIMEOUT);
      }, AUDIO_TIMEOUT_MS);
    };
    audio.addEventListener('waiting', waiting);
    audio.addEventListener('playing', clear);
    if (audio.readyState < HTMLMediaElement.HAVE_FUTURE_DATA && !audio.paused) waiting();
    return () => {
      clear();
      audio.removeEventListener('waiting', waiting);
      audio.removeEventListener('playing', clear);
    };
  }, [playing, track]);

  useEffect(() => teardown, [teardown]);

  // Give the audio context back when the view goes away. Opening one drive
  // after another used to leave a context behind each time, and Chrome stops
  // handing them out after about six.
  useEffect(
    () => () => {
      const ctx = ctxRef.current;
      ctxRef.current = null;
      if (ctx && ctx.state !== 'closed') void ctx.close().catch(() => {});
    },
    []
  );

  /**
   * Read, decode and schedule windows until `AHEAD_SECONDS` are queued. Single
   * flight per stream; `gen` ends it the moment anything newer starts.
   */
  const pump = useCallback(
    async (st: Stream, gen: number) => {
      if (st.pumpingGen === gen) return;
      st.pumpingGen = gen;
      const { layout, ctx } = st;
      const rate = layout.sampleRate;
      try {
        while (genRef.current === gen && st.readFrame < layout.frames) {
          if (st.anchored) {
            const ahead = st.anchorWhen + (st.readFrame - st.anchorFrame) / rate - ctx.currentTime;
            if (ahead >= AHEAD_SECONDS) break;
          }
          const want = Math.round((st.chunks === 0 ? FIRST_CHUNK_SECONDS : CHUNK_SECONDS) * rate);
          const n = Math.min(want, layout.frames - st.readFrame);
          const from = layout.dataOffset + st.readFrame * layout.frameBytes;
          const bytes = await bounded(readRange(st.file, from, from + n * layout.frameBytes), READ_TIMEOUT);
          if (genRef.current !== gen) return;
          const got = Math.floor(bytes.length / layout.frameBytes);
          if (got <= 0) {
            throw new Error('This track could not be read from the drive. Check the USB connection.');
          }
          const planar = decodePcmChunk(bytes, layout);
          const buffer = ctx.createBuffer(layout.channels, got, rate);
          for (let c = 0; c < layout.channels; c++) buffer.getChannelData(c).set(planar[c]);


          // Re-anchor on the first chunk, and after an underrun (a slow drive
          // let the queue run dry), so a late chunk starts now, not in the past.
          const due = st.anchored ? st.anchorWhen + (st.readFrame - st.anchorFrame) / rate : -Infinity;
          if (!st.anchored || due < ctx.currentTime) {
            st.anchorFrame = st.readFrame;
            st.anchorWhen = ctx.currentTime + START_LEAD_SECONDS;
            st.anchored = true;
          }
          const when = st.anchorWhen + (st.readFrame - st.anchorFrame) / rate;

          const node = ctx.createBufferSource();
          node.buffer = buffer;
          node.connect(outputFor(ctx));
          const last = st.readFrame + got >= layout.frames;
          node.onended = () => {
            st.nodes.delete(node);
            // Only the final chunk finishing means the track is over; a stop
            // for a seek clears onended first.
            if (last && genRef.current === gen) {
              st.resumeFrame = layout.frames;
              setPlaying(false);
              setPosition(layout.frames / rate);
            }
          };
          node.start(when);
          st.nodes.add(node);
          st.readFrame += got;
          st.chunks += 1;
          if (st.chunks === 1) {
            setLoading(false);
            setPlaying(true);
            setBufferRun((r) => r + 1);
          }
        }
      } catch (err) {
        if (genRef.current === gen) {
          st.resumeFrame = Math.floor(frameNow(st));
          haltStream();
          setError(err instanceof Error ? err.message : 'That track could not be played.');
          setPlaying(false);
          setLoading(false);
        }
      } finally {
        if (st.pumpingGen === gen) st.pumpingGen = null;
      }
    },
    [haltStream, outputFor]
  );

  /** (Re)start the scheduler at `frame`; stops whatever was scheduled before. */
  const startStreamAt = useCallback(
    (st: Stream, frame: number) => {
      haltStream();
      const gen = genRef.current;
      st.readFrame = Math.max(0, Math.min(Math.floor(frame), st.layout.frames - 1));
      st.anchorFrame = st.readFrame;
      st.anchored = false;
      st.chunks = 0;
      st.pumpingGen = null;
      st.resumeFrame = st.readFrame;
      // Start the context inside the user's gesture where possible.
      setLoading(true);
      setPlaying(false);
      setError(null);
      const begin = () => {
        if (genRef.current !== gen) return;
        st.timer = setInterval(() => void pump(st, gen), TOP_UP_MS);
        void pump(st, gen);
      };
      if (st.ctx.state === 'suspended') {
        void bounded(st.ctx.resume(), PLAY_TIMEOUT).then(begin, () => {
          if (genRef.current !== gen) return;
          setLoading(false);
          setError(PLAY_TIMEOUT);
        });
      } else {
        begin();
      }
    },
    [haltStream, pump]
  );

  /** A context at the file's own rate, so chunks are never resampled one by one. */
  const contextFor = useCallback((rate: number): AudioContext => {
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    let ctx = ctxRef.current;
    if (ctx && ctx.sampleRate !== rate) {
      void ctx.close().catch(() => {});
      ctx = null;
    }
    if (!ctx) {
      try {
        ctx = new Ctor({ sampleRate: rate });
      } catch {
        // A rate the browser will not run at; it will resample instead.
        ctx = new Ctor();
      }
    }
    ctxRef.current = ctx;
    return ctx;
  }, []);

  /**
   * Probe the file and start streaming it. Resolves to false when it is neither
   * AIFF nor WAV; throws a friendly error for a compressed or damaged one.
   */
  const startDecoded = useCallback(
    async (file: File, gen: number): Promise<boolean> => {
      const layout = await bounded(probePcmBlob(file), READ_TIMEOUT);
      if (genRef.current !== gen) return true;
      if (!layout) return false;
      const st: Stream = {
        file,
        layout,
        ctx: contextFor(layout.sampleRate),
        anchorFrame: 0,
        anchorWhen: 0,
        anchored: false,
        readFrame: 0,
        chunks: 0,
        pumpingGen: null,
        nodes: new Set(),
        timer: null,
        resumeFrame: 0,
      };
      streamRef.current = st;
      setDuration(layout.duration);
      startStreamAt(st, 0);
      return true;
    },
    [contextFor, startStreamAt]
  );

  const play = useCallback(
    async (next: Track) => {
      teardown();
      const gen = genRef.current;
      setPlaying(false);
      setTrack(next);
      setError(null);
      setNeedsAudio(false);
      setLoading(true);
      setPosition(0);
      setDuration(next.duration || 0);

      try {
        // The drive first, then anything picked by hand. With neither there is
        // still a track selected and a bar on screen saying why it is silent —
        // returning early here used to make a tap on a phone do nothing at all.
        let file = findLoose(loose, next.filePath);
        if (root) {
          try {
            file = await bounded(fileAtPath(root, next.filePath), READ_TIMEOUT);
          } catch (lookupError) {
            // An explicitly supplied file can still recover an unavailable USB.
            if (!file) throw lookupError;
          }
        }
        if (genRef.current !== gen) return;
        if (!file) {
          setNeedsAudio(true);
          setError(
            `Only the library is open, not the music. Add ${next.filePath.split('/').pop() || 'this track'} ` +
              // A phone copies whatever it is handed, so say what the folder costs there.
              (picksAreCopied()
                ? 'from your drive to hear it, or choose All music to connect the whole drive and play straight through (your phone copies every track first, which can take minutes).'
                : 'from your drive, or connect the music folder once to play all its tracks.')
          );
          setLoading(false);
          setPlaying(false);
          return;
        }

        // An empty file is not a format problem and must not be described as
        // one: "the track is fine and will play on a CDJ" is false for it.
        if (file.size === 0) {
          setError(
            `${next.filePath.split('/').pop() || 'This file'} is empty (0 bytes). It was not copied to the drive ` +
              'completely and will not play on a player either. Export or copy that track again.'
          );
          setLoading(false);
          setPlaying(false);
          return;
        }

        const format = formatFor(next.filePath);

        if (format.playback === 'unsupported') {
          setError(unsupportedMessage(format));
          setLoading(false);
          setPlaying(false);
          return;
        }

        if (format.playback === 'decode') {
          // The browser said no. Stream it ourselves — sniffing the container
          // rather than trusting the extension, because a mislabelled file is
          // common and the bytes are authoritative.
          const started = await startDecoded(file, gen);
          if (!started && genRef.current === gen) {
            setError(`This ${format.label} file could not be read. Its contents do not match its name.`);
            setLoading(false);
            setPlaying(false);
          }
          return;
        }

        const url = URL.createObjectURL(file);
        objectUrlRef.current = url;
        const audio = new Audio();
        audio.volume = levelRef.current;
        audioRef.current = audio;
        audio.src = url;
        audio.onloadedmetadata = () => setDuration(audio.duration || next.duration || 0);
        audio.ontimeupdate = () => setPosition(audio.currentTime);
        audio.onended = () => setPlaying(false);
        let decoding = false;
        audio.onerror = () => {
          // Native playback was advertised and still failed — an unusual
          // variant of a format the browser nominally supports, such as a
          // 32-bit float WAV. Fall back to streaming it rather than giving up.
          if (genRef.current !== gen || decoding) return;
          decoding = true;
          setPlaying(false);
          setLoading(true);
          void (async () => {
            try {
              if (!(await startDecoded(file, gen))) throw new Error('no decoder');
              if (genRef.current === gen) setError(null);
            } catch (error) {
              if (genRef.current !== gen) return;
              setError(error instanceof Error && error.message === READ_TIMEOUT ? READ_TIMEOUT : unsupportedMessage(format));
              setPlaying(false);
              setLoading(false);
            }
          })();
        };
        try {
          await bounded(audio.play(), PLAY_TIMEOUT);
        } catch (err) {
          if (decoding || genRef.current !== gen) return;
          audio.pause();
          throw err;
        }
        if (decoding || genRef.current !== gen) return;
        setPlaying(true);
        setLoading(false);
      } catch (err) {
        if (genRef.current !== gen) return;
        if (err instanceof AudioFileAccessError) setNeedsAudio(true);
        setError(err instanceof Error ? err.message : 'That track could not be played.');
        setPlaying(false);
        setLoading(false);
      }
    },
    [root, loose, teardown, startDecoded]
  );

  // A folder connection supplies the entire library without individual picks.
  const previousRoot = useRef(root);
  useEffect(() => {
    const changed = previousRoot.current !== root;
    previousRoot.current = root;
    if (changed && root && needsAudio && track) void play(track);
  }, [root, needsAudio, track, play]);

  // The moment the missing file is handed over, play it — the person already
  // asked for this track once and should not have to ask again.
  useEffect(() => {
    if (needsAudio && track && findLoose(loose, track.filePath)) void play(track);
  }, [loose, needsAudio, track, play]);

  const toggle = useCallback(async () => {
    if (!track || loading) return;
    const st = streamRef.current;
    if (st) {
      if (playing) {
        // A buffer source cannot pause; stop it and remember where we were.
        const at = Math.floor(frameNow(st));
        haltStream();
        st.resumeFrame = at;
        setPosition(at / st.layout.sampleRate);
        setPlaying(false);
      } else {
        const from = st.resumeFrame >= st.layout.frames ? 0 : st.resumeFrame;
        startStreamAt(st, from);
      }
      return;
    }
    const audio = audioRef.current;
    if (!audio || audio.error) return play(track);
    if (playing) {
      audio.pause();
      setPlaying(false);
    } else {
      const gen = genRef.current;
      setLoading(true);
      setError(null);
      try {
        await bounded(audio.play(), PLAY_TIMEOUT);
        if (genRef.current !== gen) return;
        setPlaying(true);
      } catch (err) {
        if (genRef.current !== gen) return;
        audio.pause();
        // A second press while the first is still starting interrupts it;
        // that is the user changing their mind, not a failure. Anything else
        // used to vanish as an unhandled rejection, leaving a bar that
        // silently stayed paused.
        if (err instanceof Error && err.name === 'AbortError') return;
        setPlaying(false);
        setError(
          'The browser would not resume this track. Close the player and start the track again; ' +
            'if it still will not play, the drive may have been disconnected.'
        );
      } finally {
        if (genRef.current === gen) setLoading(false);
      }
    }
  }, [track, loading, playing, play, haltStream, startStreamAt]);

  const seek = useCallback(
    (seconds: number) => {
      const st = streamRef.current;
      if (st) {
        const frame = Math.max(0, Math.min(Math.floor(seconds * st.layout.sampleRate), st.layout.frames - 1));
        setPosition(frame / st.layout.sampleRate);
        if (playing) startStreamAt(st, frame);
        else st.resumeFrame = frame;
        return;
      }
      if (audioRef.current) {
        audioRef.current.currentTime = seconds;
        setPosition(seconds);
      }
    },
    [playing, startStreamAt]
  );

  const skip = useCallback(
    (delta: number) => {
      if (index < 0) return;
      const next = queue[index + delta];
      if (next) void play(next);
    },
    [index, queue, play]
  );

  const stop = useCallback(() => {
    teardown();
    setTrack(null);
    setLoading(false);
    setPlaying(false);
    setPosition(0);
    setDuration(0);
    setError(null);
    setNeedsAudio(false);
  }, [teardown]);

  const state: AuditionState = {
    track,
    playing,
    loading,
    position,
    duration,
    error,
    needsAudio,
    hasPrevious: index > 0,
    hasNext: index >= 0 && index < queue.length - 1,
  };

  return {
    ...state,
    play,
    toggle,
    seek,
    stop,
    next: () => skip(1),
    previous: () => skip(-1),
    volume,
    muted,
    setVolume,
    toggleMute,
  };
}
