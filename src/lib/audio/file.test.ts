import { describe, expect, it, vi } from 'vitest';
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

  it('keeps exact paths for a USB itself named Contents', async () => {
    const audio = file('Contents/Contents/Artist/song.mp3');
    expect(await fileAtPath(createVirtualRoot([audio]), '/Contents/Artist/song.mp3')).toBe(audio);
  });

  it('plays from Contents without requiring individual files', async () => {
    const audio = file('Contents/Artist/song.mp3');
    expect(await fileAtPath(createVirtualRoot([audio]), '/Contents/Artist/song.mp3')).toBe(audio);
  });

  it('does not substitute another artist’s file with the same name', async () => {
    const audio = file('Contents/Other Artist/song.mp3');
    await expect(fileAtPath(createVirtualRoot([audio]), '/Contents/Artist/song.mp3')).rejects.toThrow('Could not find “Artist”');
  });

  const name = 'Traumer - 100system (Original Mix).aiff';
  const savedPath = `/Contents/Traumer/Elements _ Traumer/${name}`;

  it('uses the selected AIFF when the picker includes an extra leading folder', async () => {
    const audio = file(`Files/USB/Contents/Traumer/Elements _ Traumer/${name}`);
    expect(await fileAtPath(createVirtualRoot([audio]), savedPath)).toBe(audio);
  });

  it('finds a unique artist and filename when the album directory differs', async () => {
    const audio = file(`Contents/Traumer/Elements - Traumer/${name}`);
    expect(await fileAtPath(createVirtualRoot([audio]), savedPath)).toBe(audio);
  });

  it('refuses ambiguous artist and filename matches', async () => {
    const files = ['First', 'Second'].map(album => file(`Contents/Traumer/${album}/${name}`));
    await expect(fileAtPath(createVirtualRoot(files), savedPath)).rejects.toThrow();
  });

  it('distinguishes a permission failure from a missing file', async () => {
    const root = { name: 'USB', getDirectoryHandle: vi.fn().mockRejectedValue(new DOMException('Denied', 'NotAllowedError')) } as unknown as FileSystemDirectoryHandle;
    await expect(fileAtPath(root, '/Contents/Artist/song.mp3')).rejects.toThrow('Access to “USB/Contents” was denied');
  });

  it('reports a file that exists but cannot be read from the USB', async () => {
    const root = { name: 'Contents', getDirectoryHandle: vi.fn().mockRejectedValue(new DOMException('Missing', 'NotFoundError')), getFileHandle: vi.fn().mockResolvedValue({
      getFile: vi.fn().mockRejectedValue(new DOMException('Disconnected', 'NotReadableError')),
    }) } as unknown as FileSystemDirectoryHandle;
    await expect(fileAtPath(root, '/Contents/song.mp3')).rejects.toThrow('could not read “Contents/song.mp3” (NotReadableError)');
  });

});
