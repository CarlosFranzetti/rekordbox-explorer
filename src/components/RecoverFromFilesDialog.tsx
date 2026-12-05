import { useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { LifeBuoy, Loader2, FileUp } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { RecoveryReportView } from '@/components/RecoveryReportView';
import { attemptRecovery, toRekordboxXml, type RecoveryReport } from '@/lib/recovery';
import { rootFromLibraryFiles, type LibraryFilesRoot } from '@/lib/recovery/from-files';

/**
 * Recover playlists from a handful of picked files.
 *
 * Made for the phone. iOS cannot give a web page a whole drive, and a corrupt
 * export.pdb never gets past the opening screen, so the "Attempt USB recovery"
 * button inside a loaded library is out of reach for exactly the person who needs
 * it. Here the DJ picks the small database files one by one instead, and the same
 * engine reads them. Nothing is written anywhere: the files are only read, in the
 * browser, and the result is an XML to download.
 */

const code = 'rounded bg-muted px-1 py-0.5 font-mono text-xs text-foreground';

/** `trigger` replaces the built-in button: it is given the function that opens the dialog. */
export function RecoverFromFilesDialog({ trigger }: { trigger?: (open: () => void) => ReactNode } = {}) {
  const [open, setOpen] = useState(false);
  const titleId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [picked, setPicked] = useState<Pick<LibraryFilesRoot, 'recognised' | 'ignored'> | null>(null);
  const [report, setReport] = useState<RecoveryReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Same default the whole-drive recovery uses when a drive has no name.
  const [volume, setVolume] = useState('USB');

  function close() {
    setOpen(false);
    setPicked(null);
    setReport(null);
    setError(null);
    setBusy(false);
  }

  async function run(files: File[]) {
    setBusy(true);
    setError(null);
    setReport(null);
    setPicked(null);
    try {
      const { root, recognised, ignored } = await rootFromLibraryFiles(files);
      setPicked({ recognised, ignored });
      if (recognised.length === 0) return;
      setReport(await attemptRecovery(root));
    } catch (err) {
      setError(
        (err instanceof Error ? err.message : 'Recovery could not run.') +
          ' Nothing was written to your drive. Close this window and pick the files again.'
      );
    } finally {
      setBusy(false);
    }
  }

  function download() {
    const library = report?.best?.library;
    if (!library) return;
    // Rebuilt here, not taken from the report, so the drive name typed above is
    // the one in every track's Location.
    const xml = toRekordboxXml(library, { volumeName: volume.trim() || 'USB' });
    const url = URL.createObjectURL(new Blob([xml], { type: 'application/xml' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'recovered-rekordbox.xml';
    a.click();
    // Not at once: Safari and older Firefox can cancel a download whose URL
    // is revoked before it has started.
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
        className="w-full gap-2 text-xs text-muted-foreground"
        onClick={() => setOpen(true)}
      >
        <LifeBuoy className="h-4 w-4" />
        Library will not open? Recover playlists from the database files
      </Button>
  );

  return (
    <>
      {opener}
      {open && (
      <Modal
        labelledBy={titleId}
        onClose={close}
        className="my-8 w-full max-w-lg space-y-4 rounded-lg border border-border bg-card p-4 text-left shadow-xl"
      >
        <div className="flex items-center justify-between">
          <h2 id={titleId} className="flex items-center gap-2 text-base font-semibold text-foreground">
            <LifeBuoy className="h-4 w-4" />
            Recover from files
          </h2>
          <Button variant="ghost" size="sm" onClick={close}>
            Close
          </Button>
        </div>

        <p className="text-sm text-muted-foreground">
          If your library will not open, a second library on the same stick may have survived. Pick
          the database files below and your playlists are rebuilt from whichever is intact.{' '}
          <strong className="text-foreground">Nothing is written to your drive</strong> and nothing is
          uploaded.
        </p>

        <div className="rounded border border-border p-3 text-xs text-muted-foreground">
          <p className="mb-1.5">Pick whichever of these exist. More is better, and they are small:</p>
          <ul className="space-y-1">
            <li>
              <code className={code}>PIONEER/rekordbox/export.pdb</code>
            </li>
            <li>
              <code className={code}>PIONEER/rekordbox/exportLibrary.db</code>
            </li>
            <li>
              <code className={code}>Engine Library/Database2/m.db</code>
            </li>
          </ul>
          <p className="mt-1.5">
            Files ending <code className={code}>-wal</code> or <code className={code}>-journal</code>{' '}
            beside them are welcome too.
          </p>
        </div>

        {/* No accept filter: iOS greys out .db and .pdb under most accept strings. */}
        <input
          ref={inputRef}
          type="file"
          multiple
          aria-label="Library files"
          className="hidden"
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = '';
            if (files.length) void run(files);
          }}
        />
        <Button className="w-full gap-2" onClick={() => inputRef.current?.click()} disabled={busy}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileUp className="h-4 w-4" />}
          {busy ? 'Reading the files…' : 'Choose files'}
        </Button>

        {error && (
          <p role="alert" className="rounded border border-destructive/30 bg-destructive/10 p-2 text-xs text-destructive">
            {error}
          </p>
        )}

        {picked && (
          <div className="space-y-2 text-xs">
            {picked.recognised.length > 0 && (
              <div>
                <p className="font-medium uppercase tracking-wide text-muted-foreground">Recognised</p>
                <ul className="mt-1 space-y-1 text-muted-foreground" data-testid="recognised">
                  {picked.recognised.map((r) => (
                    <li key={r.as}>
                      {r.file} <span aria-hidden>→</span> <code className={code}>{r.as}</code>
                      {r.note && <span> ({r.note})</span>}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {picked.ignored.length > 0 && (
              <div>
                <p className="font-medium uppercase tracking-wide text-muted-foreground">Ignored</p>
                <ul className="mt-1 space-y-1 text-muted-foreground" data-testid="ignored">
                  {picked.ignored.map((i) => (
                    <li key={i}>{i}</li>
                  ))}
                </ul>
              </div>
            )}
            {picked.recognised.length === 0 && (
              <p className="rounded border border-warning/30 bg-warning/10 p-2 text-muted-foreground">
                None of those files is a rekordbox or Engine library file, so nothing was read. Your
                drive was not touched. Pick the files named above, from the USB itself.
              </p>
            )}
          </div>
        )}

        {report && (
          <>
            <RecoveryReportView report={report} onDownload={download}>
              <div className="space-y-1">
                <label htmlFor="recover-volume" className="text-xs font-medium text-foreground">
                  Name of your USB drive
                </label>
                <input
                  id="recover-volume"
                  value={volume}
                  onChange={(e) => setVolume(e.target.value)}
                  autoCapitalize="off"
                  autoCorrect="off"
                  spellCheck={false}
                  className="h-10 w-full rounded-md border border-border bg-background px-3 font-mono text-sm text-foreground"
                />
                <p className="text-xs text-muted-foreground">
                  Every track in the XML is filed under this drive name, and rekordbox only finds
                  your music if it matches the name the drive has on your computer. If it is wrong
                  later, the “Point an XML at another drive” tool on the opening screen fixes it.
                </p>
              </div>
            </RecoveryReportView>
            <p className="rounded border border-border p-2 text-xs text-muted-foreground">
              Only the library files were read. The audio on the stick was <strong>not</strong>{' '}
              checked, so the XML lists every track the library knew about, whether or not its file
              is still on the drive. Next: on a computer, import the XML in rekordbox (Preferences →
              Advanced → Database → rekordbox xml), then re-export the stick.
            </p>
          </>
        )}
      </Modal>
      )}
    </>
  );
}
