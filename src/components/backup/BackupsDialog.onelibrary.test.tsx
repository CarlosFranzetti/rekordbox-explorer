import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { BackupsDialog } from './BackupsDialog';
import { cleanup, render } from '@/test/render';
import { MemoryFileSystem, installWriteSupport } from '@/test/fixtures/memory-fs';
import { createBackup } from '@/lib/usb/backup';
import { resetSettingsForTests } from '@/hooks/useSettings';

const downloads: { data: Uint8Array; filename: string }[] = [];
vi.mock('@/lib/usb/fs', async () => {
  const actual = await vi.importActual<typeof import('@/lib/usb/fs')>('@/lib/usb/fs');
  return {
    ...actual,
    downloadBytes: (data: ArrayBuffer | Uint8Array, filename: string) => {
      downloads.push({ data: data instanceof Uint8Array ? data : new Uint8Array(data), filename });
    },
  };
});

const DIR = 'PIONEER/rekordbox';
const bytes = (seed: number) => {
  const out = new Uint8Array(1024);
  for (let i = 0; i < out.length; i++) out[i] = (i * 31 + seed * 7) & 0xff;
  return out;
};

const settle = async () => {
  for (let i = 0; i < 8; i++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
};
const button = (label: string | RegExp) =>
  [...document.querySelectorAll('button')].find((b) =>
    typeof label === 'string' ? b.textContent?.trim() === label : label.test(b.textContent ?? '')
  ) as HTMLButtonElement | undefined;
const click = async (el: Element | undefined) => {
  if (!el) throw new Error('button not found');
  await act(async () => {
    (el as HTMLElement).click();
  });
  await settle();
};
const dialogText = () => document.querySelector('[role="dialog"]')?.textContent ?? '';

let undo: () => void;
beforeEach(() => {
  localStorage.clear();
  resetSettingsForTests();
  downloads.length = 0;
  undo = installWriteSupport();
});
afterEach(() => {
  cleanup();
  undo();
});

describe('BackupsDialog and OneLibrary', () => {
  it('says in plain words what each backup holds, and recommends a copy off the stick', async () => {
    const fs = new MemoryFileSystem();
    fs.seed(`${DIR}/export.pdb`, bytes(1));
    fs.seed(`${DIR}/exportLibrary.db`, bytes(2));
    await createBackup(fs.root, { reason: 'manual' });

    render(<BackupsDialog root={fs.root} defaultOpen />);
    await settle();
    const row = document.querySelector('[data-testid="backup-row"]')!.textContent!;
    expect(row).toContain('Library for older players');
    expect(row).toContain('Library for newer players (OneLibrary)');
    expect(document.querySelector('[data-testid="offsite-hint"]')!.textContent).toMatch(
      /if the drive fails they go with it.*Download all as \.zip/
    );
  });

  it('shows only the older-players label for a snapshot that has no OneLibrary', async () => {
    const fs = new MemoryFileSystem();
    fs.seed(`${DIR}/export.pdb`, bytes(1));
    await createBackup(fs.root, { reason: 'manual' });
    render(<BackupsDialog root={fs.root} defaultOpen />);
    await settle();
    const row = document.querySelector('[data-testid="backup-row"]')!.textContent!;
    expect(row).toContain('Library for older players');
    expect(row).not.toContain('OneLibrary)');
  });

  it('restore confirm for a .pdb-only backup says the newer library is not in it and is left as it is', async () => {
    const fs = new MemoryFileSystem();
    fs.seed(`${DIR}/export.pdb`, bytes(1));
    await createBackup(fs.root, { reason: 'manual' });
    fs.seed(`${DIR}/exportLibrary.db`, bytes(5));

    render(<BackupsDialog root={fs.root} defaultOpen />);
    await settle();
    await click(button('Restore this backup'));
    const scope = document.querySelector('[data-testid="restore-scope"]')!.textContent!;
    expect(scope).toMatch(/not in this backup/);
    expect(scope).toMatch(/left exactly as it is/);

    await click(button(/Yes, replace the library/));
    expect(fs.peek(`${DIR}/exportLibrary.db`)).toEqual(bytes(5));
  });

  it('restore confirm for a OneLibrary backup without a journal says a leftover one is removed, and reports it', async () => {
    const fs = new MemoryFileSystem();
    fs.seed(`${DIR}/exportLibrary.db`, bytes(1));
    await createBackup(fs.root, { reason: 'manual' });
    fs.seed(`${DIR}/exportLibrary.db`, bytes(2));
    fs.seed(`${DIR}/exportLibrary.db-wal`, bytes(3));

    render(<BackupsDialog root={fs.root} defaultOpen />);
    await settle();
    await click(button('Restore this backup'));
    expect(document.querySelector('[data-testid="restore-scope"]')!.textContent).toMatch(
      /exportLibrary\.db-wal or exportLibrary\.db-shm, so any on the drive is removed/
    );
    await click(button(/Yes, replace the library/));
    expect(fs.peek(`${DIR}/exportLibrary.db`)).toEqual(bytes(1));
    expect(fs.peek(`${DIR}/exportLibrary.db-wal`)).toBeNull();
    expect(dialogText()).toMatch(/Removed exportLibrary\.db-wal/);
  });

  it('"Download .zip" includes the OneLibrary files', async () => {
    const fs = new MemoryFileSystem();
    for (const [i, name] of ['export.pdb', 'exportLibrary.db', 'exportLibrary.db-wal', 'exportLibrary.db-shm'].entries()) {
      fs.seed(`${DIR}/${name}`, bytes(i));
    }
    await createBackup(fs.root, { reason: 'manual' });
    render(<BackupsDialog root={fs.root} defaultOpen />);
    await settle();
    await click(button('Download all as .zip'));

    expect(downloads).toHaveLength(1);
    // A stored ZIP keeps names as plain bytes.
    const text = new TextDecoder('latin1').decode(downloads[0].data);
    for (const name of ['export.pdb', 'exportLibrary.db', 'exportLibrary.db-wal', 'exportLibrary.db-shm']) {
      expect(text).toContain(`/${name}`);
    }
  });
});
