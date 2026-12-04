import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { BackupsDialog } from './BackupsDialog';
import { cleanup, render } from '@/test/render';
import { MemoryFileSystem, installWriteSupport } from '@/test/fixtures/memory-fs';
import { createVirtualRoot } from '@/lib/virtual-fs';
import { createBackup, listBackups } from '@/lib/usb/backup';
import { resetSettingsForTests, getSettings } from '@/hooks/useSettings';

const DB_PATH = 'PIONEER/rekordbox/export.pdb';

function bytes(seed: number): Uint8Array {
  const out = new Uint8Array(2048);
  for (let i = 0; i < out.length; i++) out[i] = (i * 31 + seed * 7) & 0xff;
  return out;
}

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

beforeEach(() => {
  localStorage.clear();
  resetSettingsForTests();
});
afterEach(cleanup);

describe('BackupsDialog where writing is impossible', () => {
  it('says so plainly and names what works, for a read-only (virtual) drive', async () => {
    // What Firefox and desktop Safari hand us: a directory built from an <input>.
    const file = new File([bytes(1).buffer as ArrayBuffer], 'export.pdb') as File & { webkitRelativePath: string };
    Object.defineProperty(file, 'webkitRelativePath', { value: 'USB/PIONEER/rekordbox/export.pdb' });
    const root = createVirtualRoot([file]);

    render(<BackupsDialog root={root} defaultOpen />);
    await settle();

    const text = dialogText();
    expect(text).toMatch(/can only read the drive/i);
    expect(text).toMatch(/Chrome or Edge on a computer/);
    expect(button('Back up now')!.disabled).toBe(true);
    // No offer to switch on something that cannot work.
    expect(text).not.toMatch(/Back up automatically\?/);
    expect(document.querySelector<HTMLInputElement>('#auto-backup, button#auto-backup')).not.toBeNull();
  });

  it('says so when only a single file was opened (no drive at all)', async () => {
    render(<BackupsDialog root={null} defaultOpen />);
    await settle();

    expect(dialogText()).toMatch(/No drive is open/);
    expect(dialogText()).toMatch(/Chrome or Edge on a computer/);
    expect(button('Back up now')!.disabled).toBe(true);
  });

  it('still lists and verifies backups that are already on a read-only drive, but offers no restore', async () => {
    // Build a drive with a backup, then hide its write methods the way virtual-fs does.
    const undo = installWriteSupport();
    const fs = new MemoryFileSystem();
    fs.seed(DB_PATH, bytes(1));
    await createBackup(fs.root, { reason: 'manual' });
    undo();

    const full = fs.root as unknown as Record<string, unknown>;
    const readOnly = {
      kind: 'directory',
      name: 'USB',
      getDirectoryHandle: (full.getDirectoryHandle as (...a: unknown[]) => unknown).bind(full),
      getFileHandle: (full.getFileHandle as (...a: unknown[]) => unknown).bind(full),
      entries: (full.entries as () => unknown).bind(full),
    } as unknown as FileSystemDirectoryHandle;

    render(<BackupsDialog root={readOnly} defaultOpen />);
    await settle();

    expect(document.querySelectorAll('[data-testid="backup-row"]')).toHaveLength(1);
    expect(button('Restore this backup')!.disabled).toBe(true);
    expect(button('Verify')!.disabled).toBe(false);
    await click(button('Verify'));
    expect(dialogText()).toMatch(/Verified/);
  });
});

