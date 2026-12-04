import { describe, it, expect } from 'vitest';
import { addLooseFiles, findLoose, looseKey } from './loose';

const file = (name: string, body = name) => new File([body], name);

describe('loose audio', () => {
  it('matches a track to a picked file by the last segment of its path', () => {
    const loose = addLooseFiles(new Map(), [file('Afterglow.aiff')]);
    expect(findLoose(loose, '/Contents/Quadrant/In Order To Dance/Afterglow.aiff')?.name).toBe('Afterglow.aiff');
    expect(findLoose(loose, '/Contents/Quadrant/Other.aiff')).toBeNull();
  });

  it('ignores case, as the drive does', () => {
    const loose = addLooseFiles(new Map(), [file('AFTERGLOW.AIFF')]);
    expect(findLoose(loose, '/Contents/afterglow.aiff')).not.toBeNull();
  });

  // The silent failure this guards against: an accented title that looks
  // identical on screen and never matches.
  it('matches composed and decomposed forms of the same name', () => {
    const loose = addLooseFiles(new Map(), [file('Cafe\u0301.mp3')]);
    expect(findLoose(loose, '/Contents/Caf\u00e9.mp3')).not.toBeNull();
  });

  it('adds to what was already picked rather than replacing it', () => {
    const first = addLooseFiles(new Map(), [file('a.mp3')]);
    const second = addLooseFiles(first, [file('b.mp3')]);
    expect(findLoose(second, 'a.mp3')).not.toBeNull();
    expect(findLoose(second, 'b.mp3')).not.toBeNull();
    // The earlier map is untouched, so React sees a new value.
    expect(findLoose(first, 'b.mp3')).toBeNull();
  });

  it('lets a later pick of the same name win', () => {
    const newer = file('a.mp3', 'new');
    const loose = addLooseFiles(addLooseFiles(new Map(), [file('a.mp3', 'old')]), [newer]);
    expect(findLoose(loose, 'a.mp3')).toBe(newer);
  });

  it('handles Windows separators and nothing at all', () => {
    expect(looseKey('C:\\Music\\Track.WAV')).toBe('track.wav');
    expect(findLoose(undefined, '/Contents/a.mp3')).toBeNull();
    expect(findLoose(new Map(), '')).toBeNull();
  });
});
