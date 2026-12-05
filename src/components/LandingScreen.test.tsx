import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { act, createRef } from 'react';
import type { ComponentProps } from 'react';
import { LandingScreen } from './LandingScreen';
import { render, cleanup } from '@/test/render';
import type { USBStatus } from '@/types/rekordbox';

// Whether the browser has a directory input. jsdom's answer is not the point
// of these tests, so it is set per case.
const env = vi.hoisted(() => ({ directoryInput: false }));
vi.mock('@/lib/virtual-fs', async (orig) => ({
  ...(await orig<typeof import('@/lib/virtual-fs')>()),
  isDirectoryInputSupported: () => env.directoryInput,
}));

const originalMatchMedia = window.matchMedia;

function device({ picker, coarse, directoryInput }: { picker: boolean; coarse: boolean; directoryInput: boolean }) {
  if (picker) Object.defineProperty(window, 'showDirectoryPicker', { value: () => {}, configurable: true });
  else Reflect.deleteProperty(window, 'showDirectoryPicker');
  env.directoryInput = directoryInput;
  window.matchMedia = ((query: string) => ({
    ...originalMatchMedia(query),
    matches: coarse && query === '(pointer: coarse)',
  })) as typeof window.matchMedia;
}

const computer = () => device({ picker: true, coarse: false, directoryInput: true });
const firefox = () => device({ picker: false, coarse: false, directoryInput: true });
const phone = () => device({ picker: false, coarse: true, directoryInput: true });
const neither = () => device({ picker: false, coarse: false, directoryInput: false });

beforeEach(computer);
afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, 'showDirectoryPicker');
  window.matchMedia = originalMatchMedia;
  vi.restoreAllMocks();
});

const idle: USBStatus = { type: 'idle', message: '' } as USBStatus;

function setup(overrides: Partial<ComponentProps<typeof LandingScreen>> = {}) {
  const props = {
    status: idle,
    onSelectFolder: vi.fn(),
    onFullScan: vi.fn(),
    onReset: vi.fn(),
    onSelectFile: vi.fn(),
    fileInputRef: createRef<HTMLInputElement>(),
    onFileInput: vi.fn(),
    folderInputRef: createRef<HTMLInputElement>(),
    onFolderInput: vi.fn(),
    onBrowseFolder: vi.fn(),
    onBrowseCurrentFolder: vi.fn(),
    onBrowseWholeFolder: vi.fn(),
    picking: null,
    onStopWaiting: vi.fn(),
    browseFilesInputRef: createRef<HTMLInputElement>(),
    onBrowseFilesInput: vi.fn(),
    ...overrides,
  };
  const { container } = render(<LandingScreen {...props} />);
  return { container, props };
}

/** Visible buttons, by the text they start with (title first, then description). */
const buttons = (c: HTMLElement) =>
  [...c.querySelectorAll('button')].filter((b) => !b.closest('[data-dialog-slot]'));
const find = (c: HTMLElement, text: string) => buttons(c).find((b) => b.textContent?.startsWith(text));
const press = (b: HTMLElement | undefined) => {
  expect(b).toBeTruthy();
  act(() => b!.click());
};

