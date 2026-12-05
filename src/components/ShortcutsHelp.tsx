import { useId } from 'react';
import { Modal } from '@/components/ui/modal';
import { Button } from '@/components/ui/button';
import { LIST_KEYS, SHORTCUTS, displayKey } from '@/lib/shortcuts';

/** The sheet behind "?". Drawn from the same list the key handler reads. */

function Keys({ combos }: { combos: string[][] }) {
  return (
    <span className="flex shrink-0 flex-wrap items-center justify-end gap-x-2 gap-y-1">
      {combos.map((combo, i) => (
        <span key={i} className="flex items-center gap-1">
          {i > 0 && <span className="text-xs text-muted-foreground">or</span>}
          {combo.map((key) => (
            <kbd
              key={key}
              className="min-w-[1.75rem] rounded border border-border bg-muted px-1.5 py-0.5 text-center font-mono text-xs text-foreground"
            >
              {displayKey(key)}
            </kbd>
          ))}
        </span>
      ))}
    </span>
  );
}

export function ShortcutsHelp({ onClose }: { onClose: () => void }) {
  const titleId = useId();
  const groups = ['Playback', 'Track list', 'Other'] as const;

  return (
    <Modal labelledBy={titleId} onClose={onClose} className="my-8 w-full max-w-lg rounded-lg border border-border bg-card p-4 shadow-xl">
      <div className="mb-3 flex items-center justify-between">
        <h2 id={titleId} tabIndex={-1} className="text-base font-semibold text-foreground outline-none">
          Keyboard shortcuts
        </h2>
        <Button variant="ghost" size="sm" onClick={onClose}>
          Close
        </Button>
      </div>
      <p className="mb-3 text-sm text-muted-foreground">
        The same keys as the players you already use. They work anywhere on the page except while you are typing in a box.
      </p>
      {groups.map((group) => (
        <section key={group} className="mb-4 last:mb-0">
          <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{group}</h3>
          <ul className="divide-y divide-border">
            {SHORTCUTS.filter((s) => s.group === group).map((s) => (
              <li key={s.action} className="flex items-center justify-between gap-4 py-1.5 text-sm text-foreground">
                <span>{s.label}</span>
                <Keys combos={s.keys} />
              </li>
            ))}
            {group === 'Track list' &&
              LIST_KEYS.map((s) => (
                <li key={s.label} className="flex items-center justify-between gap-4 py-1.5 text-sm text-foreground">
                  <span>{s.label}</span>
                  <Keys combos={s.keys} />
                </li>
              ))}
          </ul>
        </section>
      ))}
    </Modal>
  );
}
