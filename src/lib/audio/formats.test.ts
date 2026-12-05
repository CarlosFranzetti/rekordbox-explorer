import { describe, it, expect, beforeEach, vi } from 'vitest';
import { extensionOf, REKORDBOX_FORMATS, unsupportedMessage } from './formats';

describe('extensionOf', () => {
  it('reads the extension, case-insensitively', () => {
    expect(extensionOf('/Contents/A/B.AIFF')).toBe('aiff');
    expect(extensionOf("/Contents/A/B - remix (12in).mp3")).toBe('mp3');
  });
});

describe('formatFor', () => {
  // canPlayType is probed once per extension and cached, so each case needs a
  // fresh module instance.
  async function withCanPlay(answer: (mime: string) => CanPlayTypeResult) {
    vi.resetModules();
    vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockImplementation(answer);
    return import('./formats');
  }

  beforeEach(() => vi.restoreAllMocks());

  it('uses native playback when the browser says it can', async () => {
    const { formatFor } = await withCanPlay(() => 'probably' as CanPlayTypeResult);
    expect(formatFor('/a/b.mp3').playback).toBe('native');
    expect(formatFor('/a/b.flac').playback).toBe('native');
  });

  it('falls back to decoding for AIFF and WAV when the browser refuses', async () => {
    const { formatFor } = await withCanPlay(() => '' as CanPlayTypeResult);
    expect(formatFor('/a/b.aiff').playback).toBe('decode');
    expect(formatFor('/a/b.wav').playback).toBe('decode');
  });

  it('reports formats it can neither play nor decode', async () => {
    const { formatFor, unsupportedMessage } = await withCanPlay(() => '' as CanPlayTypeResult);
    const m4a = formatFor('/a/b.m4a');
    expect(m4a.playback).toBe('unsupported');
    // Must never suggest the file is broken.
    expect(unsupportedMessage(m4a)).toMatch(/track itself is fine/);
    expect(unsupportedMessage(m4a)).toMatch(/ALAC/);
  });

  it('adapts to a build that lacks AAC while keeping MP3', async () => {
    // A Chromium without proprietary codecs — the real reason this is probed
    // at runtime rather than hardcoded.
    const { formatFor } = await withCanPlay((m) =>
      (m.startsWith('audio/mpeg') ? 'probably' : '') as CanPlayTypeResult
    );
    expect(formatFor('/a/b.mp3').playback).toBe('native');
    expect(formatFor('/a/b.m4a').playback).toBe('unsupported');
    expect(formatFor('/a/b.aiff').playback).toBe('decode');
  });

  it('treats an unknown extension as unsupported rather than guessing', async () => {
    const { formatFor } = await withCanPlay(() => 'probably' as CanPlayTypeResult);
    expect(formatFor('/a/b.xyz').playback).toBe('unsupported');
  });

  it('covers every format rekordbox accepts', async () => {
    const { formatFor } = await withCanPlay(
      (m) => (m.includes('aiff') || m.includes('mp4') ? '' : 'probably') as CanPlayTypeResult
    );
    for (const ext of REKORDBOX_FORMATS) {
      const info = formatFor(`/a/b.${ext}`);
      // Either we play it or we say precisely why not — never silence.
      expect(['native', 'decode', 'unsupported']).toContain(info.playback);
      expect(info.label).toBeTruthy();
    }
    // Only the M4A container should be left unsupported in this configuration.
    expect(formatFor('/a/b.aiff').playback).toBe('decode');
    expect(formatFor('/a/b.wav').playback).toBe('native');
    expect(formatFor('/a/b.m4a').playback).toBe('unsupported');
  });
});

describe('an .m4a that fails although the browser plays AAC', () => {
  // Found by playing a real ALAC file: the old message hedged between two
  // formats when the browser had already ruled one of them out.
  it('is named as Apple Lossless, without hedging', () => {
    const message = unsupportedMessage({ extension: 'm4a', label: 'AAC/ALAC', playback: 'native' });
    expect(message).toContain('Apple Lossless (ALAC)');
    expect(message).toContain('will play on a CDJ');
    expect(message).not.toContain('if this is AAC');
  });

  it('still explains both possibilities when the browser has no AAC at all', () => {
    const message = unsupportedMessage({ extension: 'm4a', label: 'AAC/ALAC', playback: 'unsupported' });
    expect(message).toContain('if this is AAC');
  });
});

describe('a file that fails in a format the browser does play', () => {
  // An empty or corrupt .mp3 used to be told "the track itself is fine and
  // will play on a CDJ". It is not fine, and it will not.
  it('is called damaged, not unsupported', () => {
    const message = unsupportedMessage({ extension: 'mp3', label: 'MP3', playback: 'native' });
    expect(message).toMatch(/damaged|cut short/);
    expect(message).not.toMatch(/track itself is fine/);
    expect(message).toMatch(/may not play on a player/);
  });

  it('keeps the reassurance for a format the browser really cannot play', () => {
    const message = unsupportedMessage({ extension: 'wma', label: 'WMA', playback: 'unsupported' });
    expect(message).toMatch(/track itself is fine/);
  });
});
