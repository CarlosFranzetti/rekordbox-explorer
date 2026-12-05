import { describe, it, expect, afterEach } from 'vitest';
import { act } from 'react';
import type { ReactElement } from 'react';
import { cleanup, render } from '@/test/render';
import { MemoryFileSystem } from '@/test/fixtures/memory-fs';
import { RecoveryDialog } from './RecoveryDialog';
import { RebuildFromDriveDialog } from './RebuildFromDriveDialog';
import { RecoverFromFilesDialog } from './RecoverFromFilesDialog';
import { RelocateXmlDialog } from './RelocateXmlDialog';

afterEach(cleanup);

const fs = new MemoryFileSystem();

const dialogs: Record<string, () => ReactElement> = {
  RecoveryDialog: () => <RecoveryDialog root={fs.root} />,
  RebuildFromDriveDialog: () => <RebuildFromDriveDialog root={fs.root} />,
  RecoverFromFilesDialog: () => <RecoverFromFilesDialog />,
  RelocateXmlDialog: () => <RelocateXmlDialog />,
};

const press = (key: string, init: KeyboardEventInit = {}) =>
  act(() => {
    (document.activeElement ?? document.body).dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }),
    );
  });

const panel = () => document.querySelector<HTMLElement>('[role="dialog"]');
const focusables = (p: HTMLElement) =>
  Array.from(p.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])'));

describe.each(Object.entries(dialogs))('%s as a dialog', (_name, make) => {
  function open() {
    const { container } = render(make());
    const trigger = container.querySelector('button')!;
    act(() => trigger.focus());
    act(() => trigger.click());
    return trigger;
  }

  it('is a named modal dialog with focus inside it', () => {
    open();
    const p = panel()!;
    expect(p).not.toBeNull();
    expect(p.getAttribute('aria-modal')).toBe('true');
    const label = document.getElementById(p.getAttribute('aria-labelledby')!);
    expect(label?.textContent?.trim().length).toBeGreaterThan(3);
    expect(p.contains(document.activeElement)).toBe(true);
  });

  it('closes on Escape and gives focus back to the trigger', () => {
    const trigger = open();
    press('Escape');
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('wraps Tab from the last control to the first, and Shift+Tab back', () => {
    open();
    const p = panel()!;
    const items = focusables(p);
    expect(items.length).toBeGreaterThan(1);
    act(() => items[items.length - 1].focus());
    press('Tab');
    expect(document.activeElement).toBe(items[0]);
    press('Tab', { shiftKey: true });
    expect(document.activeElement).toBe(items[items.length - 1]);
  });

  it('makes the rest of the page inert while open, and restores it', () => {
    const { container } = render(make());
    act(() => container.querySelector('button')!.click());
    expect(container.hasAttribute('inert')).toBe(true);
    expect(p()).toBe(true);
    press('Escape');
    expect(container.hasAttribute('inert')).toBe(false);
  });
});

function p() {
  return !!panel();
}

describe('a dialog opened from a custom trigger', () => {
  it('returns focus to that trigger', () => {
    const { container } = render(
      <RelocateXmlDialog trigger={(open) => <button onClick={open}>Open the tool</button>} />,
    );
    const trigger = container.querySelector('button')!;
    act(() => trigger.focus());
    act(() => trigger.click());
    expect(panel()).not.toBeNull();
    press('Escape');
    expect(document.activeElement).toBe(trigger);
  });
});
