import { useEffect, useRef } from 'react';
import type { ComponentProps, ReactNode } from 'react';
import { JobRow } from './JobRow';

/**
 * A job row that opens one of the self-contained dialogs
 * (`RecoverFromFilesDialog`, `RelocateXmlDialog`).
 *
 * Those dialogs render their own small trigger button while closed and the
 * modal in its place while open, and take no props to change that. So the
 * dialog is mounted in a slot whose trigger is hidden, and this row presses
 * it. The modal itself, when open, is the slot's child and shows as normal.
 * The hidden trigger is out of the accessibility tree, so the row is the only
 * button a keyboard or screen reader meets.
 */
export function DialogRow({
  dialog,
  ...row
}: Omit<ComponentProps<typeof JobRow>, 'onClick'> & { dialog: ReactNode }) {
  const slot = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const opened = useRef(false);

  // When the dialog closes its trigger comes back and focus is left on
  // nothing. Put it back on the row that opened it.
  useEffect(() => {
    const el = slot.current;
    if (!el || typeof MutationObserver === 'undefined') return;
    const observer = new MutationObserver(() => {
      const closed = el.firstElementChild?.tagName === 'BUTTON';
      if (closed && opened.current) {
        opened.current = false;
        const active = document.activeElement;
        if (!active || active === document.body || !document.contains(active)) button.current?.focus();
      }
    });
    observer.observe(el, { childList: true });
    return () => observer.disconnect();
  }, []);

  const open = () => {
    const trigger = slot.current?.querySelector<HTMLButtonElement>(':scope > button');
    if (!trigger) return;
    opened.current = true;
    trigger.click();
  };

  return (
    <>
      <JobRow ref={button} {...row} onClick={open} />
      <div ref={slot} data-dialog-slot className="contents [&>button]:hidden">
        {dialog}
      </div>
    </>
  );
}
