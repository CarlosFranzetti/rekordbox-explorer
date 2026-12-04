import { describe, it, expect, afterEach, vi } from 'vitest';
import { act } from 'react';
import { FileBrowser } from './FileBrowser';
import { render, cleanup } from '@/test/render';
import type { FileEntry } from '@/types/rekordbox';

afterEach(cleanup);

const entry = (name: string, isDirectory = false): FileEntry => ({
  name,
  path: name,
  isDirectory,
  size: 10,
  handle: { name } as unknown as FileSystemHandle,
});

const rowNamed = (container: HTMLElement, name: string) =>
  Array.from(container.querySelectorAll('tbody tr')).find((r) => r.textContent?.includes(name)) as HTMLElement;

describe('FileBrowser', () => {
  it('plays a song on one click and opens a folder on one click', () => {
    const onPlay = vi.fn();
    const onNavigate = vi.fn();
    const { container } = render(
      <FileBrowser
        entries={[entry('Sets', true), entry('Afterglow.aiff'), entry('cover.jpg')]}
        path={['USB']}
        onNavigate={onNavigate}
        onNavigateUp={() => {}}
        onPlay={onPlay}
      />
    );
    act(() => rowNamed(container, 'Afterglow.aiff').click());
    expect(onPlay).toHaveBeenCalledWith('Afterglow.aiff');
    act(() => rowNamed(container, 'Sets').click());
    expect(onNavigate).toHaveBeenCalledTimes(1);
    // A picture is not a song.
    act(() => rowNamed(container, 'cover.jpg').click());
    expect(onPlay).toHaveBeenCalledTimes(1);
  });

  it('marks the file that is playing', () => {
    const { container } = render(
      <FileBrowser
        entries={[entry('a.mp3'), entry('b.mp3')]}
        path={['USB']}
        onNavigate={() => {}}
        onNavigateUp={() => {}}
        onPlay={() => {}}
        nowPlaying="b.mp3"
      />
    );
    expect(rowNamed(container, 'b.mp3').querySelector('[aria-label="Playing"]')).not.toBeNull();
    expect(rowNamed(container, 'a.mp3').querySelector('[aria-label="Playing"]')).toBeNull();
  });
});
