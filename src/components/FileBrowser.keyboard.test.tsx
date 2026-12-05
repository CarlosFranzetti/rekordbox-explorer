import { describe, it, expect, afterEach, vi } from 'vitest';
import { act } from 'react';
import { FileBrowser } from './FileBrowser';
import { render, cleanup } from '@/test/render';
import type { FileEntry } from '@/types/rekordbox';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const entry = (name: string, isDirectory = false): FileEntry => ({
  name,
  path: name,
  isDirectory,
  size: 10,
  handle: { name } as unknown as FileSystemHandle,
});

const rowNamed = (container: HTMLElement, name: string) =>
  Array.from(container.querySelectorAll('tbody tr')).find((r) => r.textContent?.includes(name)) as HTMLElement;

const press = (el: Element, key: string) =>
  act(() => {
    el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  });

const click = (el: Element, detail: number) =>
  act(() => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail }));
  });

describe('FileBrowser double-click', () => {
  it('ignores the second click of a double-click on a folder, then takes a later single click', () => {
    const onPlay = vi.fn();
    const onNavigate = vi.fn();
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const { container } = render(
      <FileBrowser
        entries={[entry('Sets', true), entry('Afterglow.aiff')]}
        path={['USB']}
        onNavigate={onNavigate}
        onNavigateUp={() => {}}
        onPlay={onPlay}
      />,
    );
    click(rowNamed(container, 'Sets'), 1);
    expect(onNavigate).toHaveBeenCalledTimes(1);
    // The folder's contents have replaced the list; the pointer is now over a song.
    now += 60;
    click(rowNamed(container, 'Afterglow.aiff'), 2);
    expect(onPlay).not.toHaveBeenCalled();
    expect(onNavigate).toHaveBeenCalledTimes(1);

    // Even a fast second click that the browser counted as a first.
    now += 60;
    click(rowNamed(container, 'Afterglow.aiff'), 1);
    expect(onPlay).not.toHaveBeenCalled();

    now += 1000;
    click(rowNamed(container, 'Afterglow.aiff'), 1);
    expect(onPlay).toHaveBeenCalledWith('Afterglow.aiff');
  });

  it('does not play a song twice on a double-click', () => {
    const onPlay = vi.fn();
    const { container } = render(
      <FileBrowser entries={[entry('a.mp3')]} path={['USB']} onNavigate={() => {}} onNavigateUp={() => {}} onPlay={onPlay} />,
    );
    click(rowNamed(container, 'a.mp3'), 1);
    click(rowNamed(container, 'a.mp3'), 2);
    expect(onPlay).toHaveBeenCalledTimes(1);
  });
});

describe('FileBrowser keyboard', () => {
  it('Enter enters a folder and plays an audio file; Space does the same', () => {
    const onPlay = vi.fn();
    const onNavigate = vi.fn();
    const { container } = render(
      <FileBrowser
        entries={[entry('Sets', true), entry('a.mp3'), entry('cover.jpg')]}
        path={['USB']}
        onNavigate={onNavigate}
        onNavigateUp={() => {}}
        onPlay={onPlay}
      />,
    );
    press(rowNamed(container, 'Sets'), 'Enter');
    expect(onNavigate).toHaveBeenCalledTimes(1);
    press(rowNamed(container, 'a.mp3'), 'Enter');
    expect(onPlay).toHaveBeenCalledWith('a.mp3');
    press(rowNamed(container, 'a.mp3'), ' ');
    expect(onPlay).toHaveBeenCalledTimes(2);
    press(rowNamed(container, 'cover.jpg'), 'Enter');
    expect(onPlay).toHaveBeenCalledTimes(2);
  });

  it('has one tab stop and arrows move between rows', () => {
    const { container } = render(
      <FileBrowser
        entries={[entry('a.mp3'), entry('b.mp3'), entry('c.mp3')]}
        path={['USB']}
        onNavigate={() => {}}
        onNavigateUp={() => {}}
        onPlay={() => {}}
      />,
    );
    const rows = () => Array.from(container.querySelectorAll<HTMLElement>('tbody tr'));
    expect(rows().filter((r) => r.tabIndex === 0)).toHaveLength(1);
    act(() => rows()[0].focus());
    press(document.activeElement!, 'ArrowDown');
    expect(document.activeElement).toBe(rows()[1]);
    press(document.activeElement!, 'End');
    expect(document.activeElement).toBe(rows()[2]);
    press(document.activeElement!, 'Home');
    expect(document.activeElement).toBe(rows()[0]);
    expect(rows().filter((r) => r.tabIndex === 0)).toEqual([rows()[0]]);
  });

  it('names the Up button', () => {
    const { container } = render(
      <FileBrowser entries={[]} path={['USB', 'Music']} onNavigate={() => {}} onNavigateUp={() => {}} />,
    );
    expect(container.querySelector('button')!.getAttribute('aria-label')).toBe('Go up one folder');
  });

  it('says when there are files but none that play', () => {
    const { container } = render(
      <FileBrowser
        entries={[entry('cover.jpg'), entry('notes.txt')]}
        path={['USB']}
        onNavigate={() => {}}
        onNavigateUp={() => {}}
        onPlay={() => {}}
      />,
    );
    expect(container.textContent).toContain('No music files here that this browser can play.');
  });

  it('does not say it where there is something to open or play', () => {
    const { container } = render(
      <FileBrowser
        entries={[entry('Sets', true), entry('cover.jpg')]}
        path={['USB']}
        onNavigate={() => {}}
        onNavigateUp={() => {}}
        onPlay={() => {}}
      />,
    );
    expect(container.textContent).not.toContain('No music files here');
  });
});
