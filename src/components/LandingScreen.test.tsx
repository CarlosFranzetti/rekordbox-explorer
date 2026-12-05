import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { act, createRef } from 'react';
import type { ComponentProps } from 'react';
import { LandingScreen } from './LandingScreen';
import { render, cleanup } from '@/test/render';
import type { USBStatus } from '@/types/rekordbox';

// Whether the browser has a directory input. jsdom's own answer is not the
// point of these tests, so it is set per case.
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
    matches: coarse && query === '(pointer: coarse)',
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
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
});

const idle = { type: 'idle' } as USBStatus;
const fakeRoot = { kind: 'directory', name: 'USB' } as unknown as FileSystemDirectoryHandle;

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
  } satisfies ComponentProps<typeof LandingScreen>;
  const { container } = render(<LandingScreen {...props} />);
  return { container, props };
}

const titleOf = (b: Element) => {
  const id = b.getAttribute('aria-labelledby');
  return id ? document.getElementById(id)?.textContent ?? '' : b.textContent ?? '';
};
/** The titles of the main rows, in document order. */
const mainRows = (c: HTMLElement) => [...c.querySelectorAll('[data-landing="jobs"] button[aria-labelledby]')].map(titleOf);
const row = (c: HTMLElement, title: string) =>
  [...c.querySelectorAll<HTMLButtonElement>('button[aria-labelledby]')].find((b) => titleOf(b) === title);
const press = (b: HTMLElement | undefined) => {
  expect(b).toBeTruthy();
  act(() => b!.click());
};
const before = (a: Element, b: Element) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

describe('LandingScreen on a computer', () => {
  it('offers Open USB, Open export.pdb and Play music, in that order', () => {
    const { container } = setup();
    expect(mainRows(container)).toEqual(['Open USB', 'Open export.pdb', 'Play music']);
  });

  it('wires each row to its action', () => {
    const { container, props } = setup();
    press(row(container, 'Open USB'));
    expect(props.onSelectFolder).toHaveBeenCalledOnce();
    press(row(container, 'Open export.pdb'));
    expect(props.onSelectFile).toHaveBeenCalledOnce();
    press(row(container, 'Play music'));
    expect(props.onBrowseFolder).toHaveBeenCalledOnce();
  });

  it('makes Open USB the one primary row', () => {
    const { container } = setup();
    const primary = container.querySelectorAll('[data-tone="primary"]');
    expect(primary.length).toBe(1);
    expect(titleOf(primary[0])).toBe('Open USB');
  });

  it('says where export.pdb is', () => {
    const { container } = setup();
    const desc = document.getElementById(row(container, 'Open export.pdb')!.getAttribute('aria-describedby')!)!;
    expect(desc.textContent).toContain('PIONEER → rekordbox → export.pdb');
  });

  it('puts the tools after the main rows, rescue first, the single routes under Other ways', () => {
    const { container } = setup();
    const tools = container.querySelector('[data-landing="tools"]')!;
    expect(before(container.querySelector('[data-landing="jobs"]')!, tools)).toBe(true);
    expect([...tools.querySelectorAll('button[aria-labelledby]')].map(titleOf)).toEqual([
      'Rescue a drive',
      'Recover from a rescue zip',
      'Point an XML at a new drive',
      'Recover a damaged library',
    ]);
    const other = tools.querySelector('[data-landing="other-ways"]')!;
    expect(other.contains(row(container, 'Recover a damaged library')!)).toBe(true);
  });

  it('opens a tool dialog from its row', () => {
    const { container } = setup();
    press(row(container, 'Recover a damaged library'));
    expect(document.querySelector('[role=dialog]')).toBeTruthy();
  });

  it('does not show the upload reassurance where there is a real directory picker', () => {
    const { container } = setup();
    expect(container.textContent).not.toContain('“upload”');
  });
});

