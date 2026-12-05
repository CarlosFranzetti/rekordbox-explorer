import { describe, it, expect } from 'vitest';
import { SHORTCUTS, actionFor, shouldIgnore, displayKey, type KeyLike } from './shortcuts';

const key = (k: string, mods: Partial<KeyLike> = {}): KeyLike => ({
  key: k,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  altKey: false,
  ...mods,
});

describe('which key does what', () => {
  it('uses the keys every player uses', () => {
    expect(actionFor(key(' '))).toBe('toggle');
    expect(actionFor(key('k'))).toBe('toggle');
    expect(actionFor(key('ArrowRight'))).toBe('seekForward');
    expect(actionFor(key('ArrowLeft'))).toBe('seekBack');
    expect(actionFor(key('ArrowRight', { shiftKey: true }))).toBe('seekForwardFar');
    expect(actionFor(key('m'))).toBe('mute');
    expect(actionFor(key('/'))).toBe('search');
    expect(actionFor(key('?', { shiftKey: true }))).toBe('help');
  });

  // Apple Music and iTunes: ⌘/Ctrl + arrows for tracks and volume.
  it('treats Ctrl and ⌘ alike', () => {
    for (const mod of [{ ctrlKey: true }, { metaKey: true }]) {
      expect(actionFor(key('ArrowRight', mod))).toBe('next');
      expect(actionFor(key('ArrowLeft', mod))).toBe('previous');
      expect(actionFor(key('ArrowUp', mod))).toBe('volumeUp');
      expect(actionFor(key('ArrowDown', mod))).toBe('volumeDown');
      expect(actionFor(key('f', mod))).toBe('search');
      expect(actionFor(key('.', mod))).toBe('stop');
    }
  });

  it('does not care about Caps Lock', () => {
    expect(actionFor(key('M'))).toBe('mute');
    expect(actionFor(key('K'))).toBe('toggle');
  });

  // Up and Down move the selection in the list; the table handles them.
  it('leaves the plain up and down arrows to the list', () => {
    expect(actionFor(key('ArrowUp'))).toBeNull();
    expect(actionFor(key('ArrowDown'))).toBeNull();
    expect(actionFor(key('Enter'))).toBeNull();
  });

  it('never takes a key that belongs to the browser', () => {
    for (const k of ['w', 't', 'n', 'r', 'p', 's', 'a', 'c', 'v', 'x', 'z']) {
      expect(actionFor(key(k, { ctrlKey: true }))).toBeNull();
      expect(actionFor(key(k, { metaKey: true }))).toBeNull();
    }
    expect(actionFor(key('ArrowLeft', { altKey: true }))).toBeNull(); // browser Back
    expect(actionFor(key('F5'))).toBeNull();
  });

  it('shows every action it handles on the help sheet', () => {
    const shown = new Set(SHORTCUTS.map((s) => s.action));
    const handled = [' ', 'ArrowRight', 'ArrowLeft', 'l', 'j', '0', 'n', 'p', 'm', '/', 'g', '?'].map((k) => actionFor(key(k)));
    for (const action of handled) expect(shown.has(action!)).toBe(true);
  });
});

describe('when a key press is left alone', () => {
  const el = (html: string) => {
    const host = document.createElement('div');
    host.innerHTML = html;
    return host.firstElementChild as HTMLElement;
  };

  it('lets typing in a box be typing', () => {
    expect(shouldIgnore(el('<input type="text">'), 'toggle')).toBe(true);
    expect(shouldIgnore(el('<input type="text">'), 'mute')).toBe(true);
    expect(shouldIgnore(el('<textarea></textarea>'), 'search')).toBe(true);
  });

  it('lets a focused button keep Space, but not the other keys', () => {
    expect(shouldIgnore(el('<button>Sort</button>'), 'toggle')).toBe(true);
    expect(shouldIgnore(el('<button>Sort</button>'), 'mute')).toBe(false);
  });

  // A row in the track list is a <tr>: Space there must still play and pause.
  it('plays and pauses from a row in the list', () => {
    expect(shouldIgnore(el('<table><tbody><tr tabindex="0"></tr></tbody></table>').querySelector('tr'), 'toggle')).toBe(false);
  });

  it('lets the seek bar keep its own arrows', () => {
    const range = el('<input type="range">');
    expect(shouldIgnore(range, 'seekForward')).toBe(true);
    expect(shouldIgnore(range, 'toggle')).toBe(false);
  });
});

describe('displayKey', () => {
  it('shows ⌘ on a Mac and Ctrl elsewhere', () => {
    expect(displayKey('mod', true)).toBe('⌘');
    expect(displayKey('mod', false)).toBe('Ctrl');
    expect(displayKey('Space', true)).toBe('Space');
  });
});
