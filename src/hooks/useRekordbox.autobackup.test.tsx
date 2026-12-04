import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { useRekordbox } from './useRekordbox';
import * as parser from '@/lib/rekordbox-parser';
import { render, cleanup } from '@/test/render';
import { MemoryFileSystem, installWriteSupport } from '@/test/fixtures/memory-fs';
import { listBackups } from '@/lib/usb/backup';
import { resetSettingsForTests } from '@/hooks/useSettings';
import { useSettings } from '@/hooks/useSettings';

const toasts = vi.hoisted(() => [] as { title: string; description?: string; variant?: string }[]);
vi.mock('@/hooks/use-toast', () => ({
  useToast: () => ({ toast: (t: (typeof toasts)[number]) => toasts.push(t) }),
  toast: (t: (typeof toasts)[number]) => toasts.push(t),
}));

// The parser has its own coverage; here it only has to say how many tracks there are.
vi.mock('@/lib/rekordbox-parser', async (importOriginal) => ({
  ...(await importOriginal<typeof parser>()),
  parseRekordboxDatabase: vi.fn(),
}));

const DB_PATH = 'PIONEER/rekordbox/export.pdb';

/** A database `assessPdb` calls complete: header, 2 pages, no blank pages. */
function validDb(seed: number): Uint8Array {
  const bytes = new Uint8Array(4096 * 2);
  let x = (seed + 3) * 2654435761;
  for (let i = 0; i < bytes.length; i++) {
    x = (Math.imul(x, 1103515245) + 12345) >>> 0;
    bytes[i] = (x >>> 24) | 1;
  }
  const view = new DataView(bytes.buffer);
  view.setUint32(0x04, 4096, true);
  view.setUint32(0x08, 20, true);
  view.setUint32(0x0c, 2, true);
  return bytes;
}

let hook: ReturnType<typeof useRekordbox>;
let settings: ReturnType<typeof useSettings>;
function Probe() {
  hook = useRekordbox();
  settings = useSettings();
  return null;
}

let undoSupport: () => void;
let pickerModes: string[];
let fs: MemoryFileSystem;

const flush = async () => {
  for (let i = 0; i < 12; i++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
};

async function openDrive() {
  await act(async () => {
    await hook.selectFolder();
  });
  await flush();
}

beforeEach(() => {
  localStorage.clear();
  resetSettingsForTests();
  toasts.length = 0;
  undoSupport = installWriteSupport();
  fs = new MemoryFileSystem();
  fs.seed(DB_PATH, validDb(0));
  pickerModes = [];
  (window as unknown as { showDirectoryPicker: unknown }).showDirectoryPicker = async (o?: { mode?: string }) => {
    pickerModes.push(o?.mode ?? 'none');
    return fs.root;
  };
  vi.mocked(parser.parseRekordboxDatabase).mockResolvedValue({
    tracks: Array.from({ length: 40 }, (_, i) => ({
      id: i + 1,
      title: `t${i}`,
      artist: '',
      album: '',
      genre: '',
      duration: 0,
      bpm: 0,
      key: '',
      rating: 0,
      bitrate: 0,
      filePath: '',
      dateAdded: new Date(0),
    })),
    playlists: [],
  });
  render(<Probe />);
});

afterEach(() => {
  cleanup();
  undoSupport();
});

describe('automatic backup on open', () => {
  it('is off by default: the folder is opened read-only and nothing is written', async () => {
    await openDrive();

    expect(settings.autoBackup).toBe(false);
    expect(pickerModes).toEqual(['read']);
    expect(hook.status.type).toBe('valid');
    expect(fs.paths()).toEqual([DB_PATH]);
  });

  it('when on, asks for read-write once and takes a snapshot after the library is shown', async () => {
    act(() => settings.setAutoBackup(true));
    await openDrive();

    expect(pickerModes).toEqual(['readwrite']);
    expect(hook.status.type).toBe('valid');
    const { sets } = await listBackups(fs.root);
    expect(sets).toHaveLength(1);
    expect(sets[0].reason).toBe('first-open');
    expect(sets[0].stats?.tracks).toBe(40);
    expect(toasts.some((t) => t.title === 'Backup saved on the drive')).toBe(true);
  });

  it('opening an unchanged library again adds no snapshot', async () => {
    act(() => settings.setAutoBackup(true));
    await openDrive();
    await openDrive();
    await openDrive();

    expect((await listBackups(fs.root)).sets).toHaveLength(1);
  });

  it('a changed library gets exactly one new snapshot', async () => {
    act(() => settings.setAutoBackup(true));
    await openDrive();
    fs.seed(DB_PATH, validDb(1));
    await openDrive();
    await openDrive();

    expect((await listBackups(fs.root)).sets).toHaveLength(2);
  });

  it('a backup that fails still leaves the library loaded, and says the library is fine', async () => {
    act(() => settings.setAutoBackup(true));
    fs.faults.quotaBytes = validDb(0).length + 100; // drive is full
    await openDrive();

    expect(hook.status.type).toBe('valid');
    const toast = toasts.find((t) => t.title.includes('backup did not happen'));
    expect(toast).toBeTruthy();
    expect(toast!.variant).toBe('destructive');
    expect(toast!.description).toMatch(/library is fine/);
    expect(toast!.description).toMatch(/drive is full/i);
    expect(fs.peek(DB_PATH)).toEqual(validDb(0));
    expect(fs.paths().filter((p) => p.includes('RBXPLORER'))).toEqual([]);
  });

  it('a backup that throws something unexpected is also only a toast', async () => {
    act(() => settings.setAutoBackup(true));
    fs.faults.unplugAfterWrites = 1;
    await openDrive();

    expect(hook.status.type).toBe('valid');
    expect(toasts.some((t) => t.variant === 'destructive' && /backup did not happen/.test(t.title))).toBe(true);
  });
});
