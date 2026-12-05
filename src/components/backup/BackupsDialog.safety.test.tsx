import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { BackupsDialog } from './BackupsDialog';
import { cleanup, render } from '@/test/render';
import { MemoryFileSystem, installWriteSupport } from '@/test/fixtures/memory-fs';
import { MAX_BACKUP_LIMIT, createBackup, listBackups } from '@/lib/usb/backup';
import { resetSettingsForTests, getSettings } from '@/hooks/useSettings';

const DB = 'PIONEER/rekordbox/export.pdb';
const REAL = new Uint8Array(readFileSync('src/test/fixtures/real/export.pdb'));
const good = (seed: number) => {
  const b = REAL.slice();
  new DataView(b.buffer).setUint32(0x14, seed, true);
  return b;
};

const settle = async () => {
  for (let i = 0; i < 25; i++) {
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
const alertText = () => document.querySelector('[role="alert"]')?.textContent ?? '';
const rows = () => [...document.querySelectorAll<HTMLElement>('[data-testid="backup-row"]')];

let undo: () => void;
beforeEach(() => {
  localStorage.clear();
  resetSettingsForTests();
  undo = installWriteSupport();
});
afterEach(() => {
  cleanup();
  undo();
});

/** A good snapshot, then (newer) one of a zero-byte library. */
async function goodAndEmpty() {
  const fs = new MemoryFileSystem();
  fs.seed(DB, good(1));
  const goodSet = (await createBackup(fs.root, { reason: 'manual' })).set;
  fs.seed(DB, new Uint8Array(0));
  const emptySet = (await createBackup(fs.root, { reason: 'manual' })).set;
  return { fs, goodSet, emptySet };
}

describe('each row says in words what library the backup holds', () => {
  it('a complete one and an empty one, the empty one marked and never the inviting button', async () => {
    const { fs } = await goodAndEmpty();
    render(<BackupsDialog root={fs.root} defaultOpen />);
    await settle();

    const [newest, oldest] = rows(); // newest first: the empty one, then the good one
    expect(newest.dataset.libraryLevel).toBe('0');
    expect(newest.textContent).toContain('The library in this backup is empty');
    expect(oldest.dataset.libraryLevel).toBe('2');
    expect(oldest.textContent).toContain('Library looks complete · 6 tracks');

    const restoreOf = (row: HTMLElement) =>
      [...row.querySelectorAll('button')].find((b) => b.textContent === 'Restore this backup')!;
    expect(restoreOf(oldest).className).toMatch(/bg-primary/);
    expect(restoreOf(newest).className).not.toMatch(/bg-primary/);
    expect(newest.className).toMatch(/border-destructive/);
  });

  it('a snapshot from before verdicts were recorded still gets its words, computed from its files', async () => {
    const { fs, emptySet } = await goodAndEmpty();
    for (const path of [`RBXPLORER_BACKUPS/${emptySet.id}`, `PIONEER/rekordbox/RBXPLORER_SAFETY/${emptySet.id}`]) {
      const manifest = JSON.parse(new TextDecoder().decode(fs.peek(`${path}/backup.json`)!));
      delete manifest.health;
      fs.seed(`${path}/backup.json`, new TextEncoder().encode(JSON.stringify(manifest)));
    }
    render(<BackupsDialog root={fs.root} defaultOpen />);
    await settle();
    expect(rows()[0].textContent).toContain('The library in this backup is empty');
  });

  it('says how far a cut-short library got', async () => {
    const fs = new MemoryFileSystem();
    fs.seed(DB, good(2).slice(0, 8 * 4096));
    await createBackup(fs.root, { reason: 'manual' });
    render(<BackupsDialog root={fs.root} defaultOpen />);
    await settle();
    expect(rows()[0].textContent).toContain('The library in this backup is cut short: 8 of 45 pages');
  });
});

describe('"Back up now" on a damaged library', () => {
  it('saves, says what looks wrong and that every older backup was kept, and deletes nothing', async () => {
    const fs = new MemoryFileSystem();
    for (let i = 1; i <= 3; i++) {
      fs.seed(DB, good(i));
      await createBackup(fs.root, { reason: 'manual', limit: 3 });
    }
    const goodIds = (await listBackups(fs.root)).sets.map((s) => s.id);
    fs.seed(DB, new Uint8Array(0));

    render(<BackupsDialog root={fs.root} defaultOpen />);
    await settle();
    await click(button('Not now'));
    for (let press = 0; press < 3; press++) await click(button('Back up now'));

    const after = (await listBackups(fs.root)).sets.map((s) => s.id);
    for (const id of goodIds) expect(after).toContain(id);
    expect(after).toHaveLength(6);
    expect(alertText()).toMatch(/Backup saved, but it may not be usable/);
    expect(alertText()).toMatch(/The library on the drive is empty/);
    expect(alertText()).toMatch(/All 5 older backups were kept, and nothing was deleted/);
  });

  it('at the ceiling it refuses in words and deletes nothing', async () => {
    const fs = new MemoryFileSystem();
    for (let i = 1; i <= MAX_BACKUP_LIMIT; i++) {
      fs.seed(DB, good(i));
      await createBackup(fs.root, { reason: 'manual', limit: MAX_BACKUP_LIMIT });
    }
    fs.seed(DB, new Uint8Array(0));
    render(<BackupsDialog root={fs.root} defaultOpen />);
    await settle();
    await click(button('Not now'));
    await click(button('Back up now'));

    expect(alertText()).toMatch(/No backup was made/);
    expect(alertText()).toMatch(/Nothing was changed or deleted/);
    expect((await listBackups(fs.root)).sets).toHaveLength(MAX_BACKUP_LIMIT);
    expect(button('Back up now')!.disabled).toBe(false);
  });

  it('a healthy library gives the plain success message', async () => {
    const fs = new MemoryFileSystem();
    fs.seed(DB, good(1));
    render(<BackupsDialog root={fs.root} defaultOpen trackCount={6} playlistCount={3} />);
    await settle();
    await click(button('Not now'));
    await click(button('Back up now'));
    expect(document.querySelector('[role="status"]')?.textContent).toMatch(
      /^Backup saved\. Two copies were written to the drive and read back to prove they match\.$/
    );
  });
});

describe('restoring a backup whose library is worse than the drive\'s', () => {
  it('is refused with what is in the backup, what is on the drive, and why; nothing changes', async () => {
    const { fs } = await goodAndEmpty();
    fs.seed(DB, good(7)); // the drive is healthy again
    const before = (await listBackups(fs.root)).sets.length;

    render(<BackupsDialog root={fs.root} defaultOpen />);
    await settle();
    await click(rows()[0].querySelector('button')!);

    const refused = document.querySelector('[data-testid="restore-refused"]')!;
    expect(refused).toBeTruthy();
    expect(refused.textContent).toContain('In the backup: The library in this backup is empty');
    expect(refused.textContent).toContain('On the drive now: Library looks complete · 6 tracks');
    expect(refused.textContent).toMatch(/would make things worse/);
    expect(refused.textContent).toMatch(/Nothing on the drive was changed/);
    expect(button(/Yes, replace the library on the drive/)).toBeUndefined();
    expect(fs.peek(DB)).toEqual(good(7));
    expect((await listBackups(fs.root)).sets).toHaveLength(before);

    await click(button('Keep the library on the drive'));
    expect(document.querySelector('[data-testid="restore-refused"]')).toBeNull();
  });

  it('"Restore it anyway" asks again, restating the consequence, and only then restores', async () => {
    const { fs } = await goodAndEmpty();
    fs.seed(DB, good(7));
    render(<BackupsDialog root={fs.root} defaultOpen />);
    await settle();
    await click(rows()[0].querySelector('button')!);
    await click(button('Restore it anyway'));

    const anyway = document.querySelector('[data-testid="restore-anyway"]')!;
    expect(anyway.textContent).toContain('Replace the library on the drive with one that looks worse?');
    expect(anyway.textContent).toContain('The drive now has: Library looks complete · 6 tracks');
    expect(anyway.textContent).toContain('After this it will have: The library in this backup is empty');
    expect(fs.peek(DB)).toEqual(good(7)); // still untouched

    await click(button('Yes, replace it with the worse library'));
    expect(fs.peek(DB)!.length).toBe(0);
    expect(dialogText()).toMatch(/Restored export\.pdb/);
    // What was on the drive was saved first.
    const saved = (await listBackups(fs.root)).sets.find((s) => s.reason === 'pre-restore')!;
    expect(fs.peek(`RBXPLORER_BACKUPS/${saved.id}/export.pdb`)).toEqual(good(7));
  });

  it('a healthy backup over a damaged library stays one confirm', async () => {
    const { fs } = await goodAndEmpty();
    // Drive is empty (damaged). Restore the good, older row.
    render(<BackupsDialog root={fs.root} defaultOpen />);
    await settle();
    await click(rows()[1].querySelector('button')!);

    expect(document.querySelector('[data-testid="restore-refused"]')).toBeNull();
    expect(dialogText()).toMatch(/Restore the backup from/);
    await click(button(/Yes, replace the library on the drive/));
    expect(fs.peek(DB)).toEqual(good(1));
    expect(getSettings().autoBackup).toBe(false);
  });

  it('a doubtful backup over an equally doubtful drive is allowed, with a warning in the confirm', async () => {
    const { fs } = await goodAndEmpty(); // drive is empty, newest backup is empty
    render(<BackupsDialog root={fs.root} defaultOpen />);
    await settle();
    await click(rows()[0].querySelector('button')!);
    expect(document.querySelector('[data-testid="restore-doubtful"]')?.textContent).toMatch(
      /Be careful:.*The library in this backup is empty/
    );
  });
});
