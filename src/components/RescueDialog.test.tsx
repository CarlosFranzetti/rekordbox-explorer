import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { RescueDialog } from './RescueDialog';
import { cleanup, render } from '@/test/render';
import { MemoryFileSystem, installWriteSupport } from '@/test/fixtures/memory-fs';
import { createVirtualRoot } from '@/lib/virtual-fs';
import { createZip } from '@/lib/zip';
import { buildRescueZip, contentFromResult } from '@/lib/recovery/rescue-package';
import { rescueDrive } from '@/lib/recovery/rescue';
import * as usbFs from '@/lib/usb/fs';

const real = new Uint8Array(readFileSync(resolve(__dirname, '../test/fixtures/real/export.pdb')));
const DB = 'PIONEER/rekordbox/export.pdb';
const noTags = async () => ({ bytesRead: 0 });

const settle = async () => {
  for (let i = 0; i < 12; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
};
const actions = () =>
  [...document.querySelectorAll('[data-testid="rescue-actions"] button')].map((b) => b.textContent?.trim() ?? '');
const button = (re: RegExp) => [...document.querySelectorAll('button')].find((b) => re.test(b.textContent ?? '')) as HTMLButtonElement;
const dialogText = () => document.querySelector('[role="dialog"]')?.textContent ?? '';
const click = async (el: Element) => {
  await act(async () => {
    (el as HTMLElement).click();
  });
  await settle();
};
const run: typeof rescueDrive = (root, opts) => rescueDrive(root, { ...opts, readTags: noTags });

let undoWrite: (() => void) | null = null;
afterEach(() => {
  cleanup();
  undoWrite?.();
  undoWrite = null;
  vi.restoreAllMocks();
});
beforeEach(() => {
  vi.spyOn(usbFs, 'downloadBytes').mockImplementation(() => {});
});

describe('RescueDialog on a drive this browser can write to', () => {
  it('runs at once, shows the verdict, and makes saving to the drive the one primary action', async () => {
    undoWrite = installWriteSupport();
    const fs = new MemoryFileSystem();
    fs.seed(DB, real);
    render(<RescueDialog root={fs.root} defaultOpen run={run} />);
    await settle();

    const verdict = document.querySelector('[data-testid="rescue-verdict"]')!.textContent ?? '';
    expect(verdict).toMatch(/Tracksall 6/);
    expect(verdict).toMatch(/Playlistsall 2/);
    expect(verdict).toMatch(/Cue pointsnone/);
    expect(verdict).not.toMatch(/pdb|XML|OneLibrary|Engine/);
    expect(actions().slice(0, 2)).toEqual(['Save the rescue to this drive', 'Download the rescue (.zip)']);
    // Exactly one primary: the first, solid button; the zip is outlined.
    expect(button(/Save the rescue/).className).not.toMatch(/border-input/);
    expect(button(/Download the rescue/).className).toMatch(/border/);

    await click(button(/Save the rescue/));
    expect(dialogText()).toMatch(/Saved on the drive and checked/);
    const saved = fs.paths().filter((p) => p.includes('RESCUE_'));
    expect(saved.some((p) => p.endsWith('library.xml'))).toBe(true);
    expect(saved.some((p) => p.endsWith('WHAT-TO-DO.txt'))).toBe(true);
    expect(fs.peek(DB)).toEqual(real);
  });

  it('when the save fails, says so and the zip becomes the primary action', async () => {
    undoWrite = installWriteSupport();
    const fs = new MemoryFileSystem();
    fs.seed(DB, real);
    render(<RescueDialog root={fs.root} defaultOpen run={run} />);
    await settle();
    fs.faults.corruptWritesMatchingPath = /RESCUE_.*library\.xml$/;
    await click(button(/Save the rescue/));
    expect(dialogText()).toMatch(/unfinished folder was removed/);
    expect(actions()[0]).toBe('Download the rescue (.zip)');
    expect(fs.paths().some((p) => p.includes('RESCUE_'))).toBe(false);
  });
});

describe('RescueDialog on a drive it can only read', () => {
  it('offers the zip as the primary action and no save', async () => {
    const file = new File([real], 'export.pdb') as File & { webkitRelativePath: string };
    Object.defineProperty(file, 'webkitRelativePath', { value: 'USB/PIONEER/rekordbox/export.pdb' });
    render(<RescueDialog root={createVirtualRoot([file])} defaultOpen run={run} />);
    await settle();
    expect(actions()[0]).toBe('Download the rescue (.zip)');
    expect(actions()).not.toContain('Save the rescue to this drive');
    await click(button(/Download the rescue/));
    expect(usbFs.downloadBytes).toHaveBeenCalledWith(expect.any(Uint8Array), expect.stringMatching(/^rekordbox-rescue-.*\.zip$/), 'application/zip');
    expect(dialogText()).toMatch(/WHAT-TO-DO\.txt/);
  });
});

describe('Recover from a rescue zip', () => {
  const pick = async (bytes: Uint8Array, name: string) => {
    const input = document.querySelector<HTMLInputElement>('input[aria-label="Rescue zip"]')!;
    const file = new File([new Uint8Array(bytes)], name, { type: 'application/zip' });
    // jsdom's File has no arrayBuffer(); a browser's does.
    Object.defineProperty(file, 'arrayBuffer', { value: async () => bytes.slice().buffer });
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    await act(async () => {
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await settle();
  };

  it('opens a rescue zip, shows its verdict, and hands the library to the viewer', async () => {
    const fs = new MemoryFileSystem();
    fs.seed(DB, real);
    const result = await run(fs.root, {});
    const zip = await buildRescueZip(contentFromResult(result));
    const onOpen = vi.fn();
    render(<RescueDialog root={null} start="zip" defaultOpen onOpenLibrary={onOpen} />);
    await pick(zip.bytes, zip.name);
    expect(document.querySelector('[data-testid="rescue-verdict"]')!.textContent).toMatch(/Tracksall 6/);
    expect(actions()).toContain('Download library.xml');
    await click(button(/Look through your playlists/));
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ tracks: expect.any(Array) }), null);
    expect(onOpen.mock.calls[0][0].tracks).toHaveLength(6);
  });

  it('a foreign zip says so in a sentence and opens nothing', async () => {
    const onOpen = vi.fn();
    render(<RescueDialog root={null} start="zip" defaultOpen onOpenLibrary={onOpen} />);
    await pick(createZip([{ path: 'holiday.jpg', data: new Uint8Array([1, 2, 3]) }]), 'photos.zip');
    expect(document.querySelector('[role="alert"]')!.textContent).toMatch(/not made by the rescue in this app/);
    expect(document.querySelector('[data-testid="rescue-verdict"]')).toBeNull();
    expect(onOpen).not.toHaveBeenCalled();
  });
});