describe('LandingScreen on a computer', () => {
  it('opens the whole drive, the library file alone, or some files', () => {
    const { container, props } = setup();
    press(find(container, 'Open my rekordbox USB'));
    expect(props.onSelectFolder).toHaveBeenCalledOnce();
    press(find(container, 'Library file only'));
    expect(props.onSelectFile).toHaveBeenCalledOnce();
    press(find(container, 'Just play some files'));
    expect(props.onBrowseFolder).toHaveBeenCalledOnce();
  });

  it('puts the daily job first and offers only one primary row', () => {
    const { container } = setup();
    expect(buttons(container)[0].textContent).toMatch(/^Open my rekordbox USB/);
    expect(container.querySelectorAll('.bg-primary\\/10').length).toBe(1);
  });

  it('gives each row an accessible name of its title and a description', () => {
    const { container } = setup();
    const row = find(container, 'Open my rekordbox USB')!;
    expect(row).toHaveAccessibleName('Open my rekordbox USB');
    expect(row).toHaveAccessibleDescription(/library and the music open together/);
  });

  it('opens the recovery and relocation dialogs from their rows', () => {
    const { container } = setup();
    press(find(container, 'My USB is broken'));
    expect(container.querySelector('[role=dialog][aria-label="Recover playlists from files"]')).toBeTruthy();
    cleanup();
    const second = setup();
    press(find(second.container, 'I moved my music'));
    expect(second.container.querySelector('[role=dialog][aria-label="Relocate a rekordbox XML"]')).toBeTruthy();
  });

  it('keeps the dialogs’ own triggers out of sight', () => {
    const { container } = setup();
    for (const b of container.querySelectorAll('[data-dialog-slot] > button')) {
      expect(b.closest('[data-dialog-slot]')!.className).toContain('[&>button]:hidden');
    }
    expect(container.querySelectorAll('[data-dialog-slot] > button').length).toBe(2);
  });

  it('does not show the upload reassurance where there is a real directory picker', () => {
    const { container } = setup();
    expect(container.textContent).not.toContain('whether to \u201cupload\u201d');
  });
});

describe('LandingScreen with only a directory input (Firefox, desktop Safari)', () => {
  beforeEach(firefox);

  it('says beside the first row that "upload" does not mean anything leaves the device', () => {
    const { container, props } = setup();
    expect(container.textContent).toContain('Your browser may ask whether to “upload” the folder');
    expect(container.textContent).toContain('never leave your device');
    press(find(container, 'Open my rekordbox USB'));
    expect(props.onSelectFolder).toHaveBeenCalledOnce();
    press(find(container, 'Library file only'));
    expect(props.onSelectFile).toHaveBeenCalledOnce();
  });
});

describe('LandingScreen with no way to open a folder', () => {
  beforeEach(neither);

  it('offers the library file on its own, with why', () => {
    const { container, props } = setup();
    press(find(container, 'Open my rekordbox USB'));
    expect(props.onSelectFile).toHaveBeenCalledOnce();
    expect(props.onSelectFolder).not.toHaveBeenCalled();
    expect(container.textContent).toContain('This browser cannot open a whole folder');
    expect(find(container, 'Library file only')).toBeUndefined();
  });
});

describe('LandingScreen on a phone', () => {
  beforeEach(phone);

  it('opens the library file alone first and says where it is', () => {
    const { container, props } = setup();
    const first = buttons(container)[0];
    expect(first.textContent).toMatch(/^Open my rekordbox USB/);
    expect(first.textContent).toContain('PIONEER');
    expect(first.textContent).toContain('export.pdb');
    press(first);
    expect(props.onSelectFile).toHaveBeenCalledOnce();
    expect(props.onSelectFolder).not.toHaveBeenCalled();
  });

  it('plays a few tracks', () => {
    const { container, props } = setup();
    press(find(container, 'Just play some files'));
    expect(props.onBrowseFolder).toHaveBeenCalledOnce();
  });

  it('keeps the whole drive and a whole folder as deliberate, slow choices', () => {
    const { container, props } = setup();
    const drive = find(container, 'Whole drive instead');
    expect(drive!.textContent).toContain('slow on phones');
    press(drive);
    expect(props.onSelectFolder).toHaveBeenCalledOnce();
    const folder = find(container, 'A whole folder instead');
    expect(folder!.textContent).toContain('slow on phones');
    press(folder);
    expect(props.onBrowseWholeFolder).toHaveBeenCalledOnce();
  });
});

describe('LandingScreen while the browser is asked for files', () => {
  it('replaces the rows with the waiting panel, and lets the DJ stop', () => {
    const { container, props } = setup({ picking: 'library' });
    expect(container.textContent).toContain('Waiting for the library file');
    expect(find(container, 'Open my rekordbox USB')).toBeUndefined();
    expect(find(container, 'My USB is broken')).toBeUndefined();
    press(find(container, 'Stop waiting and choose something else'));
    expect(props.onStopWaiting).toHaveBeenCalledOnce();
  });

  it('explains a whole drive on a phone', () => {
    phone();
    const { container } = setup({ picking: 'folder' });
    expect(container.textContent).toContain('Waiting for the folder');
    expect(container.textContent).toContain('can take many minutes');
    expect(container.textContent).toContain('Quicker: stop');
  });

  it('stops waiting when the picker is dismissed', () => {
    const { container, props } = setup({ picking: 'tracks' });
    const input = container.querySelector('[data-browse-files]')!;
    input.dispatchEvent(new Event('cancel'));
    expect(props.onStopWaiting).toHaveBeenCalledOnce();
  });
});

