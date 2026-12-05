import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Check, Download, Eye, FileArchive, FileUp, HardDrive, LifeBuoy, Loader2, Usb } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { picksAreCopied } from '@/lib/device';
import { createVirtualRoot, isDirectoryInputSupported } from '@/lib/virtual-fs';
import {
  canWriteToDirectory,
  downloadBytes,
  ensureReadWritePermission,
  supportsWriteAccess,
} from '@/lib/usb/fs';
import { rootFromLibraryFiles } from '@/lib/recovery/from-files';
import {
  LIBRARY_WRITERS,
  RESCUE_STEP_LABEL,
  amountWords,
  rescueDrive,
  type LibraryWriter,
  type RescueProgress,
  type RescueResult,
  type RescueStepId,
  type RescueVerdict,
} from '@/lib/recovery/rescue';
import {
  DAMAGED_FILES_CAP,
  buildRescueZip,
  collectDamagedFiles,
  contentFromResult,
  readRescueZip,
  saveRescueToDrive,
  type RescueContent,
  type SavedRescue,
} from '@/lib/recovery/rescue-package';
import type { RekordboxDatabase } from '@/types/rekordbox';

/**
 * "Rescue this drive" — one window instead of four.
 *
 * It runs every recovery route itself (`rescueDrive`), shows the steps as they
 * run, then says in three lines what came back, where from, and what did not.
 * Then ONE primary action, chosen by the app:
 *
 *   - a drive this browser can write to: save the rescue on it, in the backup
 *     folder, after a verified backup of what is there now;
 *   - otherwise (a phone, Firefox, Safari, or the save failed): download it as
 *     one zip, with the damaged library files inside when they fit.
 *
 * The other one is offered second, when it is possible. Reading never writes;
 * only "Save the rescue to this drive" does, and only after the browser allows it.
 *
 * The same window opens a rescue zip again ("Recover from a rescue zip").
 */

const MB = (bytes: number) => `${Math.round(bytes / (1024 * 1024))} MB`;

type View =
  | { kind: 'start' }
  | { kind: 'running' }
  | { kind: 'stopped'; message: string }
  | { kind: 'done'; result: RescueResult; root: FileSystemDirectoryHandle }
  | { kind: 'zip-start' }
  | { kind: 'zip-done'; content: RescueContent };

type Waiting = null | 'files' | 'folder' | 'zip';

function VerdictView({ verdict }: { verdict: RescueVerdict }) {
  const rows: [string, string][] = [
    ['Tracks', amountWords(verdict.tracks)],
    ['Playlists', amountWords(verdict.playlists)],
    ['Cue points', amountWords(verdict.cues, 'tracks')],
  ];
  return (
    <div
      data-testid="rescue-verdict"
      className={`space-y-2 rounded-lg border p-3 ${
        verdict.recovered ? 'border-green-500/30 bg-green-500/10' : 'border-warning/30 bg-warning/10'
      }`}
    >
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">What came back</p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-muted-foreground">{k}</dt>
            <dd className="font-medium text-foreground">{v}</dd>
          </div>
        ))}
      </dl>
      <p className="text-sm text-foreground">{verdict.from}</p>
      <p className="text-sm text-foreground/80">{verdict.missing}</p>
      {verdict.tip && <p className="rounded border border-primary/30 bg-primary/10 p-2 text-xs text-foreground">{verdict.tip}</p>}
    </div>
  );
}

function Details({ lines }: { lines: string[] }) {
  if (lines.length === 0) return null;
  return (
    <details className="rounded border border-border p-2 text-xs text-muted-foreground">
      <summary className="cursor-pointer select-none font-medium text-foreground">Details (for the technically minded)</summary>
      <ul className="mt-2 space-y-1.5 break-words">
        {lines.map((d, i) => (
          <li key={i}>{d}</li>
        ))}
      </ul>
    </details>
  );
}

