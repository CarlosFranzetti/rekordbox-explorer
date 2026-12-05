import { describe, it, expect, afterEach, vi } from 'vitest';
import { picksAreCopied } from './device';

const pointer = (coarse: boolean) =>
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query: string) => ({ matches: coarse && query.includes('coarse'), media: query }) as MediaQueryList
  );

afterEach(() => {
  vi.restoreAllMocks();
  delete (window as unknown as Record<string, unknown>).showDirectoryPicker;
});

describe('picksAreCopied', () => {
  // An iPhone: a finger, and no way to read a folder in place. Handing it a
  // whole stick copies every track first, which looks exactly like a hang.
  it('is true for a touch device with no folder picker', () => {
    pointer(true);
    expect(picksAreCopied()).toBe(true);
  });

  it('is false for a desktop browser, which reads a folder where it is', () => {
    pointer(false);
    expect(picksAreCopied()).toBe(false);
  });

  it('is false for a touch device that does have the folder picker', () => {
    pointer(true);
    (window as unknown as Record<string, unknown>).showDirectoryPicker = () => {};
    expect(picksAreCopied()).toBe(false);
  });
});