describe('LandingScreen status', () => {
  it('shows an error and puts the recovery row first', () => {
    const { container, props } = setup({
      status: { type: 'error', message: 'The library on this drive is damaged.' } as USBStatus,
    });
    expect(container.textContent).toContain('The library on this drive is damaged.');
    const all = buttons(container);
    expect(all[0].textContent).toMatch(/^My USB is broken/);
    expect(all[0].className).toContain('border-destructive');
    press(find(container, 'Try again'));
    expect(props.onReset).toHaveBeenCalledOnce();
    expect(find(container, 'Open my rekordbox USB')).toBeUndefined();
  });

  it('offers the library file again after an error where there is no directory picker', () => {
    firefox();
    const { container, props } = setup({ status: { type: 'error', message: 'x' } as USBStatus });
    press(find(container, 'Choose the library file again'));
    expect(props.onSelectFile).toHaveBeenCalledOnce();
  });

  it('offers backups when a library will not open and the drive is known', () => {
    const { container } = setup({
      status: { type: 'error', message: 'x' } as USBStatus,
      rootHandle: {} as FileSystemDirectoryHandle,
    });
    expect(container.textContent).toContain('If a backup made by this app is on the drive');
    expect(find(container, 'Backups')).toBeTruthy();
  });

  it('offers to browse a folder that is not a rekordbox USB', () => {
    const { container, props } = setup({ status: { type: 'invalid', message: 'No PIONEER folder.' } as USBStatus });
    expect(container.textContent).toContain('Not a Rekordbox USB');
    press(find(container, 'Browse and play these files anyway'));
    expect(props.onBrowseCurrentFolder).toHaveBeenCalledOnce();
    press(find(container, 'Choose another folder'));
    expect(props.onReset).toHaveBeenCalledOnce();
  });

  it('shows a partial library with a full scan', () => {
    const { container, props } = setup({ status: { type: 'partial', message: 'Only OneLibrary.' } as USBStatus });
    expect(container.textContent).toContain('Only OneLibrary.');
    press(find(container, 'Full scan'));
    expect(props.onFullScan).toHaveBeenCalledOnce();
    press(find(container, 'Choose another'));
    expect(props.onReset).toHaveBeenCalledOnce();
  });

  it('shows progress while loading', () => {
    const { container } = setup({ status: { type: 'loading', message: '' } as USBStatus });
    expect(container.querySelector('[role=status]')!.textContent).toContain('Looking for the rekordbox library');
    expect(find(container, 'Open my rekordbox USB')).toBeUndefined();
  });
});

describe('LandingScreen hidden inputs', () => {
  it('keeps the three pickers other code and tests find', () => {
    const { container } = setup();
    const dir = container.querySelector('input[webkitdirectory]') as HTMLInputElement;
    expect(dir).toBeTruthy();
    expect(dir.multiple).toBe(true);
    const lib = container.querySelector('input[type=file]:not([webkitdirectory]):not([multiple])') as HTMLInputElement;
    expect(lib.accept).toBe('.pdb,application/octet-stream');
    const audio = container.querySelector('[data-browse-files]') as HTMLInputElement;
    expect(audio.multiple).toBe(true);
    expect(audio.accept).toBeTruthy();
  });
});

describe('LandingScreen footer', () => {
  it('links feedback in a new tab, safely', () => {
    const { container } = setup();
    const a = container.querySelector('a[href*="issues/new/choose"]') as HTMLAnchorElement;
    expect(a.target).toBe('_blank');
    expect(a.rel).toBe('noopener noreferrer');
  });
});