export function RescueDialog({
  root,
  trigger,
  start = 'drive',
  defaultOpen = false,
  onOpenLibrary,
  run = rescueDrive,
}: {
  /** The drive that is open, if any. Without one the window asks for it (or, on a phone, for the library files). */
  root: FileSystemDirectoryHandle | null;
  /** Replaces the built-in button: it is given the function that opens the window. */
  trigger?: (open: () => void) => ReactNode;
  /** 'zip' opens straight onto "Recover from a rescue zip". */
  start?: 'drive' | 'zip';
  defaultOpen?: boolean;
  /** Show a rescued library in the viewer. */
  onOpenLibrary?: (db: RekordboxDatabase, root: FileSystemDirectoryHandle | null) => void;
  /** Injectable for tests. */
  run?: typeof rescueDrive;
}) {
  const titleId = useId();
  const [open, setOpen] = useState(defaultOpen);
  const [view, setView] = useState<View>({ kind: start === 'zip' ? 'zip-start' : 'start' });
  const [progress, setProgress] = useState<RescueProgress | null>(null);
  const [seen, setSeen] = useState<RescueStepId[]>([]);
  const [waiting, setWaiting] = useState<Waiting>(null);
  const [busy, setBusy] = useState<null | 'save' | 'zip'>(null);
  const [saved, setSaved] = useState<SavedRescue | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [zipNote, setZipNote] = useState<string | null>(null);
  const [zipError, setZipError] = useState<string | null>(null);
  const [writers, setWriters] = useState<LibraryWriter[]>([]);
  const [writerNote, setWriterNote] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const lastPaint = useRef(0);
  const filesRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);
  const zipRef = useRef<HTMLInputElement>(null);

  const phone = picksAreCopied();
  const canPickDrive = typeof window !== 'undefined' && 'showDirectoryPicker' in window;

  // Closing the window or leaving the page must not leave a scan reading a stick.
  useEffect(() => () => abortRef.current?.abort(), []);

  const resetOutcome = () => {
    setSaved(null);
    setSaveError(null);
    setZipNote(null);
    setZipError(null);
    setWriters([]);
    setWriterNote(null);
  };

  const begin = useCallback(
    async (drive: FileSystemDirectoryHandle) => {
      abortRef.current?.abort();
      const ac = new AbortController();
      abortRef.current = ac;
      resetOutcome();
      setSeen([]);
      setProgress(null);
      setView({ kind: 'running' });
      try {
        const result = await run(drive, {
          signal: ac.signal,
          onProgress: (p) => {
            setSeen((s) => (s.includes(p.step) ? s : [...s, p.step]));
            const now = Date.now();
            // A change of step always shows; counts at most a dozen times a second.
            setProgress((prev) => {
              if (prev && prev.step === p.step && now - lastPaint.current < 80 && p.done < p.total) return prev;
              lastPaint.current = now;
              return p;
            });
          },
        });
        if (ac.signal.aborted) return;
        setView({ kind: 'done', result, root: drive });
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') {
          setView({ kind: 'stopped', message: 'Stopped. Nothing was written to the drive.' });
        } else {
          setView({
            kind: 'stopped',
            message: `The rescue could not finish (${error instanceof Error ? error.message : 'unknown error'}). Nothing was written to the drive. Check it is still plugged in and try again.`,
          });
        }
      } finally {
        if (abortRef.current === ac) abortRef.current = null;
        setProgress(null);
      }
    },
    [run]
  );

  // With a drive open there is nothing to ask: start reading at once. Reading
  // writes nothing, so there is nothing to confirm.
  useEffect(() => {
    if (open && view.kind === 'start' && root && start === 'drive') void begin(root);
  }, [open, view.kind, root, start, begin]);

  // Writers registered for later (see LibraryWriter in rescue.ts). None today.
  useEffect(() => {
    if (view.kind !== 'done' || LIBRARY_WRITERS.length === 0) return;
    let live = true;
    void (async () => {
      const ok: LibraryWriter[] = [];
      for (const w of LIBRARY_WRITERS) {
        try {
          if ((await w.canWrite(view.result, view.root)).ok) ok.push(w);
        } catch {
          // A writer that cannot answer is not offered.
        }
      }
      if (live) setWriters(ok);
    })();
    return () => {
      live = false;
    };
  }, [view]);

  // A picker that is dismissed sends `cancel` and nothing else.
  useEffect(() => {
    const inputs = [filesRef.current, folderRef.current, zipRef.current].filter((el): el is HTMLInputElement => !!el);
    const stop = () => setWaiting(null);
    inputs.forEach((el) => el.addEventListener('cancel', stop));
    return () => inputs.forEach((el) => el.removeEventListener('cancel', stop));
  });

  function close() {
    abortRef.current?.abort();
    setOpen(false);
    setWaiting(null);
    setView({ kind: start === 'zip' ? 'zip-start' : 'start' });
    resetOutcome();
  }

  async function pickDrive() {
    if (canPickDrive) {
      try {
        const handle = await window.showDirectoryPicker({ mode: 'read' });
        await begin(handle);
      } catch (error) {
        if (!(error instanceof Error && error.name === 'AbortError')) {
          setView({ kind: 'stopped', message: 'That folder could not be opened. Nothing in it was changed. Check the drive is connected, then try again.' });
        }
      }
      return;
    }
    setWaiting('folder');
    folderRef.current?.click();
  }

  async function onLibraryFiles(files: File[]) {
    setWaiting(null);
    if (files.length === 0) return;
    const picked = await rootFromLibraryFiles(files);
    if (picked.recognised.length === 0) {
      setView({
        kind: 'stopped',
        message:
          'None of those files is a library file, so nothing was read. Your drive was not touched. Pick the files in PIONEER/rekordbox on the USB (export.pdb, exportLibrary.db), or Engine Library/Database2/m.db.',
      });
      return;
    }
    await begin(picked.root);
  }

  // ---- actions on a result

  const result = view.kind === 'done' ? view.result : null;
  const resultRoot = view.kind === 'done' ? view.root : null;
  const writable = !!resultRoot && canWriteToDirectory(resultRoot) && !phone;

  async function saveToDrive(drive: FileSystemDirectoryHandle, content: RescueContent) {
    setBusy('save');
    setSaveError(null);
    try {
      // Asked on the click: the one prompt there will be.
      if (!(await ensureReadWritePermission(drive))) {
        setSaveError('The browser did not allow writing to this drive, so nothing was saved and nothing changed. Download the rescue as a zip instead.');
        return;
      }
      setSaved(await saveRescueToDrive(drive, content));
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(null);
    }
  }

  async function downloadZip(content: RescueContent, drive: FileSystemDirectoryHandle | null) {
    setBusy('zip');
    setZipError(null);
    try {
      const damaged = await collectDamagedFiles(drive);
      const zip = await buildRescueZip(content, damaged);
      downloadBytes(zip.bytes, zip.name, 'application/zip');
      let note = `Downloaded ${zip.name}. It holds the rescued library, WHAT-TO-DO.txt with the next steps, and report.txt.`;
      if (zip.damagedIncluded.length > 0) note += ' The library files from the drive are inside too, as they were.';
      if (zip.damagedLeftOut.length > 0) {
        note += ` The library files from the drive were left out: together they are over ${MB(DAMAGED_FILES_CAP)}. They are still on the drive.`;
      }
      setZipNote(note);
    } catch (error) {
      setZipError(`The zip could not be made (${error instanceof Error ? error.message : 'unknown error'}). Nothing was changed. Try again.`);
    } finally {
      setBusy(null);
    }
  }

  async function onZipFile(file: File | undefined) {
    setWaiting(null);
    if (!file) return;
    resetOutcome();
    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(await file.arrayBuffer());
    } catch {
      setZipError('That file could not be read. Nothing was changed. Pick it again.');
      setView({ kind: 'zip-start' });
      return;
    }
    const read = await readRescueZip(bytes);
    if (!read.ok || !read.content) {
      setZipError(read.reason);
      setView({ kind: 'zip-start' });
      return;
    }
    setZipError(null);
    setView({ kind: 'zip-done', content: read.content });
  }

  async function saveZipToDrive(content: RescueContent) {
    try {
      const drive = await window.showDirectoryPicker({ mode: 'readwrite' });
      await saveToDrive(drive, content);
    } catch (error) {
      if (!(error instanceof Error && error.name === 'AbortError')) {
        setSaveError('That drive could not be opened for writing. Nothing was changed.');
      }
    }
  }

  function downloadXml(content: RescueContent) {
    if (!content.xml) return;
    downloadBytes(new TextEncoder().encode(content.xml), 'library.xml', 'application/xml');
  }

  // ---- rendering

  const opener = trigger ? (
    trigger(() => setOpen(true))
  ) : (
    <Button variant="ghost" size="sm" className="h-8 gap-1.5 px-2 text-xs" onClick={() => setOpen(true)}>
      <LifeBuoy className="h-4 w-4" />
      <span>Rescue this drive</span>
    </Button>
  );

  const saveButton = (primary: boolean, content: RescueContent, drive: FileSystemDirectoryHandle) => (
    <Button
      key="save"
      variant={primary ? 'default' : 'outline'}
      className="h-auto min-h-10 w-full gap-2 whitespace-normal py-2"
      disabled={busy !== null}
      onClick={() => void saveToDrive(drive, content)}
    >
      {busy === 'save' ? <Loader2 className="h-4 w-4 animate-spin" /> : <HardDrive className="h-4 w-4" />}
      {busy === 'save' ? 'Saving and checking every file…' : 'Save the rescue to this drive'}
    </Button>
  );
  const zipButton = (primary: boolean, content: RescueContent, drive: FileSystemDirectoryHandle | null) => (
    <Button
      key="zip"
      variant={primary ? 'default' : 'outline'}
      className="h-auto min-h-10 w-full gap-2 whitespace-normal py-2"
      disabled={busy !== null}
      onClick={() => void downloadZip(content, drive)}
    >
      {busy === 'zip' ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileArchive className="h-4 w-4" />}
      Download the rescue (.zip)
    </Button>
  );

  const savedNote = saved && (
    <div role="status" className="space-y-1 rounded border border-green-500/30 bg-green-500/10 p-3 text-sm text-foreground">
      <p className="flex items-center gap-2 font-medium">
        <Check className="h-4 w-4 text-green-500" /> Saved on the drive and checked
      </p>
      <p className="break-words text-xs text-foreground/80">
        In <code className="rounded bg-muted px-1 font-mono">{saved.folder}</code>: {saved.files.filter((f) => f !== 'rescue.json').join(', ')}.{' '}
        {saved.backupNote} Open WHAT-TO-DO.txt there on a computer for the next steps. The library on the drive was not changed.
      </p>
    </div>
  );

  const zipLink = (
    <button
      type="button"
      className="w-full rounded text-center text-xs text-foreground/80 underline decoration-primary underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      onClick={() => {
        abortRef.current?.abort();
        resetOutcome();
        setView({ kind: 'zip-start' });
      }}
    >
      Have a rescue zip already? Recover from a rescue zip
    </button>
  );

  let body: ReactNode = null;
  if (view.kind === 'start') {
    body = (
      <div className="space-y-3">
        <p className="text-sm text-foreground/80">
          {phone
            ? 'For a drive that was unplugged too early, or a library that will not open. This reads the library files you pick and puts together the best it can. Reading changes nothing on the drive.'
            : 'For a drive that was unplugged too early, or a library that will not open. This looks at every copy of your library on the drive, the backups this app made, and your music files, and puts together the best it can. Reading changes nothing on the drive.'}
        </p>
        {phone ? (
          <>
            <p className="text-sm text-foreground/80">
              On a phone, pick the small library files from the USB rather than the whole drive. They are in{' '}
              <code className="rounded bg-muted px-1 font-mono text-xs">PIONEER/rekordbox</code>: export.pdb and
              exportLibrary.db (pick every one that is there).
            </p>
            <Button className="w-full gap-2" onClick={() => { setWaiting('files'); filesRef.current?.click(); }}>
              <FileUp className="h-4 w-4" /> Choose the library files
            </Button>
          </>
        ) : (
          <>
            <Button className="w-full gap-2" onClick={() => void pickDrive()} disabled={!canPickDrive && !isDirectoryInputSupported()}>
              <Usb className="h-4 w-4" /> Choose the USB drive
            </Button>
            <Button variant="outline" className="w-full gap-2" onClick={() => { setWaiting('files'); filesRef.current?.click(); }}>
              <FileUp className="h-4 w-4" /> Or pick just the library files
            </Button>
          </>
        )}
        {zipLink}
      </div>
    );
  } else if (view.kind === 'running') {
    const current = progress?.step;
    body = (
      <div className="space-y-3" role="status" aria-live="polite">
        <ol className="space-y-1.5 text-sm" data-testid="rescue-steps">
          {seen.map((step) => (
            <li key={step} className="flex items-start gap-2">
              {step === current ? (
                <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-primary motion-reduce:animate-none" />
              ) : (
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-green-500" />
              )}
              <span className={step === current ? 'text-foreground' : 'text-muted-foreground'}>
                {RESCUE_STEP_LABEL[step]}
                {step === current && progress && progress.total > 0 && (
                  <> — {Math.min(progress.done, progress.total).toLocaleString('en-US')} of {progress.total.toLocaleString('en-US')}</>
                )}
                {step === current && progress && progress.total === 0 && progress.done > 0 && (
                  <> — {progress.done.toLocaleString('en-US')} so far</>
                )}
              </span>
            </li>
          ))}
          {seen.length === 0 && (
            <li className="flex items-center gap-2 text-foreground">
              <Loader2 className="h-4 w-4 animate-spin text-primary motion-reduce:animate-none" /> Starting…
            </li>
          )}
        </ol>
        <p className="text-xs text-muted-foreground">Only reading. Nothing on the drive is being changed.</p>
        <Button variant="outline" className="w-full" onClick={() => abortRef.current?.abort()}>
          Stop
        </Button>
      </div>
    );
  } else if (view.kind === 'stopped') {
    body = (
      <div className="space-y-3">
        <p role="alert" className="rounded border border-warning/30 bg-warning/10 p-2 text-sm text-foreground">
          {view.message}
        </p>
        <Button className="w-full" onClick={() => (root && !phone ? void begin(root) : setView({ kind: 'start' }))}>
          Start again
        </Button>
        {zipLink}
      </div>
    );
  } else if (view.kind === 'done' && result && resultRoot) {
    const content = contentFromResult(result);
    // The app chooses: the drive when it can take it and has not just refused, else the zip.
    const driveFirst = writable && !saveError && !saved;
    const actions = result.library
      ? driveFirst
        ? [saveButton(true, content, resultRoot), zipButton(false, content, resultRoot)]
        : [zipButton(!saved, content, resultRoot), ...(writable && !saved ? [saveButton(false, content, resultRoot)] : [])]
      : [zipButton(false, content, resultRoot)];
    body = (
      <div className="space-y-3">
        <VerdictView verdict={result.verdict} />
        {savedNote}
        {saveError && (
          <p role="alert" className="rounded border border-destructive/30 bg-destructive/10 p-2 text-xs text-foreground">
            {saveError}
          </p>
        )}
        <div className="space-y-2" data-testid="rescue-actions">
          {actions}
          {writers.map((w) => (
            <Button
              key={w.id}
              variant="outline"
              className="h-auto min-h-10 w-full whitespace-normal py-2"
              disabled={busy !== null}
              onClick={async () => {
                try {
                  setWriterNote((await w.write(result, resultRoot, {})).message);
                } catch (error) {
                  setWriterNote(error instanceof Error ? error.message : String(error));
                }
              }}
            >
              {w.label}
            </Button>
          ))}
          {result.library && onOpenLibrary && (
            <Button
              variant="ghost"
              className="w-full gap-2"
              onClick={() => {
                const db = result.library!;
                close();
                onOpenLibrary(db, phone ? null : resultRoot);
              }}
            >
              <Eye className="h-4 w-4" /> Look through what came back
            </Button>
          )}
        </div>
        {writerNote && <p className="text-xs text-foreground/80">{writerNote}</p>}
        {zipNote && <p role="status" className="text-xs text-foreground/80">{zipNote}</p>}
        {zipError && <p role="alert" className="text-xs text-destructive">{zipError}</p>}
        {result.library && !saved && !zipNote && (
          <p className="text-xs text-muted-foreground">
            {writable
              ? 'Either way you get the rescued library for rekordbox on a computer and a WHAT-TO-DO.txt that walks through putting it back on a stick.'
              : 'The zip holds the rescued library for rekordbox on a computer and a WHAT-TO-DO.txt that walks through putting it back on a stick.'}
          </p>
        )}
        <Details lines={result.details} />
        {zipLink}
      </div>
    );
  } else if (view.kind === 'zip-start') {
    body = (
      <div className="space-y-3">
        <p className="text-sm text-foreground/80">
          Pick the <code className="rounded bg-muted px-1 font-mono text-xs">rekordbox-rescue-….zip</code> this app saved.
          It is checked before anything is shown, and nothing is written anywhere until you choose to.
        </p>
        <Button className="w-full gap-2" onClick={() => { setWaiting('zip'); zipRef.current?.click(); }}>
          <FileArchive className="h-4 w-4" /> Choose the rescue zip
        </Button>
        {zipError && (
          <p role="alert" className="rounded border border-warning/30 bg-warning/10 p-2 text-sm text-foreground">
            {zipError}
          </p>
        )}
      </div>
    );
  } else if (view.kind === 'zip-done') {
    const content = view.content;
    body = (
      <div className="space-y-3">
        <p className="text-xs text-muted-foreground">Rescue made {new Date(content.createdAt).toLocaleString()}. Every file in it matched its checksum.</p>
        <VerdictView verdict={content.verdict} />
        {savedNote}
        {saveError && (
          <p role="alert" className="rounded border border-destructive/30 bg-destructive/10 p-2 text-xs text-foreground">
            {saveError}
          </p>
        )}
        <div className="space-y-2" data-testid="rescue-actions">
          {content.library && onOpenLibrary && (
            <Button
              className="w-full gap-2"
              onClick={() => {
                const db = content.library!;
                close();
                onOpenLibrary(db, null);
              }}
            >
              <Eye className="h-4 w-4" /> Look through your playlists
            </Button>
          )}
          {supportsWriteAccess() && !phone && !saved && (
            <Button variant="outline" className="w-full gap-2" disabled={busy !== null} onClick={() => void saveZipToDrive(content)}>
              {busy === 'save' ? <Loader2 className="h-4 w-4 animate-spin" /> : <HardDrive className="h-4 w-4" />} Save to a drive
            </Button>
          )}
          {content.xml && (
            <Button variant="outline" className="w-full gap-2" onClick={() => downloadXml(content)}>
              <Download className="h-4 w-4" /> Download library.xml
            </Button>
          )}
        </div>
        <Details lines={content.details} />
      </div>
    );
  }

  const title = view.kind === 'zip-start' || view.kind === 'zip-done' ? 'Recover from a rescue zip' : 'Rescue this drive';

  return (
    <>
      {opener}
      {open && (
        <Modal labelledBy={titleId} onClose={close} className="my-8 w-full max-w-lg space-y-4 rounded-lg border border-border bg-card p-4 text-left shadow-xl">
          <div className="flex items-center justify-between gap-2">
            <h2 id={titleId} className="flex items-center gap-2 text-base font-semibold text-foreground">
              <LifeBuoy className="h-4 w-4" />
              {title}
            </h2>
            <Button variant="ghost" size="sm" onClick={close}>
              Close
            </Button>
          </div>

          {/* No accept filter on the library files: iOS greys out .db and .pdb under most of them. */}
          <input
            ref={filesRef}
            type="file"
            multiple
            aria-label="Library files"
            className="hidden"
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              e.target.value = '';
              void onLibraryFiles(files);
            }}
          />
          <input
            ref={folderRef}
            type="file"
            multiple
            aria-label="USB drive"
            className="hidden"
            {...({ webkitdirectory: '' } as Record<string, string>)}
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              e.target.value = '';
              setWaiting(null);
              if (files.length) void begin(createVirtualRoot(files));
            }}
          />
          <input
            ref={zipRef}
            type="file"
            accept=".zip,application/zip"
            aria-label="Rescue zip"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              void onZipFile(file);
            }}
          />

          {waiting ? (
            <div role="status" className="space-y-3 rounded-lg border border-primary/40 bg-primary/10 p-3">
              <p className="flex items-center gap-2 font-medium text-foreground">
                <Loader2 className="h-4 w-4 animate-spin text-primary motion-reduce:animate-none" />
                {waiting === 'files' && 'Waiting for the library files'}
                {waiting === 'folder' && 'Waiting for the drive'}
                {waiting === 'zip' && 'Waiting for the rescue zip'}
              </p>
              <p className="text-sm text-foreground/80">
                Choose {waiting === 'zip' ? 'it' : 'them'} in the window your browser opened.
                {phone && ' Your phone copies each file before this page may read it; these are small, so it should take a moment.'}
                {waiting === 'folder' && ' A large drive can take a little while to list.'} Nothing on your drive is being changed.
              </p>
              <Button variant="outline" className="w-full" onClick={() => setWaiting(null)}>
                Stop waiting
              </Button>
            </div>
          ) : (
            body
          )}
        </Modal>
      )}
    </>
  );
}
