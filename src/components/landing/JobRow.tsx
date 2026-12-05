import { Fragment, forwardRef, useId } from 'react';
import type { ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * How loud a row is.
 *
 * - `primary`: the one thing most people came for. Exactly one on screen.
 * - `standard`: the other main jobs.
 * - `slow`: a main job that works but is slow on this device; dashed, so it
 *   reads as the deliberate second choice.
 * - `tool`: smaller, for the "Tools" group.
 */
export type JobRowTone = 'primary' | 'standard' | 'slow' | 'tool';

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

/**
 * The glyph on a solid primary square.
 *
 * The default theme pairs a bright #00AAFF primary with a near-white
 * primary-foreground: 2.45:1, which fails. Midnight (5.26:1), light (6.43:1)
 * and arctic (5.87:1) pass. So only in the default theme — `theme-dark`, or no
 * theme class before settings load — the glyph takes the page's background
 * colour instead, 7.23:1. index.css is left alone; other screens are not this
 * component's to change.
 */
export const ON_PRIMARY =
  'text-primary-foreground [:root:not(.theme-light):not(.theme-arctic):not(.theme-midnight)_&]:text-background';

const TONES: Record<JobRowTone, { row: string; icon: string }> = {
  primary: {
    row: 'min-h-[68px] border-primary bg-primary/10 hover:bg-primary/15 active:bg-primary/20',
    icon: cn('h-10 w-10 bg-primary [&>svg]:h-5 [&>svg]:w-5', ON_PRIMARY),
  },
  standard: {
    row: 'min-h-[68px] border-border bg-card hover:border-foreground/30 hover:bg-secondary active:bg-secondary',
    icon: 'h-10 w-10 bg-secondary text-foreground [&>svg]:h-5 [&>svg]:w-5',
  },
  slow: {
    row: 'min-h-[60px] border-dashed border-foreground/30 bg-transparent hover:border-foreground/50 hover:bg-secondary/60 active:bg-secondary',
    icon: 'h-10 w-10 bg-secondary/60 text-foreground [&>svg]:h-5 [&>svg]:w-5',
  },
  tool: {
    row: 'min-h-[56px] border-border bg-card hover:border-foreground/30 hover:bg-secondary active:bg-secondary',
    icon: 'h-8 w-8 bg-secondary text-foreground [&>svg]:h-4 [&>svg]:w-4',
  },
};

/**
 * One job on the opening screen, said the way a DJ would say it, with one line
 * on what happens. The whole row is the button.
 */
export const JobRow = forwardRef<HTMLButtonElement, JobRowProps>(function JobRow(
  { icon, title, description, onClick, tone = 'standard' },
  ref
) {
  const id = useId();
  const t = TONES[tone];
  const small = tone === 'tool';
  return (
    <button
      ref={ref}
      type="button"
      onClick={onClick}
      aria-labelledby={`${id}-t`}
      aria-describedby={`${id}-d`}
      data-tone={tone}
      className={cn(
        'group flex w-full items-center gap-3 rounded-xl border text-left',
        small ? 'px-3 py-2.5' : 'px-3 py-3',
        'transition-colors motion-reduce:transition-none',
        FOCUS,
        t.row
      )}
    >
      <span aria-hidden="true" className={cn('flex shrink-0 items-center justify-center rounded-lg', t.icon)}>
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span
          id={`${id}-t`}
          className={cn('block font-semibold leading-snug text-foreground', small ? 'text-sm' : 'text-[15px]')}
        >
          {title}
        </span>
        <span
          id={`${id}-d`}
          className={cn('mt-0.5 block leading-snug text-foreground/80', small ? 'text-xs' : 'text-sm')}
        >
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

/** A path the DJ will see on the drive, step by step. */
export function DrivePath({ parts }: { parts: string[] }) {
  return (
    <span className="font-mono text-[0.85em]">
      {parts.map((p, i) => (
        <Fragment key={p}>
          {i > 0 && ' '}
          <span className="whitespace-nowrap">{i > 0 ? `→ ${p}` : p}</span>
        </Fragment>
      ))}
    </span>
  );
}

/** A heading over a group of rows. */
export function GroupLabel({ id, children }: { id: string; children: ReactNode }) {
  return (
    <h2 id={id} className="px-1 text-xs font-semibold uppercase tracking-wider text-foreground/70">
      {children}
    </h2>
  );
}
