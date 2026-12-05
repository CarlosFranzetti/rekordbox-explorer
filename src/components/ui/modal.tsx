import { useEffect, useLayoutEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';

/**
 * The shell the hand-rolled tool dialogs share: a fixed overlay and a panel that
 * behaves like a dialog for a keyboard.
 *
 * - `role="dialog"`, `aria-modal`, named by the heading whose id is `labelledBy`.
 * - Focus moves to that heading on open (so a screen reader reads the title
 *   first), Tab and Shift+Tab cycle inside the panel, Escape calls `onClose`.
 * - Everything else on the page is made `inert` while it is open, by marking the
 *   other children of <body>: the dialog is portalled there, so no file that
 *   renders a dialog needs to know about it. Without `inert` support the focus
 *   trap alone still holds Tab in.
 * - On close, focus goes back to whatever had it when the dialog opened. The
 *   caller keeps its trigger mounted behind the overlay, so that element is
 *   still there to receive it.
 *
 * Clicking the dark overlay does nothing, as before.
 */
const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function focusablesIn(panel: HTMLElement): HTMLElement[] {
  return Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => {
    if (el.closest('[hidden]')) return false;
    const style = window.getComputedStyle(el);
    return style.display !== 'none' && style.visibility !== 'hidden';
  });
}

export function Modal({
  labelledBy,
  onClose,
  className,
  children,
}: {
  /** id of the heading that names the dialog. */
  labelledBy: string;
  onClose: () => void;
  /** Classes for the panel. */
  className?: string;
  children: ReactNode;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement | null>(null);
  if (!hostRef.current) hostRef.current = document.createElement('div');
  // Latest onClose without re-running the effect that listens for the key.
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useLayoutEffect(() => {
    const host = hostRef.current!;
    document.body.appendChild(host);
    const active = document.activeElement;
    const opener = active instanceof HTMLElement && active !== document.body ? active : null;

    const madeInert: Element[] = [];
    for (const child of Array.from(document.body.children)) {
      if (child === host || child.hasAttribute('inert') || child.tagName === 'SCRIPT') continue;
      child.setAttribute('inert', '');
      madeInert.push(child);
    }

    return () => {
      madeInert.forEach((el) => el.removeAttribute('inert'));
      host.remove();
      if (opener?.isConnected) opener.focus();
    };
  }, []);

  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    const heading = document.getElementById(labelledBy);
    const target = heading && panel.contains(heading) ? heading : panel;
    if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
    target.style.outline = 'none';
    target.focus();

    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const items = focusablesIn(panel);
      if (items.length === 0) {
        event.preventDefault();
        panel.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      const inside = active instanceof Node && panel.contains(active);
      if (event.shiftKey) {
        // From the heading (not itself in the tab order) or the first control: wrap.
        if (!inside || active === first || active === target) {
          event.preventDefault();
          last.focus();
        }
      } else if (!inside || active === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [labelledBy]);

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/60 p-4">
      <div ref={panelRef} role="dialog" aria-modal="true" aria-labelledby={labelledBy} className={className}>
        {children}
      </div>
    </div>,
    hostRef.current,
  );
}
