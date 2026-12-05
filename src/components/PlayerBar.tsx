import { useEffect, useRef, useState } from 'react';
import { Play, Pause, SkipBack, SkipForward, X, Loader2, FilePlus2, FolderOpen, Volume2, VolumeX } from 'lucide-react';
import type { AuditionState } from '@/hooks/useAudition';

/**
 * The audition transport, pinned to the bottom.
 *
 * Publishes its own measured height as `--player-h` so the track table can
 * reserve space rather than hiding its last rows under the bar — the bar's
 * height changes when an error line appears, so a constant would be wrong.
 *
 * The **surface** spans the viewport so it reads as a bar, but its **contents**
 * are capped and centred. Left full-width on a wide monitor the seek control
 * stretched past 2000px, where one pixel is a fifth of a second: visually it
 * dominated the layout, and the precision was far beyond anything a person aims
 * for when scrubbing. Below the cap — phones, narrow windows — the constraint
 * does nothing and the bar fills the width as before.
 *
 * The seek row is padded on both sides rather than sitting flush against the
 * transport. The handle is 18px wide with a 3px ring, so its hit area reaches
 * almost to the edge of its own row: without the gap, a thumb aiming for the
 * scrubber lands on the play button instead.
 */

function clock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

interface PlayerBarProps extends AuditionState {
  onToggle: () => void;
  onSeek: (seconds: number) => void;
  onNext: () => void;
  onPrevious: () => void;
  onClose: () => void;
  /** Offered when the track's audio was never given to the app. */
  onAddAudio?: () => void;
  onConnectFolder?: () => void;
  /** A phone: adding a few files is quick, a whole folder is copied first. Files lead, the folder follows. */
  preferFiles?: boolean;
  /** 0 to 1. The control is drawn only when a handler is given. */
  volume?: number;
  muted?: boolean;
  onVolume?: (level: number) => void;
  onMute?: () => void;
}

