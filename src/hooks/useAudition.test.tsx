import { act, useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { render, cleanup } from '@/test/render';
import { createVirtualRoot } from '@/lib/virtual-fs';
import { useAudition } from './useAudition';
import type { Track } from '@/types/rekordbox';

vi.mock('@/lib/audio/formats', () => ({
  formatFor: () => ({ playback: 'native', extension: 'mp3', label: 'MP3' }),
  unsupportedMessage: () => 'Unsupported',
}));
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('automatically plays after connecting a folder and reuses it for the next track', async () => {
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  const createObjectURL = vi.fn(() => 'blob:audio');
  vi.stubGlobal('URL', { createObjectURL, revokeObjectURL: vi.fn() });
  const tracks = [1, 2].map((id) => ({ id, title: `Track ${id}`, duration: 10,
    filePath: `/Contents/Artist/${id}.mp3` } as Track));
  const files = tracks.map((t) => {
    const file = new File(['audio'], `${t.id}.mp3`);
    Object.defineProperty(file, 'webkitRelativePath', { value: t.filePath.slice(1) });
    return file;
  });
  let audition!: ReturnType<typeof useAudition>;
  let connect!: (root: FileSystemDirectoryHandle) => void;
  function Harness() {
    const [root, setRoot] = useState<FileSystemDirectoryHandle | null>(null);
    connect = setRoot;
    audition = useAudition(root, tracks);
    return null;
  }
  render(<Harness />);
  await act(async () => { await audition.play(tracks[0]); });
  expect(audition.needsAudio).toBe(true);
  const deniedRoot = {
    name: 'Contents',
    getDirectoryHandle: vi.fn().mockRejectedValue(new DOMException('Denied', 'NotAllowedError')),
  } as unknown as FileSystemDirectoryHandle;
  await act(async () => { connect(deniedRoot); });
  expect(audition.error).toContain('Access to “Contents/Contents” was denied');
  expect(audition.needsAudio).toBe(true);
  expect(audition.playing).toBe(false);
  await act(async () => { connect(createVirtualRoot(files)); });
  expect(audition.playing).toBe(true);
  expect(audition.needsAudio).toBe(false);
  expect(createObjectURL).toHaveBeenLastCalledWith(files[0]);
  await act(async () => { audition.next(); });
  expect(audition.track?.id).toBe(2);
  expect(audition.playing).toBe(true);
  expect(createObjectURL).toHaveBeenLastCalledWith(files[1]);
  expect(play).toHaveBeenCalledTimes(2);
});

it.each(['USB lookup', 'native playback'])('recovers from stalled %s and ignores late completion', async (stage) => {
  vi.useFakeTimers();
  try {
    const file = new File(['audio'], 'test.mp3');
    const lookup = vi.fn().mockResolvedValue({ getFile: async () => file });
    const root = { name: 'Contents', getFileHandle: lookup } as unknown as FileSystemDirectoryHandle;
    const track = { id: 1, filePath: '/test.mp3' } as Track;
    const nativePlay = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
    vi.stubGlobal('URL', { createObjectURL: () => 'blob:test', revokeObjectURL: vi.fn() });
    let finish!: () => void;
    if (stage === 'USB lookup') {
      lookup.mockReturnValueOnce(new Promise(resolve => {
        finish = () => resolve({ getFile: async () => file });
      }));
    } else {
      nativePlay.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    }
    let player!: ReturnType<typeof useAudition>;
    function Harness() { player = useAudition(root, [track]); return null; }
    render(<Harness />);
    await act(async () => { void player.play(track); });
    expect(player.loading).toBe(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
    expect(player.loading).toBe(false);
    expect(player.playing).toBe(false);
    expect(player.error).toContain('retry');
    await act(async () => { finish(); });
    expect(player.playing).toBe(false);
    await act(async () => { await player.toggle(); });
    expect(player.playing).toBe(true);
    expect(player.error).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});
