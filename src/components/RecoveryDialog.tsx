import { useId, useState } from 'react';
import type { ReactNode } from 'react';
import { LifeBuoy, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { attemptRecovery, type RecoveryReport } from '@/lib/recovery';
import { RecoveryReportView } from '@/components/RecoveryReportView';

/**
 * "Attempt USB recovery" — for the morning after a drive was pulled mid-write.
 *
 * The premise is not repair. A database that lost its unflushed pages cannot be
 * reconstructed, and telling someone otherwise sends them hunting for a tool
 * that cannot exist. What *does* work is that a stick usually carries more than
 * one library, written at different times, and the one that was not open when
 * the drive vanished is generally fine.
 *
 * So this reads every library it can find, shows the health of each, and offers
 * a rekordbox XML built from whichever kept the most. It never writes. (Backups,
 * which do write, are a separate window: backup/BackupsDialog.tsx.)
 */

/** `trigger` replaces the built-in button: it is given the function that opens the dialog. */
export function RecoveryDialog({
  root,
  trigger,
}: {
  root: FileSystemDirectoryHandle | null;
  trigger?: (open: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const titleId = useId();
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [report, setReport] = useState<RecoveryReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    if (!root) return;
    setBusy(true);
    setError(null);
    setReport(null);
    setProgress(null);
    try {
      setReport(await attemptRecovery(root, { onProgress: (p) => setProgress({ done: p.done, total: p.total }) }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Recovery could not run.');
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }

  function download() {
    if (!report?.xml) return;
    const blob = new Blob([report.xml], { type: 'application/xml' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'recovered-rekordbox.xml';
    a.click();
    // Not at once: Safari and older Firefox can cancel a download whose URL
    // is revoked before it has started, and this file cannot be regenerated
    // without doing the work again.
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }

  // The trigger stays mounted while the dialog is open, so focus has somewhere
  // to return to when it closes.
  const opener = trigger ? (
    trigger(() => setOpen(true))
  ) : (
      <Button
        variant="ghost"
        size="sm"
        className="h-8 gap-1.5 px-2 text-xs"
        onClick={() => setOpen(true)}
        title="Recover playlists from a damaged drive"
      >
        <LifeBuoy className="h-4 w-4" />
        <span className="hidden sm:inline">Recovery</span>
      </Button>
  );

  return (
    <>
      {opener}
      {open && (
      <Modal
        labelledBy={titleId}
        onClose={() => setOpen(false)}
        className="my-8 w-full max-w-lg rounded-lg border border-border bg-card p-4 shadow-xl"
      >
        <div className="mb-3 flex items-center justify-between">
          <h2 id={titleId} className="flex items-center gap-2 text-base font-semibold">
            <LifeBuoy className="h-4 w-4" />
            Attempt USB recovery
          </h2>
          <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>
            Close
          </Button>
        </div>

        <p className="text-sm text-muted-foreground">
          For a drive that was unplugged without ejecting. This reads every library on the
          stick — rekordbox, OneLibrary and Engine DJ — and rebuilds your playlists from
          whichever survived. <strong className="text-foreground">Recovery itself writes nothing to the drive.</strong>
        </p>

        {!root && (
          <p className="mt-3 rounded border border-warning/30 bg-warning/10 p-2 text-xs text-muted-foreground">
            Open a USB drive first. Recovery needs the whole drive, not a single file, because
            the library that survived may not be the one you were using.
          </p>
        )}

        <Button className="mt-3 w-full gap-2" onClick={run} disabled={!root || busy}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <LifeBuoy className="h-4 w-4" />}
          {busy
            ? progress && progress.total > 0
              ? `Reading cue points ${progress.done.toLocaleString()} of ${progress.total.toLocaleString()}`
              : 'Scanning every library…'
            : 'Scan this drive'}
        </Button>

        {error && (
          <p className="mt-3 rounded border border-destructive/30 bg-destructive/10 p-2 text-xs text-destructive">
            {error}
          </p>
        )}

        {report && <RecoveryReportView report={report} onDownload={download} />}
      </Modal>
      )}
    </>
  );
}
