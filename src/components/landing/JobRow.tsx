import { forwardRef, useId } from 'react';
import type { ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * How loud a row is. One `primary` row at a time (the daily job); `urgent` is
 * for the recovery row when the library has just failed to open; the rest are
 * `quiet`.
 */
export type JobRowTone = 'primary' | 'urgent' | 'quiet';

interface JobRowProps {
  icon: ReactNode;
  title: string;
  /** One line on what happens when it is pressed. */
  description: ReactNode;
  onClick?: () => void;
  tone?: JobRowTone;
}

const FOCUS =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background';

// The default theme's primary is a bright #00AAFF, and its primary-foreground
// is near-white: 2.4:1, too faint even for an icon. The three other themes
// pair a dark primary with a light foreground and pass. So in the default
// theme only — no theme class, or theme-dark — the glyph on the blue square
// takes the page's dark background colour instead (7.2:1). index.css is not
// changed for this.
export const ON_PRIMARY =
  'text-primary-foreground [:root:not(.theme-light):not(.theme-arctic):not(.theme-midnight)_&]:text-background';

const TONES: Record<JobRowTone, { row: string; icon: string }> = {
  primary: {
    row: 'border-primary/70 bg-primary/10 hover:bg-primary/15 active:bg-primary/20',
    icon: cn('bg-primary', ON_PRIMARY),
  },
  urgent: {
    row: 'border-destructive/70 bg-destructive/10 hover:bg-destructive/15 active:bg-destructive/20',
    icon: 'bg-destructive/20 text-foreground',
  },
  quiet: {
    row: 'border-border bg-card hover:border-foreground/25 hover:bg-secondary active:bg-secondary',
    icon: 'bg-secondary text-foreground',
  },
};

/**
 * One job on the opening screen, written the way a DJ would say it, with one
 * line on what happens. The whole row is the button.
 */
export const JobRow = forwardRef<HTMLButtonElement, JobRowProps>(function JobRow(
  { icon, title, description, onClick, tone = 'quiet' },
  ref
) {
  const id = useId();
  const t = TONES[tone];
  return (
    <button
      ref={ref}
      type="button"
      onClick={onClick}
      aria-labelledby={`${id}-t`}
      aria-describedby={`${id}-d`}
      className={cn(
        'group flex min-h-[64px] w-full items-center gap-3 rounded-xl border px-3 py-3 text-left',
        'transition-colors motion-reduce:transition-none',
        FOCUS,
        t.row
      )}
    >
      <span
        aria-hidden="true"
        className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-lg [&>svg]:h-5 [&>svg]:w-5', t.icon)}
      >
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span id={`${id}-t`} className="block text-[15px] font-semibold leading-snug text-foreground">
          {title}
        </span>
        <span id={`${id}-d`} className="mt-0.5 block text-sm leading-snug text-foreground/75">
          {description}
        </span>
      </span>
      <ChevronRight
        aria-hidden="true"
        className="h-5 w-5 shrink-0 text-foreground/60 transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none motion-reduce:group-hover:translate-x-0"
      />
    </button>
  );
});

/**
 * The deliberate second choice under a job: smaller, dashed, still a full
 * 44px target. Used for the slow whole-drive route on a phone and the
 * library-file-only route on a computer.
 */
export function AltRow({
  icon,
  label,
  note,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  note?: string;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'flex min-h-[44px] w-full items-center gap-2 rounded-lg border border-dashed border-foreground/25 px-3 py-2 text-left text-sm',
        'text-foreground/75 transition-colors hover:border-foreground/40 hover:bg-secondary/60 motion-reduce:transition-none',
        FOCUS,
        '[&>svg]:h-4 [&>svg]:w-4 [&>svg]:shrink-0'
      )}
    >
      {icon}
      <span className="min-w-0">
        <span className="font-semibold text-foreground">{label}</span>
        {note && <span> &middot; {note}</span>}
      </span>
    </button>
  );
}

/** Inline code for a path the DJ will see on the drive. */
export function PathCode({ children }: { children: ReactNode }) {
  return <code className="whitespace-nowrap rounded bg-muted px-1 py-0.5 font-mono text-[0.8em] text-foreground">{children}</code>;
}
