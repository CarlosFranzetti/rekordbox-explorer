import { describe, it, expect } from 'vitest';
import { isAudioFileName, tracksFromFolder } from './folder-tracks';
import type { FileEntry } from '@/types/rekordbox';

const entry = (name: string, isDirectory = false): FileEntry => ({
  name,
  path: name,
  isDirectory,
  handle: {} as FileSystemHandle,
});

describe('tracksFromFolder', () => {
  it('queues the audio files and leaves everything else out', () => {
    const tracks = tracksFromFolder(
      [entry('Sub', true), entry('a.mp3'), entry('cover.jpg'), entry('b.AIFF'), entry('notes.txt')],
      ['MUSIC']
    );
    expect(tracks.map((t) => t.title)).toEqual(['a.mp3', 'b.AIFF']);
  });

  // The player finds a file by walking this path down from the opened folder.
  it('addresses each file from the opened folder, not including its own name', () => {
    const [track] = tracksFromFolder([entry('Halo.flac')], ['MUSIC', 'Albums', 'Lemonade']);
    expect(track.filePath).toBe('/Albums/Lemonade/Halo.flac');
    expect(tracksFromFolder([entry('x.wav')], ['MUSIC'])[0].filePath).toBe('/x.wav');
  });

  it('never reuses an id a library track could have', () => {
    const tracks = tracksFromFolder([entry('a.mp3'), entry('b.mp3')], ['M']);
    expect(tracks.every((t) => t.id < 0)).toBe(true);
    expect(new Set(tracks.map((t) => t.id)).size).toBe(2);
  });

  it('offers a file the browser may not decode, so that it can say why', () => {
    // ALAC lives in .m4a; hiding it would be the silent failure.
    expect(isAudioFileName('Track.m4a')).toBe(true);
    expect(isAudioFileName('TRACK.AIF')).toBe(true);
    expect(isAudioFileName('export.pdb')).toBe(false);
    expect(isAudioFileName('noextension')).toBe(false);
  });
});
