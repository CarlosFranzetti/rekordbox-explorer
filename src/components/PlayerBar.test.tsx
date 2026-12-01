import { describe, it, expect, afterEach, vi } from 'vitest';
import { act, useState } from 'react';
import { PlayerBar } from './PlayerBar';
import { useAudition } from '@/hooks/useAudition';
import { addLooseFiles, type LooseAudio } from '@/lib/audio/loose';
import { render, cleanup } from '@/test/render';
import type { Track } from '@/types/rekordbox';

/**
 * The bug these exist for: on a phone, where only export.pdb can be opened,
 * tapping a track did nothing. No bar, no message, no sound. The hook returned
 * before selecting the track, and the bar renders nothing without one.
 */

const track: Track = {
  id: 7,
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
};

type Audition = ReturnType<typeof useAudition>;

function Harness({ loose, expose, onAddAudio, onConnectFolder }: { loose?: LooseAudio; expose: (a: Audition) => void; onAddAudio?: () => void; onConnectFolder?: () => void }) {
  const audition = useAudition(null, [track], loose);
  expose(audition);
  return (
    <PlayerBar
      {...audition}
      onToggle={() => void audition.toggle()}
      onSeek={audition.seek}
      onNext={audition.next}
      onPrevious={audition.previous}
      onClose={audition.stop}
      onAddAudio={onAddAudio}
      onConnectFolder={onConnectFolder}
    />
  );
}

// jsdom has no layout engine.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('playing a track when only the library was opened', () => {
  it('shows the bar and says why there is no sound, instead of doing nothing', async () => {
    let audition!: Audition;
    const { container } = render(<Harness expose={(a) => (audition = a)} onAddAudio={() => {}} />);
    expect(container.textContent).toBe('');

    await act(async () => {
      await audition.play(track);
    });

    expect(container.textContent).toContain('Afterglow');
    const alert = container.querySelector('[role="alert"]')!;
    expect(alert.textContent).toContain('Only the library is open');
    // Names the file to look for; a phone picker shows names, not tags.
    expect(alert.textContent).toContain('Afterglow.aiff');
  });

  it('offers the way out right there in the bar', async () => {
    let audition!: Audition;
    const onAddAudio = vi.fn();
    const { container } = render(<Harness expose={(a) => (audition = a)} onAddAudio={onAddAudio} />);
    await act(async () => {
      await audition.play(track);
    });
    const add = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Add audio')!;
    act(() => add.click());
    expect(onAddAudio).toHaveBeenCalledTimes(1);
  });

  it('offers one folder connection instead of individual file picks when supported', async () => {
    let audition!: Audition;
    const connect = vi.fn();
    const add = vi.fn();
    const { container } = render(<Harness expose={(a) => (audition = a)} onConnectFolder={connect} onAddAudio={add} />);
    await act(async () => { await audition.play(track); });
    const button = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Connect music folder')!;
    act(() => button.click());
    expect(connect).toHaveBeenCalledOnce();
    expect(add).not.toHaveBeenCalled();
    expect(container.textContent).not.toContain('Add audio');
  });

  it('does not let the message be cut off mid-sentence', async () => {
    let audition!: Audition;
    const { container } = render(<Harness expose={(a) => (audition = a)} />);
    await act(async () => {
      await audition.play(track);
    });
    expect(container.querySelector('[role="alert"]')!.className).not.toContain('truncate');
  });

  it('does not offer to add audio for an ordinary error', () => {
    const { container } = render(
      <PlayerBar
        track={track}
        playing={false}
        loading={false}
        position={0}
        duration={0}
        error="That file is not on this drive."
        needsAudio={false}
        hasPrevious={false}
        hasNext={false}
        onToggle={() => {}}
        onSeek={() => {}}
        onNext={() => {}}
        onPrevious={() => {}}
        onClose={() => {}}
        onAddAudio={() => {}}
      />
    );
    expect(container.textContent).not.toContain('Add audio');
  });

  it('stops asking once the file has been handed over', async () => {
    // jsdom cannot decode or play audio; reaching for the decoder at all is
    // the proof the file was found. Give it bytes that are not audio and it
    // must say so, rather than still claiming nothing was opened.
    let audition!: Audition;
    let setLoose!: (l: LooseAudio) => void;
    function Stateful() {
      const [loose, set] = useState<LooseAudio>(new Map());
      setLoose = set;
      return <Harness loose={loose} expose={(a) => (audition = a)} onAddAudio={() => {}} />;
    }
    const { container } = render(<Stateful />);
    await act(async () => {
      await audition.play(track);
    });
    expect(audition.needsAudio).toBe(true);

    await act(async () => {
      setLoose(addLooseFiles(new Map(), [new File(['not audio'], 'AFTERGLOW.AIFF')]));
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });

    expect(audition.needsAudio).toBe(false);
    expect(container.textContent).not.toContain('Only the library is open');
    expect(container.textContent).not.toContain('Add audio');
  });
});
