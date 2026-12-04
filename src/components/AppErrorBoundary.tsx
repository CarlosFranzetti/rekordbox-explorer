import { Component, type ErrorInfo, type ReactNode } from 'react';

/**
 * The last line of defence against a blank white page.
 *
 * Without a boundary, an error thrown while rendering unmounts the whole React
 * tree and leaves an empty document — which, from the outside, is exactly what
 * a broken deploy looks like. That is the leading explanation for the production
 * rollback this project never diagnosed: whatever went wrong, nobody could see
 * it, and on a phone there is no console to look in.
 *
 * So this does two jobs. It says what state things are in, because the first
 * question after a crash is whether the drive is all right. And it puts the
 * error itself on screen, in a box that can be copied with a thumb, because an
 * error nobody can read is an error nobody can fix.
 *
 * It only catches errors thrown during rendering. A rejected promise or a
 * failed event handler does not unmount anything, so those are left to the code
 * that owns them — taking the whole app down for one would be the cure being
 * worse than the disease. An error thrown before React mounts at all (the
 * bundle failing to load or evaluate) is out of any boundary's reach; the boot
 * screen in index.html covers that case.
 */

export interface CrashContext {
  /** ISO timestamp. */
  when: string;
  /** The entry script's URL. Its content hash pins the exact build. */
  build: string;
  userAgent: string;
}

/**
 * Everything a fix needs, as plain text.
 *
 * Deliberately excludes the page URL's query and hash, and anything from the
 * library itself: this gets pasted into issues and messages.
 */
export function describeCrash(error: Error, componentStack: string, context: CrashContext): string {
  const headline = `${error.name}: ${error.message}`;
  const frames = (error.stack ?? '').split('\n');
  // Chromium repeats the headline as the first line of the stack; Safari and
  // Firefox do not. Drop the repeat so the report reads the same everywhere.
  if (frames[0]?.trim() === headline) frames.shift();

  return [
    'Rekordbox Explorer crashed',
    `When:    ${context.when}`,
    `Build:   ${context.build}`,
    `Browser: ${context.userAgent}`,
    '',
    headline,
    frames.slice(0, 12).join('\n'),
    '',
    'Component stack:',
    componentStack.trim() || '(not available)',
  ].join('\n');
}

function currentContext(): CrashContext {
  // The hashed entry chunk identifies the build without baking a version into
  // the bundle — which would change every asset hash on every commit.
  const entry = document.querySelector<HTMLScriptElement>('script[type="module"][src]');
  return {
    when: new Date().toISOString(),
    build: entry ? new URL(entry.src, window.location.href).pathname : 'unknown',
    userAgent: navigator.userAgent,
  };
}

interface AppErrorBoundaryProps {
  children: ReactNode;
  /**
   * What is true about the user's drive right now. Passed in rather than
   * written here because it differs by build: the viewer writes only for
   * backups and restores, the editor writes playlists — and a reassurance that
   * is false is worse than none.
   */
  reassurance?: string;
  /**
   * Render this instead of the crash screen. Pass `null` to wrap something
   * optional that must never be able to take the app down with it.
   */
  fallback?: ReactNode;
}

interface AppErrorBoundaryState {
  error: Error | null;
  details: string;
  copied: boolean;
}

export class AppErrorBoundary extends Component<AppErrorBoundaryProps, AppErrorBoundaryState> {
  state: AppErrorBoundaryState = { error: null, details: '', copied: false };

  static getDerivedStateFromError(thrown: unknown): Partial<AppErrorBoundaryState> {
    // Anything can be thrown, not only Errors.
    return { error: thrown instanceof Error ? thrown : new Error(String(thrown)) };
  }

  componentDidCatch(thrown: unknown, info: ErrorInfo): void {
    const error = thrown instanceof Error ? thrown : new Error(String(thrown));
    this.setState({ details: describeCrash(error, info.componentStack ?? '', currentContext()) });
  }

  private handleReload = () => {
    window.location.reload();
  };

  private handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(this.state.details);
      this.setState({ copied: true });
    } catch {
      // No clipboard access (an insecure context, or a browser that refuses
      // without a gesture it recognises). The text is in a selectable box for
      // exactly this case, so there is nothing more to do here.
    }
  };

  render() {
    const { error, details, copied } = this.state;
    if (!error) return this.props.children;
    if (this.props.fallback !== undefined) return this.props.fallback;

    const button =
      'flex h-11 w-full items-center justify-center rounded-md px-4 text-sm font-medium transition-colors';

    return (
      <div
        role="alert"
        className="flex min-h-[100dvh] items-center justify-center bg-background p-4 text-foreground"
      >
        <div className="w-full max-w-md space-y-4 rounded-xl border border-border bg-card p-5">
          <div className="space-y-2">
            <h1 className="text-lg font-semibold">This screen crashed</h1>
            {this.props.reassurance && (
              <p className="text-sm text-foreground">{this.props.reassurance}</p>
            )}
            <p className="text-sm text-muted-foreground">
              Reloading usually fixes it. You will need to open your drive again afterwards.
            </p>
          </div>

          <button
            type="button"
            onClick={this.handleReload}
            className={`${button} bg-primary text-primary-foreground hover:bg-primary/90`}
          >
            Reload the app
          </button>

          <div className="space-y-2 border-t border-border pt-4">
            <p className="text-xs text-muted-foreground">
              If it keeps happening, this is what a fix needs. Nothing is sent anywhere — copy
              it and pass it on yourself.
            </p>
            <textarea
              readOnly
              aria-label="Error details"
              value={details || `${error.name}: ${error.message}`}
              onFocus={(e) => e.currentTarget.select()}
              className="h-32 w-full resize-none rounded-md border border-border bg-background p-2 font-mono text-[0.625rem] leading-snug text-muted-foreground"
            />
            <button
              type="button"
              onClick={() => void this.handleCopy()}
              className={`${button} border border-border hover:bg-accent`}
            >
              {copied ? 'Copied' : 'Copy error details'}
            </button>
            <a
              href="https://github.com/CarlosFranzetti/rekordbox-explorer/issues/new?template=bug_report.yml"
              target="_blank"
              rel="noopener noreferrer"
              className="block text-center text-xs text-primary underline-offset-2 hover:underline"
            >
              Report it on GitHub — paste the details there
            </a>
          </div>
        </div>
      </div>
    );
  }
}
