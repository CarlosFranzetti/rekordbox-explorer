import { describe, expect, it } from 'vitest';
import { createVirtualRoot } from '../virtual-fs';
import { fileAtPath } from './file';

function file(path: string) {
  const result = new File(['audio'], path.split('/').pop()!);
  Object.defineProperty(result, 'webkitRelativePath', { value: path });
  return result;
}

describe('exported audio paths', () => {
  it('plays from a selected USB root', async () => {
    const audio = file('USB/Contents/Artist/song.mp3');
    expect(await fileAtPath(createVirtualRoot([audio]), '/Contents/Artist/song.mp3')).toBe(audio);
  });

  it('plays from Contents without requiring individual files', async () => {
    const audio = file('Contents/Artist/song.mp3');
    expect(await fileAtPath(createVirtualRoot([audio]), '/Contents/Artist/song.mp3')).toBe(audio);
  });

  it('does not substitute another artist’s file with the same name', async () => {
    const audio = file('Contents/Other Artist/song.mp3');
    expect(await fileAtPath(createVirtualRoot([audio]), '/Contents/Artist/song.mp3')).toBeNull();
  });
});