describe('LandingScreen where only a directory input exists (Firefox, desktop Safari)', () => {
  beforeEach(firefox);

  it('keeps the owner’s order and says “upload” does not mean upload, with the USB row', () => {
    const { container } = setup();
    expect(mainRows(container)).toEqual(['Open USB', 'Open export.pdb', 'Play music']);
    const note = [...container.querySelectorAll('p')].find((p) => p.textContent?.includes('“upload”'))!;
    expect(note.textContent).toContain('never leave your device');
    expect(note.parentElement!.contains(row(container, 'Open USB')!)).toBe(true);
  });
});

describe('LandingScreen where no folder can be opened (not a phone)', () => {
  beforeEach(neither);

  it('does not offer Open USB, makes Open export.pdb primary and explains why', () => {
    const { container } = setup();
    expect(mainRows(container)).toEqual(['Open export.pdb', 'Play music']);
    expect(titleOf(container.querySelector('[data-tone="primary"]')!)).toBe('Open export.pdb');
    expect(container.textContent).toContain('This browser cannot open a whole folder');
  });
});

describe('LandingScreen on a phone', () => {
  beforeEach(phone);

  it('puts the library file first, then Play music, then the slow whole drive', () => {
    const { container } = setup();
    expect(mainRows(container)).toEqual(['Open export.pdb', 'Play music', 'Open USB']);
    expect(titleOf(container.querySelector('[data-tone="primary"]')!)).toBe('Open export.pdb');
    expect(container.querySelectorAll('[data-tone="primary"]').length).toBe(1);
  });

  it('marks Open USB as slow and still lets it be tapped', () => {
    const { container, props } = setup();
    const usb = row(container, 'Open USB')!;
    expect(usb.dataset.tone).toBe('slow');
    expect(usb.textContent).toContain('Slow on a phone — it copies every track first');
    press(usb);
    expect(props.onSelectFolder).toHaveBeenCalledOnce();
  });

  it('wires the library file and Play music', () => {
    const { container, props } = setup();
    press(row(container, 'Open export.pdb'));
    expect(props.onSelectFile).toHaveBeenCalledOnce();
    press(row(container, 'Play music'));
    expect(props.onBrowseFolder).toHaveBeenCalledOnce();
  });

  it('keeps the “play a whole folder” link', () => {
    const { container, props } = setup();
    const link = [...container.querySelectorAll('button')].find((b) => b.textContent === 'play a whole folder');
    press(link);
    expect(props.onBrowseWholeFolder).toHaveBeenCalledOnce();
  });

  it('does not show the upload reassurance', () => {
    const { container } = setup();
    expect(container.textContent).not.toContain('“upload”');
  });
});

describe('LandingScreen while waiting for the browser', () => {
  it('replaces the rows with the waiting panel, whose button stops waiting', () => {
    const { container, props } = setup({ picking: 'library' });
    expect(mainRows(container)).toEqual([]);
    expect(container.querySelector('[data-landing="tools"]')).toBeNull();
    expect(container.textContent).toContain('Waiting for the library file');
    const stop = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Stop waiting and choose something else');
    press(stop);
    expect(props.onStopWaiting).toHaveBeenCalledOnce();
  });

  it('stops waiting when the picker is cancelled', () => {
    const { props } = setup({ picking: 'folder' });
    act(() => {
      props.folderInputRef.current!.dispatchEvent(new Event('cancel'));
    });
    expect(props.onStopWaiting).toHaveBeenCalledOnce();
  });

  it('on a phone, warns that a whole drive is copied first', () => {
    phone();
    const { container } = setup({ picking: 'folder' });
    expect(container.textContent).toContain('A whole USB drive is every track on it');
  });
});

