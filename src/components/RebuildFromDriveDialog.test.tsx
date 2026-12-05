import { afterEach, describe, expect, it } from 'vitest';
import { act } from 'react';
import { cleanup, render } from '@/test/render';
import { MemoryFileSystem } from '@/test/fixtures/memory-fs';
import { RebuildFromDriveDialog } from './RebuildFromDriveDialog';

afterEach(cleanup);

const click = (el: Element | null | undefined) => {
  if (!el) throw new Error('element not found');
  act(() => {
    (el as HTMLElement).click();
  });
};
const button = (c: HTMLElement | Document, text: RegExp) =>
  [...c.querySelectorAll('button')].find((b) => text.test(b.textContent ?? ''));

describe('RebuildFromDriveDialog', () => {
  it('without a drive explains what it needs and points phones elsewhere', () => {
    const { container } = render(<RebuildFromDriveDialog root={null} />);
    click(button(container, /rebuild from files/i));
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toMatch(/whole drive open/);
    expect(dialog.textContent).toMatch(/Recover playlists from the database files/);
    expect(dialog.textContent).toMatch(/cannot bring back/);
    expect((button(dialog as HTMLElement, /Rebuild from this drive/) as HTMLButtonElement).disabled).toBe(true);
  });

  it('runs, then reports in plain words with the numbers', async () => {
    const fs = new MemoryFileSystem();
    fs.seed('Contents/Art/Alb/01 - One.mp3', new Uint8Array([1]));
    fs.seed('Contents/Art/Alb/02 - Two.mp3', new Uint8Array([1]));
    const { container } = render(
      <RebuildFromDriveDialog root={fs.root} readTags={async (_f, name) => (name?.startsWith('01') ? { title: 'Tagged One', bpm: 120 } : {})} />,
    );
    click(button(container, /rebuild from files/i));
    await act(async () => {
      button(document.body, /Rebuild from this drive/)!.click();
      await new Promise((r) => setTimeout(r, 50));
    });
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toMatch(/2 music files/);
    expect(dialog.textContent).toMatch(/Tags found in 1 of 2 files/);
    expect(dialog.textContent).toMatch(/2 tracks were missing a title, artist or album/);
    expect(dialog.textContent).toMatch(/Not recovered: playlists, ratings and play counts/);
    expect(dialog.textContent).toMatch(/Preferences/);
    expect(button(dialog as HTMLElement, /Download rekordbox XML/)).toBeTruthy();
    expect((document.getElementById('rebuild-drive-name') as HTMLInputElement).value).toBe('USB');
    expect(dialog.textContent).toMatch(/Make one playlist per folder/);
  });

  it('Stop aborts and says nothing was written', async () => {
    const fs = new MemoryFileSystem();
    for (let i = 0; i < 20; i++) fs.seed(`Contents/A/B/${i}.mp3`, new Uint8Array([1]));
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const { container } = render(<RebuildFromDriveDialog root={fs.root} readTags={async () => (await gate, {})} />);
    click(button(container, /rebuild from files/i));
    await act(async () => {
      button(document.body, /Rebuild from this drive/)!.click();
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(document.body.textContent).toMatch(/Reading tags/);
    await act(async () => {
      button(document.body, /^Stop$/)!.click();
      release();
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(document.body.textContent).toMatch(/Stopped\. Nothing was written/);
  });
});
