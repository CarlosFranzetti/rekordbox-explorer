/**
 * The keyboard shortcuts, as data.
 *
 * One list drives both the handler and the help sheet, so the sheet cannot
 * drift from what the keys do.
 *
 * The keys are the ones people already have in their hands from Apple Music,
 * iTunes, QuickTime, Plex and Winamp — and, where those disagree or the key
 * belongs to the browser, from the web players (YouTube, Spotify) everyone has
 * used. Three rules decided the awkward cases:
 *
 * - **Space is play/pause**, everywhere, as in every player named above. So a
 *   row in the list does not use Space; Enter plays it.
 * - **Up and Down belong to the list.** Winamp and QuickTime use them for volume,
 *   but here they move the selection, as in Apple Music and iTunes — which is
 *   why volume is Ctrl/⌘ + Up/Down, their binding.
 * - **Nothing the browser owns.** Ctrl/⌘+W, T, N and the function keys are
 *   never taken. Ctrl/⌘+F is the one exception: the track list draws only the
 *   rows on screen, so the browser's own find cannot see the library, and the
 *   search box can.
 */

export type ShortcutAction =
  | 'toggle'
  | 'seekForward'
  | 'seekBack'
  | 'seekForwardFar'
  | 'seekBackFar'
  | 'restart'
  | 'next'
  | 'previous'
  | 'volumeUp'
  | 'volumeDown'
  | 'mute'
  | 'stop'
  | 'search'
  | 'reveal'
  | 'help';

export interface Shortcut {
  action: ShortcutAction;
  /** How the keys are shown. `mod` is ⌘ on a Mac and Ctrl elsewhere. */
  keys: string[][];
  label: string;
  group: 'Playback' | 'Track list' | 'Other';
}

export const SHORTCUTS: Shortcut[] = [
  { action: 'toggle', keys: [['Space'], ['K']], label: 'Play or pause', group: 'Playback' },
  { action: 'next', keys: [['mod', '→'], ['N']], label: 'Next track', group: 'Playback' },
  { action: 'previous', keys: [['mod', '←'], ['P']], label: 'Previous track', group: 'Playback' },
  { action: 'seekForward', keys: [['→']], label: 'Forward 5 seconds', group: 'Playback' },
  { action: 'seekBack', keys: [['←']], label: 'Back 5 seconds', group: 'Playback' },
  { action: 'seekForwardFar', keys: [['Shift', '→'], ['L']], label: 'Forward 30 seconds', group: 'Playback' },
  { action: 'seekBackFar', keys: [['Shift', '←'], ['J']], label: 'Back 30 seconds', group: 'Playback' },
  { action: 'restart', keys: [['0']], label: 'Back to the start of the track', group: 'Playback' },
  { action: 'volumeUp', keys: [['mod', '↑']], label: 'Volume up', group: 'Playback' },
  { action: 'volumeDown', keys: [['mod', '↓']], label: 'Volume down', group: 'Playback' },
  { action: 'mute', keys: [['M']], label: 'Mute', group: 'Playback' },
  { action: 'stop', keys: [['mod', '.']], label: 'Stop and close the player', group: 'Playback' },
  { action: 'search', keys: [['mod', 'F'], ['/']], label: 'Search the library', group: 'Track list' },
  { action: 'reveal', keys: [['mod', 'L'], ['G']], label: 'Go to the track that is playing', group: 'Track list' },
  { action: 'help', keys: [['?']], label: 'Show these shortcuts', group: 'Other' },
];

/** Keys the list itself answers to. Shown on the sheet; handled by the table. */
export const LIST_KEYS: { keys: string[][]; label: string }[] = [
  { keys: [['↑'], ['↓']], label: 'Move up or down the list' },
  { keys: [['Enter']], label: 'Play the selected track' },
  { keys: [['Page Up'], ['Page Down']], label: 'Move a screen at a time' },
  { keys: [['Home'], ['End']], label: 'First or last track' },
  { keys: [['Esc']], label: 'Clear the search, or close a window' },
];

export interface KeyLike {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

/** Which action a key press means, if any. Pure, so it can be tested as a table. */
export function actionFor(e: KeyLike): ShortcutAction | null {
  // Alt combinations belong to the browser and the operating system.
  if (e.altKey) return null;
  const mod = e.ctrlKey || e.metaKey;
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;

  if (mod) {
    switch (key) {
      case 'ArrowRight':
        return 'next';
      case 'ArrowLeft':
        return 'previous';
      case 'ArrowUp':
        return 'volumeUp';
      case 'ArrowDown':
        return 'volumeDown';
      case 'f':
        return 'search';
      case 'l':
        return 'reveal';
      case '.':
        return 'stop';
      default:
        return null; // Every other Ctrl/⌘ combination is left to the browser.
    }
  }

  switch (key) {
    case ' ':
    case 'k':
      return 'toggle';
    case 'ArrowRight':
      return e.shiftKey ? 'seekForwardFar' : 'seekForward';
    case 'ArrowLeft':
      return e.shiftKey ? 'seekBackFar' : 'seekBack';
    case 'l':
      return 'seekForwardFar';
    case 'j':
      return 'seekBackFar';
    case '0':
      return 'restart';
    case 'n':
      return 'next';
    case 'p':
      return 'previous';
    case 'm':
      return 'mute';
    case '/':
      return 'search';
    case 'g':
      return 'reveal';
    case '?':
      return 'help';
    default:
      return null;
  }
}

/**
 * Should a key press here be left alone?
 *
 * Typing in a field must type. A focused button owns Space and Enter. A
 * slider owns its arrows. And while a dialog is open the page behind it is
 * not listening.
 */
export function shouldIgnore(target: EventTarget | null, action: ShortcutAction): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') {
    const type = (target as HTMLInputElement).type;
    // A range is the seek bar or the volume: it keeps its arrow keys, and
    // everything else still works while it has focus.
    if (type !== 'range') return true;
    return action === 'seekForward' || action === 'seekBack' || action === 'seekForwardFar' || action === 'seekBackFar';
  }
  // Space on a focused button presses that button. Play/pause on K still works.
  if (action === 'toggle' && (tag === 'BUTTON' || tag === 'A' || tag === 'TH' || target.getAttribute('role') === 'button')) {
    return true;
  }
  return false;
}

export const isMac = (): boolean =>
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent || '');

/** `mod` → ⌘ or Ctrl, for display only. */
export function displayKey(key: string, mac = isMac()): string {
  if (key === 'mod') return mac ? '⌘' : 'Ctrl';
  return key;
}