describe('LandingScreen when something did not open', () => {
  const error = { type: 'error', message: 'The library on this drive could not be read.' } as USBStatus;

  it('shows the message, then the tools, then the main rows', () => {
    const { container } = setup({ status: error });
    expect(container.textContent).toContain('The library on this drive could not be read.');
    const tools = container.querySelector('[data-landing="tools"]')!;
    const jobs = container.querySelector('[data-landing="jobs"]')!;
    expect(before(tools, jobs)).toBe(true);
    expect(before(container.querySelector('[role=alert]')!, tools)).toBe(true);
    expect(mainRows(container)).toEqual(['Open USB', 'Open export.pdb', 'Play music']);
  });

  it('with a drive open, offers Rescue this drive first, then the backups, the single routes under Other ways', () => {
    const { container } = setup({ status: error, rootHandle: fakeRoot });
    const tools = container.querySelector('[data-landing="tools"]')!;
    expect([...tools.querySelectorAll('button[aria-labelledby]')].map(titleOf)).toEqual([
      'Rescue this drive',
      'Recover from a rescue zip',
      'Backups',
      'Point an XML at a new drive',
      'Search this drive for another copy',
      'Rebuild from the music files',
      'Recover a damaged library',
    ]);
  });

  it('without a drive, offers no drive tools', () => {
    const { container } = setup({ status: error });
    expect(row(container, 'Backups')).toBeUndefined();
    expect(row(container, 'Search this drive for another copy')).toBeUndefined();
  });

  it('on a phone, the retry is the library file first', () => {
    phone();
    const { container } = setup({ status: error });
    expect(mainRows(container)[0]).toBe('Open export.pdb');
  });

  it('shows the waiting panel for a pick made from here', () => {
    const { container } = setup({ status: error, picking: 'library' });
    expect(container.textContent).toContain('Waiting for the library file');
    expect(mainRows(container)).toEqual([]);
  });
});

describe('LandingScreen for a folder that is not a rekordbox USB', () => {
  const invalid = { type: 'invalid', message: 'No PIONEER folder here.' } as USBStatus;

  it('offers to browse and play the files anyway, and to choose another', () => {
    const { container, props } = setup({ status: invalid, rootHandle: fakeRoot });
    const anyway = [...container.querySelectorAll('button')].find((b) => b.textContent?.includes('Browse and play these files anyway'));
    press(anyway);
    expect(props.onBrowseCurrentFolder).toHaveBeenCalledOnce();
    const another = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Choose another folder');
    press(another);
    expect(props.onReset).toHaveBeenCalledOnce();
    expect(row(container, 'Search this drive for another copy')).toBeTruthy();
  });
});

describe('LandingScreen for a partial structure', () => {
  it('offers a full scan and another drive', () => {
    const partial = { type: 'partial', message: 'Some files are missing.' } as USBStatus;
    const { container, props } = setup({ status: partial, rootHandle: fakeRoot });
    press([...container.querySelectorAll('button')].find((b) => b.textContent === 'Full scan'));
    expect(props.onFullScan).toHaveBeenCalledOnce();
    expect(row(container, 'Backups')).toBeTruthy();
  });
});

describe('LandingScreen while loading', () => {
  it('shows only the spinner line', () => {
    const { container } = setup({ status: { type: 'loading' } as USBStatus });
    expect(container.textContent).toContain('Scanning for the rekordbox database');
    expect(mainRows(container)).toEqual([]);
    expect(container.querySelector('[data-landing="tools"]')).toBeNull();
  });
});

describe('LandingScreen hidden inputs', () => {
  it('renders the three inputs other code and tests rely on', () => {
    const { container } = setup();
    const folder = container.querySelector('input[webkitdirectory]') as HTMLInputElement;
    expect(folder).toBeTruthy();
    expect(folder.multiple).toBe(true);
    const library = container.querySelector('input[type=file]:not([webkitdirectory]):not([multiple])') as HTMLInputElement;
    expect(library.accept).toBe('.pdb,application/octet-stream');
    const audio = container.querySelector('[data-browse-files]') as HTMLInputElement;
    expect(audio.multiple).toBe(true);
    expect(audio.accept.length).toBeGreaterThan(0);
  });
});