export function PlayerBar({
  track,
  playing,
  loading,
  position,
  duration,
  error,
  needsAudio,
  hasPrevious,
  hasNext,
  onToggle,
  onSeek,
  onNext,
  onPrevious,
  onClose,
  onAddAudio,
  onConnectFolder,
  preferFiles,
  volume,
  muted,
  onVolume,
  onMute,
}: PlayerBarProps) {
  const barRef = useRef<HTMLDivElement>(null);
  // While dragging, the thumb follows the finger and the playhead does not move
  // until release — so the readout must show the drag position, not the real one.
  const [scrubbing, setScrubbing] = useState<number | null>(null);

  useEffect(() => {
    const el = barRef.current;
    if (!el) return;
    // Measure to the bottom of the viewport, not just the bar's height: the bar
    // floats clear of the edge, so the table has to clear that gap too.
    const publish = () => {
      const gap = window.innerHeight - el.getBoundingClientRect().top;
      document.documentElement.style.setProperty('--player-h', `${Math.ceil(gap)}px`);
    };
    publish();
    const observer = new ResizeObserver(publish);
    observer.observe(el);
    window.addEventListener('resize', publish);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', publish);
      document.documentElement.style.setProperty('--player-h', '0px');
    };
  }, [track]);

  if (!track) return null;

  const shown = scrubbing ?? position;
  const length = duration || track.duration || 0;
  const percent = length > 0 ? Math.min(100, (shown / length) * 100) : 0;
  const subtitle = [track.artist, track.album].filter(Boolean).join(' — ');

  const control =
    'flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-foreground ' +
    'transition-colors hover:bg-accent disabled:opacity-30 disabled:hover:bg-transparent';

  return (
    <div
      ref={barRef}
      className="player-live player-inset fixed inset-x-2 z-50 overflow-hidden rounded-xl border border-primary/70 bg-background/95 backdrop-blur-lg sm:inset-x-3"
    >
      <div className="mx-auto flex w-full max-w-3xl items-center gap-2 px-3 pb-2.5 pt-3">
        <span className="w-10 shrink-0 text-right text-[0.625rem] tabular-nums text-muted-foreground">
          {clock(shown)}
        </span>
        <input
          type="range"
          min={0}
          max={length || 1}
          step={1}
          value={shown}
          disabled={length <= 0}
          onChange={(e) => setScrubbing(Number(e.target.value))}
          onPointerUp={() => {
            if (scrubbing !== null) onSeek(scrubbing);
            setScrubbing(null);
          }}
          onKeyUp={() => {
            if (scrubbing !== null) onSeek(scrubbing);
            setScrubbing(null);
          }}
          // A touch drag the browser takes over for scrolling ends in a cancel,
          // not an up. Without these the thumb stayed frozen where it was dropped.
          onPointerCancel={() => setScrubbing(null)}
          onBlur={() => setScrubbing(null)}
          aria-label="Seek"
          style={{ '--progress': `${percent}%` } as React.CSSProperties}
          className="player-range min-w-0 flex-1"
        />
        <span className="w-10 shrink-0 text-[0.625rem] tabular-nums text-muted-foreground">
          {clock(length)}
        </span>
      </div>

      <div className="mx-auto flex w-full max-w-3xl items-center gap-1 px-2 pb-2.5">
        <button onClick={onPrevious} disabled={!hasPrevious} aria-label="Previous track" className={control}>
          <SkipBack className="h-4 w-4" />
        </button>
        <button
          onClick={onToggle}
          aria-label={playing ? 'Pause' : 'Play'}
          className={`${control} bg-primary text-primary-foreground hover:bg-primary/90`}
        >
          {loading ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : playing ? (
            <Pause className="h-4 w-4" />
          ) : (
            <Play className="h-4 w-4" />
          )}
        </button>
        <button onClick={onNext} disabled={!hasNext} aria-label="Next track" className={control}>
          <SkipForward className="h-4 w-4" />
        </button>

        <div className="mx-2 min-w-0 flex-1">
          <p className="truncate text-xs font-medium leading-tight text-foreground">{track.title}</p>
          <p className="truncate text-[0.625rem] leading-tight text-muted-foreground">{subtitle}</p>
        </div>

        {/* Not on a phone: there the hardware buttons do this, and the row has
            no room. The range is a real input, so arrow keys work on it. */}
        {onVolume && (
          <div className="hidden shrink-0 items-center gap-1 sm:flex">
            <button
              onClick={onMute}
              aria-label={muted || volume === 0 ? 'Unmute' : 'Mute'}
              aria-pressed={muted}
              className={control}
            >
              {muted || volume === 0 ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={muted ? 0 : (volume ?? 1)}
              onChange={(e) => onVolume(Number(e.target.value))}
              aria-label="Volume"
              style={{ '--progress': `${(muted ? 0 : (volume ?? 1)) * 100}%` } as React.CSSProperties}
              className="player-range w-20"
            />
          </div>
        )}

        <button onClick={onClose} aria-label="Close player" className={control}>
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* An error gets a row of its own, at full width, and wraps. Squeezed in
          beside the transport on a phone it ran to seven lines; truncated, it
          was half a sentence about why there is no sound. The bar is measured,
          so the table makes room for the extra height. */}
      {error && (
        <div className="mx-auto flex w-full max-w-3xl items-center gap-3 border-t border-border px-3 py-2">
          <p role="alert" className="min-w-0 flex-1 break-words text-xs leading-snug text-destructive">
            {error}
          </p>
          {needsAudio && (onConnectFolder || onAddAudio) && (() => {
            const primary = 'flex h-9 shrink-0 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90';
            const secondary = 'flex h-9 shrink-0 items-center gap-1.5 rounded-md border border-border px-3 text-xs font-medium text-foreground transition-colors hover:bg-accent';
            const filesFirst = Boolean(preferFiles && onAddAudio);
            const folder = onConnectFolder && (
              <button key="folder" onClick={onConnectFolder} className={filesFirst ? secondary : primary}>
                <FolderOpen className="h-4 w-4" />
                {filesFirst ? 'All music' : 'Connect music folder'}
              </button>
            );
            const files = onAddAudio && (filesFirst || !onConnectFolder) && (
              <button key="files" onClick={onAddAudio} className={primary}>
                <FilePlus2 className="h-4 w-4" />
                Add audio
              </button>
            );
            return <div className="flex shrink-0 flex-col gap-1.5 sm:flex-row">{files}{folder}</div>;
          })()}
        </div>
      )}
    </div>
  );
}
