import { useEffect, useRef } from 'react';
import { actionFor, shouldIgnore, type ShortcutAction } from '@/lib/shortcuts';

/**
 * Listens for the shortcut keys on the whole window.
 *
 * The handlers live in a ref so the listener is attached once: the player's
 * position changes many times a second, and re-binding a window listener on
 * every tick would be wasteful and, worse, could drop a key press landing
 * between the two.
 */
export function usePlayerShortcuts(handlers: Partial<Record<ShortcutAction, () => void>>, enabled = true): void {
  const latest = useRef(handlers);
  latest.current = handlers;

  useEffect(() => {
    if (!enabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      // Something nearer the key already dealt with it — a row moving the
      // selection, a dialog closing on Escape.
      if (event.defaultPrevented || event.isComposing) return;
      // A dialog is open: the page behind it is not listening.
      // Radix dialogs (the playlist editor, Settings, My drives on this branch)
      // mark themselves open with data-state rather than aria-modal.
      if (
        document.querySelector(
          '[role="dialog"][aria-modal="true"], [role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]'
        )
      )
        return;
      const action = actionFor(event);
      if (!action || shouldIgnore(event.target, action)) return;
      const run = latest.current[action];
      if (!run) return;
      // Stops Space scrolling the page, "/" starting Firefox's quick find,
      // and Ctrl/⌘+F opening a find bar that cannot see the track list.
      event.preventDefault();
      run();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [enabled]);
}