describe('BackupsDialog on a drive that can be written', () => {
  let undo: () => void;
  beforeEach(() => {
    undo = installWriteSupport();
  });
  afterEach(() => undo());

  it('offers automatic backups first, off by default, and writes nothing until asked', async () => {
    const fs = new MemoryFileSystem();
    fs.seed(DB_PATH, bytes(1));

    render(<BackupsDialog root={fs.root} defaultOpen />);
    await settle();

    expect(getSettings().autoBackup).toBe(false);
    expect(dialogText()).toMatch(/Back up automatically\?/);
    expect(dialogText()).toMatch(/off until you switch it on/);
    expect(dialogText()).toMatch(/no backups yet/);
    expect(fs.paths()).toEqual([DB_PATH]); // opening the window wrote nothing
  });

  it('"Turn on and back up now" switches the setting on and makes a verified backup', async () => {
    const fs = new MemoryFileSystem();
    fs.seed(DB_PATH, bytes(1));

    render(<BackupsDialog root={fs.root} defaultOpen />);
    await settle();
    await click(button('Turn on and back up now'));

    expect(getSettings().autoBackup).toBe(true);
    expect((await listBackups(fs.root)).sets).toHaveLength(1);
    expect(dialogText()).toMatch(/Two copies were written/);
    expect(dialogText()).toMatch(/each saved in both locations/);
  });

  it('"Not now" hides the offer and does not write', async () => {
    const fs = new MemoryFileSystem();
    fs.seed(DB_PATH, bytes(1));
    render(<BackupsDialog root={fs.root} defaultOpen />);
    await settle();
    await click(button('Not now'));

    expect(dialogText()).not.toMatch(/Back up automatically\?/);
    expect(getSettings().autoBackup).toBe(false);
    expect(fs.paths()).toEqual([DB_PATH]);
  });

  it('restore asks first, says exactly what is replaced, then restores', async () => {
    const fs = new MemoryFileSystem();
    const original = bytes(1);
    fs.seed(DB_PATH, original);
    await createBackup(fs.root, { reason: 'manual' });
    fs.seed(DB_PATH, bytes(2));
    const onRestored = vi.fn();

    render(<BackupsDialog root={fs.root} defaultOpen onRestored={onRestored} />);
    await settle();
    await click(button('Restore this backup'));

    // Nothing has changed yet; the confirmation names the file and the safety net.
    expect(fs.peek(DB_PATH)).toEqual(bytes(2));
    const text = dialogText();
    expect(text).toMatch(/replaces/);
    expect(text).toContain('PIONEER/rekordbox/export.pdb');
    expect(text).toMatch(/what is on\s+the drive now is saved as a new backup/);
    expect(onRestored).not.toHaveBeenCalled();

    await click(button('Cancel'));
    expect(fs.peek(DB_PATH)).toEqual(bytes(2));

    await click(button('Restore this backup'));
    await click(button(/Yes, replace the library/));

    expect(fs.peek(DB_PATH)).toEqual(original);
    expect(onRestored).toHaveBeenCalledTimes(1);
    const { sets } = await listBackups(fs.root);
    expect(sets.some((s) => s.reason === 'pre-restore')).toBe(true);
    expect(dialogText()).toMatch(/Restored export\.pdb/);
  });

  it('refuses a damaged backup, says so, and leaves the live library alone', async () => {
    const fs = new MemoryFileSystem();
    fs.seed(DB_PATH, bytes(1));
    const { set } = await createBackup(fs.root, { reason: 'manual' });
    fs.seed(`RBXPLORER_BACKUPS/${set.id}/export.pdb`, new Uint8Array([1]));
    fs.seed(`PIONEER/rekordbox/RBXPLORER_SAFETY/${set.id}/export.pdb`, new Uint8Array([2]));
    fs.seed(DB_PATH, bytes(2));

    render(<BackupsDialog root={fs.root} defaultOpen />);
    await settle();
    await click(button('Restore this backup'));
    await click(button(/Yes, replace the library/));

    expect(fs.peek(DB_PATH)).toEqual(bytes(2));
    expect(document.querySelector('[role="alert"]')?.textContent).toMatch(/fails its checksum/);
    expect(button('Back up now')!.disabled).toBe(false); // not stuck
  });

  it('does not get stuck when the drive is unplugged while listing', async () => {
    const fs = new MemoryFileSystem();
    fs.seed(DB_PATH, bytes(1));
    await createBackup(fs.root, { reason: 'manual' });
    fs.faults.unplugged = true;

    render(<BackupsDialog root={fs.root} defaultOpen />);
    await settle();

    expect(document.querySelector('[role="alert"]')?.textContent).toMatch(/Could not read the backups/);
    expect(dialogText()).toMatch(/plugged in/);
    expect(button('Try again')).toBeTruthy();

    fs.faults.unplugged = false;
    await click(button('Try again'));
    expect(document.querySelectorAll('[data-testid="backup-row"]')).toHaveLength(1);
  });

  it('reports a failed backup in words and frees the buttons again', async () => {
    const fs = new MemoryFileSystem();
    fs.seed(DB_PATH, bytes(1));
    fs.faults.quotaBytes = bytes(1).length + 50;

    render(<BackupsDialog root={fs.root} defaultOpen />);
    await settle();
    await click(button('Not now'));
    await click(button('Back up now'));

    expect(document.querySelector('[role="alert"]')?.textContent).toMatch(/drive is full/i);
    expect(button('Back up now')!.disabled).toBe(false);
    expect(fs.paths().filter((p) => p.includes('RBXPLORER'))).toEqual([]);
  });

  it('delete needs a confirm and names both folders', async () => {
    const fs = new MemoryFileSystem();
    fs.seed(DB_PATH, bytes(1));
    await createBackup(fs.root, { reason: 'manual' });

    render(<BackupsDialog root={fs.root} defaultOpen />);
    await settle();
    await click(document.querySelector('button[aria-label^="Delete the backup"]') ?? undefined);

    expect(dialogText()).toContain('RBXPLORER_BACKUPS');
    expect(dialogText()).toContain('RBXPLORER_SAFETY');
    expect((await listBackups(fs.root)).sets).toHaveLength(1);

    await click(button('Delete both copies'));
    expect((await listBackups(fs.root)).sets).toHaveLength(0);
  });
});
