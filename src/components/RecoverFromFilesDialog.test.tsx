import { describe, it, expect, afterEach, vi } from 'vitest';
import { act } from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { RecoverFromFilesDialog } from './RecoverFromFilesDialog';
import { render, cleanup } from '@/test/render';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const ENGINE = new Uint8Array(readFileSync(resolve(__dirname, '../test/fixtures/engine-m.db')));

// jsdom's File has no arrayBuffer(); browsers all do.
function file(name: string, bytes: Uint8Array): File {
  const f = new File([bytes as BlobPart], name);
  const buf = (b: Uint8Array) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
  Object.defineProperty(f, 'arrayBuffer', { value: async () => buf(bytes) });
  Object.defineProperty(f, 'slice', {
    value: (s = 0, e?: number) => ({ arrayBuffer: async () => buf(bytes.subarray(s, e)) }),
  });
  return f;
}

const button = (c: HTMLElement, text: string) =>
  [...c.querySelectorAll('button')].find((b) => b.textContent?.includes(text)) as HTMLButtonElement;

async function open(container: HTMLElement) {
  await act(async () => {
    button(container, 'Recover playlists from the database files').click();
  });
}

async function pick(container: HTMLElement, files: File[]) {
  const input = container.querySelector('input[type=file]') as HTMLInputElement;
  Object.defineProperty(input, 'files', { value: files, configurable: true });
  await act(async () => {
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  // Reading and decoding the files is async; wait for the busy label to go.
  await vi.waitFor(() => expect(container.textContent).not.toContain('Reading the files'), { timeout: 5000 });
  await act(async () => {});
}

describe('RecoverFromFilesDialog', () => {
  it('opens as a dialog, explains where the files live, and takes any file type', async () => {
    render(<RecoverFromFilesDialog />);
    const container = document.body;
    await open(container);
    expect(container.querySelector('[role=dialog]')).not.toBeNull();
    const text = container.textContent ?? '';
    expect(text).toContain('PIONEER/rekordbox/export.pdb');
    expect(text).toContain('PIONEER/rekordbox/exportLibrary.db');
    expect(text).toContain('Engine Library/Database2/m.db');
    expect(text).toContain('Nothing is written to your drive');
    const input = container.querySelector('input[type=file]') as HTMLInputElement;
    expect(input.multiple).toBe(true);
    // iOS greys out .db and .pdb under most accept strings.
    expect(input.hasAttribute('accept')).toBe(false);
    await act(async () => button(container, 'Close').click());
    expect(container.querySelector('[role=dialog]')).toBeNull();
  });

  it('lists what it recognised, recovers the playlists, and downloads XML under the typed drive name', async () => {
    let blob: Blob | undefined;
    const createUrl = vi.fn((b: Blob) => ((blob = b), 'blob:x'));
    Object.defineProperty(URL, 'createObjectURL', { value: createUrl, configurable: true });
    Object.defineProperty(URL, 'revokeObjectURL', { value: vi.fn(), configurable: true });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    render(<RecoverFromFilesDialog />);
    const container = document.body;
    await open(container);
    await pick(container, [file('m 2.db', ENGINE), file('holiday.jpg', new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3]))]);

    expect(container.querySelector('[data-testid=recognised]')?.textContent).toContain('Engine Library/Database2/m.db');
    expect(container.querySelector('[data-testid=ignored]')?.textContent).toContain('holiday.jpg');
    expect(container.textContent).toContain('Recovered 2 playlists and 3 tracks');
    expect(container.textContent).toContain('not');
    expect(container.textContent).toContain('checked');

    const name = container.querySelector('#recover-volume') as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => {
      setter.call(name, 'LOS02');
      name.dispatchEvent(new Event('input', { bubbles: true }));
    });

    await act(async () => button(container, 'Download recovered playlists').click());
    expect(click).toHaveBeenCalledOnce();
    const xml = new TextDecoder().decode(await blobBytes(blob!));
    expect(xml).toContain('Name="Warmup"');
    expect(xml).toContain('/Volumes/LOS02/');
  });

  it('says plainly that nothing was read when no file is a library file', async () => {
    render(<RecoverFromFilesDialog />);
    const container = document.body;
    await open(container);
    await pick(container, [file('holiday.jpg', new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3]))]);
    expect(container.textContent).toContain('nothing was read');
    expect(container.textContent).toContain('Your drive was not touched');
    expect(container.textContent).not.toContain('Download recovered playlists');
  });
});

// jsdom's Blob cannot be read back with arrayBuffer() either.
function blobBytes(b: Blob): Promise<ArrayBuffer> {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result as ArrayBuffer);
    r.onerror = () => rej(r.error);
    r.readAsArrayBuffer(b);
  });
}
