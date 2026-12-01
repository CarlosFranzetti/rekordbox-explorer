import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { act } from 'react';
import { AppErrorBoundary, describeCrash } from './AppErrorBoundary';
import { render, cleanup } from '@/test/render';

function Boom({ what = new Error('the table exploded') }: { what?: unknown }): never {
  throw what;
}

const context = {
  when: '2026-11-11T20:00:00.000Z',
  build: '/assets/index-BeIB16eV.js',
  userAgent: 'TestBrowser/1.0',
};

describe('AppErrorBoundary', () => {
  beforeEach(() => {
    // React reports every caught error to the console, and jsdom re-reports it
    // as uncaught. Both are expected here and would drown the real output.
    vi.spyOn(console, 'error').mockImplementation(() => {});
    window.addEventListener('error', swallow);
  });
  afterEach(() => {
    cleanup();
    window.removeEventListener('error', swallow);
    vi.restoreAllMocks();
  });

  it('leaves a healthy tree alone', () => {
    const { container } = render(
      <AppErrorBoundary reassurance="fine">
        <p>library</p>
      </AppErrorBoundary>
    );
    expect(container.textContent).toBe('library');
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  // The bug this exists for: a render error used to unmount everything and
  // leave an empty document, with no clue on screen as to what had happened.
  it('replaces a crashed tree with something readable instead of a blank page', () => {
    const { container } = render(
      <AppErrorBoundary reassurance="Your drive is fine.">
        <Boom />
      </AppErrorBoundary>
    );
    const alert = container.querySelector('[role="alert"]');
    expect(alert).not.toBeNull();
    expect(alert!.textContent).toContain('This screen crashed');
    expect(alert!.textContent).toContain('Your drive is fine.');
    expect(alert!.textContent).toContain('Reload the app');
  });

  it('puts the error itself on screen, where a phone user can copy it', () => {
    const { container } = render(
      <AppErrorBoundary>
        <Boom />
      </AppErrorBoundary>
    );
    const details = container.querySelector('textarea')!;
    expect(details.readOnly).toBe(true);
    expect(details.value).toContain('Error: the table exploded');
    expect(details.value).toContain('Component stack:');
    expect(details.value).toContain('Boom');
  });

  it('says nothing about the drive unless told what is true of it', () => {
    // The editor build can write to a drive; a blanket "nothing changed" there
    // would be a lie. No reassurance passed means none shown.
    const { container } = render(
      <AppErrorBoundary>
        <Boom />
      </AppErrorBoundary>
    );
    expect(container.textContent).not.toMatch(/drive is fine/i);
  });

  it('copies the details and says so', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });

    const { container } = render(
      <AppErrorBoundary>
        <Boom />
      </AppErrorBoundary>
    );
    const copy = buttonNamed(container, 'Copy error details');
    await act(async () => {
      copy.click();
    });

    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText.mock.calls[0][0]).toContain('Error: the table exploded');
    expect(copy.textContent).toBe('Copied');
  });

  it('survives a browser that refuses clipboard access', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: vi.fn().mockRejectedValue(new Error('denied')) },
    });
    const { container } = render(
      <AppErrorBoundary>
        <Boom />
      </AppErrorBoundary>
    );
    const copy = buttonNamed(container, 'Copy error details');
    await act(async () => {
      copy.click();
    });
    // Not "Copied" — and the text is still there to select by hand.
    expect(copy.textContent).toBe('Copy error details');
    expect(container.querySelector('textarea')!.value).toContain('the table exploded');
  });

  it('copes with something thrown that is not an Error', () => {
    const { container } = render(
      <AppErrorBoundary>
        <Boom what="just a string" />
      </AppErrorBoundary>
    );
    expect(container.querySelector('textarea')!.value).toContain('just a string');
  });

  it('can wrap something optional so its failure takes nothing else down', () => {
    const { container } = render(
      <div>
        <p>library</p>
        <AppErrorBoundary fallback={null}>
          <Boom />
        </AppErrorBoundary>
      </div>
    );
    expect(container.textContent).toBe('library');
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });
});

describe('describeCrash', () => {
  it('carries what a fix needs: the error, the build and the browser', () => {
    const text = describeCrash(new TypeError('x is not a function'), '\n    at Table\n    at App', context);
    expect(text).toContain('TypeError: x is not a function');
    expect(text).toContain('/assets/index-BeIB16eV.js');
    expect(text).toContain('TestBrowser/1.0');
    expect(text).toContain('2026-11-11T20:00:00.000Z');
    expect(text).toContain('at Table');
  });

  it('keeps a runaway stack short enough to paste', () => {
    const error = new Error('deep');
    error.stack = ['Error: deep', ...Array.from({ length: 80 }, (_, i) => `    at frame${i}`)].join('\n');
    const text = describeCrash(error, '', context);
    expect(text).toContain('at frame11');
    expect(text).not.toContain('at frame12');
  });

  // Chromium puts "Error: message" at the top of the stack; Safari and Firefox
  // start straight at the frames. Either way the headline appears once.
  it('states the error once, whichever browser built the stack', () => {
    const chromium = new Error('boom');
    chromium.stack = 'Error: boom\n    at render (app.js:1:1)';
    const safari = new Error('boom');
    safari.stack = 'render@app.js:1:1';

    for (const error of [chromium, safari]) {
      const text = describeCrash(error, '', context);
      expect(text.split('Error: boom')).toHaveLength(2);
      expect(text).toContain('app.js:1:1');
    }
  });

  it('says so when there is no component stack rather than leaving a gap', () => {
    expect(describeCrash(new Error('x'), '', context)).toContain('(not available)');
  });
});

function swallow(event: ErrorEvent) {
  event.preventDefault();
}

function buttonNamed(container: HTMLElement, name: string): HTMLButtonElement {
  const found = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === name);
  if (!found) throw new Error(`no button named "${name}"`);
  return found;
}
