import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { TrackTable } from './TrackTable';
import { render, cleanup } from '@/test/render';
import type { Track } from '@/types/rekordbox';

const track = (id: number): Track => ({
  id,
  title: `Track ${id}`,
  artist: 'Artist',
  album: 'Album',
  genre: 'House',
  duration: 300,
  bpm: 124,
  key: '8A',
  rating: 0,
  bitrate: 320,
  filePath: `/Contents/${id}.mp3`,
  dateAdded: new Date(0),
});

const many = (n: number) => Array.from({ length: n }, (_, i) => track(i + 1));

const base = {
  sortColumn: 'title' as const,
  sortDirection: 'asc' as const,
  hiddenColumns: [] as string[],
};

const rows = (c: HTMLElement) => Array.from(c.querySelectorAll<HTMLElement>('tbody tr[data-row]'));
const press = (el: Element, key: string, init: KeyboardEventInit = {}) =>
  act(() => {
    el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }));
  });
const focused = () => document.activeElement as HTMLElement;

describe('TrackTable keyboard', () => {
  beforeEach(() => localStorage.clear());
  afterEach(cleanup);

  it('puts exactly one row of 5,000 in the tab order', () => {
    const { container } = render(<TrackTable {...base} tracks={many(5000)} onSort={vi.fn()} onPlay={vi.fn()} />);
    const tabbable = rows(container).filter((r) => r.tabIndex === 0);
    expect(tabbable).toHaveLength(1);
    expect(tabbable[0].dataset.index).toBe('0');
  });

  it('starts the tab stop on the playing row', () => {
    const { container } = render(
      <TrackTable {...base} tracks={many(50)} onSort={vi.fn()} onPlay={vi.fn()} nowPlayingId={7} />,
    );
    expect(rows(container).filter((r) => r.tabIndex === 0).map((r) => r.dataset.index)).toEqual(['6']);
  });

  it('plays the 4th track after ArrowDown three times and Enter', () => {
    const onPlay = vi.fn();
    const tracks = many(5000);
    const { container } = render(<TrackTable {...base} tracks={tracks} onSort={vi.fn()} onPlay={onPlay} />);
    act(() => rows(container)[0].focus());
    for (let i = 0; i < 3; i++) press(focused(), 'ArrowDown');
    expect(focused().dataset.index).toBe('3');
    press(focused(), 'Enter');
    expect(onPlay).toHaveBeenCalledTimes(1);
    expect(onPlay).toHaveBeenCalledWith(tracks[3]);
  });

  it('leaves Space to the app-wide play/pause, and marks rows for "go to current track"', () => {
    const onPlay = vi.fn();
    const { container } = render(<TrackTable {...base} tracks={many(10)} onSort={vi.fn()} onPlay={onPlay} />);
    act(() => rows(container)[2].focus());
    const event = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true });
    act(() => {
      focused().dispatchEvent(event);
    });
    expect(event.defaultPrevented).toBe(false);
    expect(onPlay).not.toHaveBeenCalled();
    expect(rows(container).every((r) => r.hasAttribute('data-track-row'))).toBe(true);
  });

  it('keeps the roving stop on the last focused row', () => {
    const { container } = render(<TrackTable {...base} tracks={many(50)} onSort={vi.fn()} onPlay={vi.fn()} />);
    act(() => rows(container)[0].focus());
    press(focused(), 'ArrowDown');
    press(focused(), 'ArrowDown');
    expect(rows(container).filter((r) => r.tabIndex === 0).map((r) => r.dataset.index)).toEqual(['2']);
  });

  it('End focuses the last of 5,000 rows, drawn, and Home comes back', () => {
    const { container } = render(<TrackTable {...base} tracks={many(5000)} onSort={vi.fn()} onPlay={vi.fn()} />);
    act(() => rows(container)[0].focus());
    press(focused(), 'End');
    expect(focused().dataset.index).toBe('4999');
    expect(focused().getAttribute('aria-rowindex')).toBe('5001');
    expect(container.contains(focused())).toBe(true);
    // Windowed: the first row is no longer in the document.
    expect(rows(container).some((r) => r.dataset.index === '0')).toBe(false);
    press(focused(), 'Home');
    expect(focused().dataset.index).toBe('0');
  });

  it('PageDown moves by a screenful and PageUp back', () => {
    const { container } = render(<TrackTable {...base} tracks={many(5000)} onSort={vi.fn()} onPlay={vi.fn()} />);
    act(() => rows(container)[0].focus());
    press(focused(), 'PageDown');
    expect(Number(focused().dataset.index)).toBeGreaterThan(5);
    press(focused(), 'PageUp');
    expect(focused().dataset.index).toBe('0');
  });

  it('stops at the ends instead of wrapping', () => {
    const { container } = render(<TrackTable {...base} tracks={many(3)} onSort={vi.fn()} onPlay={vi.fn()} />);
    act(() => rows(container)[0].focus());
    press(focused(), 'ArrowUp');
    expect(focused().dataset.index).toBe('0');
    press(focused(), 'End');
    press(focused(), 'ArrowDown');
    expect(focused().dataset.index).toBe('2');
  });

  it('does nothing on Enter when the table cannot play', () => {
    const { container } = render(<TrackTable {...base} tracks={many(3)} onSort={vi.fn()} />);
    act(() => rows(container)[0].focus());
    expect(() => press(focused(), 'Enter')).not.toThrow();
  });
});

describe('TrackTable headers by keyboard', () => {
  beforeEach(() => localStorage.clear());
  afterEach(cleanup);

  const th = (c: HTMLElement, label: string) =>
    Array.from(c.querySelectorAll<HTMLElement>('thead th')).find((h) => h.textContent === label)!;

  it('sorts on Enter and on Space', () => {
    const onSort = vi.fn();
    const { container } = render(<TrackTable {...base} tracks={many(3)} onSort={onSort} />);
    expect(th(container, 'Artist').tabIndex).toBe(0);
    press(th(container, 'Artist'), 'Enter');
    press(th(container, 'BPM'), ' ');
    expect(onSort.mock.calls).toEqual([['artist'], ['bpm']]);
  });

  it('reports the sort in aria-sort', () => {
    const { container } = render(<TrackTable {...base} tracks={many(3)} onSort={vi.fn()} />);
    expect(th(container, 'Title').getAttribute('aria-sort')).toBe('ascending');
    expect(th(container, 'Artist').getAttribute('aria-sort')).toBe('none');
    cleanup();
    const again = render(
      <TrackTable {...base} sortColumn="artist" sortDirection="desc" tracks={many(3)} onSort={vi.fn()} />,
    );
    expect(th(again.container, 'Artist').getAttribute('aria-sort')).toBe('descending');
    expect(th(again.container, 'Title').getAttribute('aria-sort')).toBe('none');
  });
});
