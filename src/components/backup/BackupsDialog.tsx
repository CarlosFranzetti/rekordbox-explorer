import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  HardDriveDownload,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { useToast } from '@/hooks/use-toast';
import { useSettings } from '@/hooks/useSettings';
import { cn } from '@/lib/utils';
import { createZip } from '@/lib/zip';
import { formatFileSize } from '@/lib/rekordbox-parser';
import {
  canWriteToDirectory,
  describeDriveError,
  downloadBytes,
  ensureReadWritePermission,
  explainCannotWrite,
  safeFileName,
} from '@/lib/usb/fs';
import {
  BACKUP_REASON_LABEL,
  MAX_BACKUP_LIMIT,
  MIN_BACKUP_LIMIT,
  MIRROR_VAULT_PATH,
  NEWER_PLAYERS_LABEL,
  OLDER_PLAYERS_LABEL,
  ONELIBRARY_DB,
  ONELIBRARY_SHM,
  ONELIBRARY_WAL,
  PRIMARY_VAULT_PATH,
  RestoreRefusedError,
  createBackup,
  deleteBackup,
  listBackups,
  previewRestore,
  readBackupFile,
  restoreBackup,
  snapshotContents,
  snapshotVerdict,
  verifyBackup,
  type BackupHealth,
  type CreateBackupResult,
  type AnalysisRecord,
  type StoredBackup,
} from '@/lib/usb/backup';
import {
  describeLibrary,
  type LibraryVerdict,
  type LibraryWords,
  type RestoreComparison,
} from '@/lib/usb/library-health';
import { RECOVERY_NOTE_FILENAME } from '@/lib/usb/recovery-note';

const PRIMARY = PRIMARY_VAULT_PATH.join('/');
const MIRROR = MIRROR_VAULT_PATH.join('/');

type Check = { state: 'ok' | 'degraded' | 'bad'; detail?: string };
type Notice = { tone: 'ok' | 'error'; text: string };

/**
 * Where a restore has got to. `confirm` is the ordinary one-step confirmation.
 * `refused` and `anyway` exist only when the backup's library is worse than the
 * one on the drive: first the refusal, then - only if the person insists - a
 * second step that says the consequence again.
 */
type RestorePlan = {
  set: StoredBackup;
  stage: 'confirm' | 'refused' | 'anyway';
  comparison: RestoreComparison | null;
};

const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** What looks wrong with the library a backup was just made from, in words. */
function whatLooksWrong(result: CreateBackupResult): string {
  const words = describeLibrary(result.verdict, 'drive');
  if (words.problems.length > 0) return words.headline;
  return sentence(result.doubt ?? 'Something about it looks wrong');
}

/** A backup's library, in words, and whether to mark the row. */
function RowHealth({ verdict }: { verdict: LibraryVerdict | null | undefined }) {
  if (verdict === undefined) {
    return (
      <p className="mt-1 text-xs text-muted-foreground" data-testid="row-library">
        Checking what is inside…
      </p>
    );
  }
  if (verdict === null) {
    return (
      <p className="mt-1 text-xs text-muted-foreground" data-testid="row-library">
        What is inside this backup could not be read.
      </p>
    );
  }
  const words: LibraryWords = describeLibrary(verdict, 'backup');
  const bad = verdict.level < 2;
  return (
    <div data-testid="row-library" data-level={verdict.level}>
      <p
        className={cn(
          'mt-1 flex items-start gap-1.5 text-sm',
          bad ? 'font-medium text-destructive' : 'text-foreground'
        )}
      >
        {bad ? (
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
        ) : (
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-green-500" />
        )}
        <span>{words.headline}</span>
      </p>
      {words.caveat && <p className="pl-5 text-xs text-muted-foreground">{words.caveat}</p>}
    </div>
  );
}

interface BackupsDialogProps {
  root: FileSystemDirectoryHandle | null;
  /** Counts for the library currently on screen; absent when it would not load. */
  trackCount?: number;
  playlistCount?: number;
  /** Called after a restore so the caller can read the drive again. */
  onRestored?: () => void;
  /** Open straight away (tests, and the error screen). */
  defaultOpen?: boolean;
  triggerClassName?: string;
  /** Replaces the built-in button: it is given the function that opens the dialog. */
  trigger?: (open: () => void) => ReactNode;
}

const when = (iso: string) => new Date(iso).toLocaleString();
const totalSize = (set: StoredBackup) =>
  set.files.reduce((sum, f) => sum + f.size, 0) + (set.analysis?.captured ? (set.analysis.size ?? 0) : 0);

/** What happened to the cue points, said after a backup. Silence would read as "kept". */
function cueSentence(analysis: AnalysisRecord | undefined): string {
  if (!analysis) return '';
  if (!analysis.captured) return ` Cue points and beat grids were NOT kept: ${analysis.reason ?? 'no reason was recorded.'}`;
  return ` Cue points and beat grids for ${analysis.tracks ?? 0} analysed ${analysis.tracks === 1 ? 'track' : 'tracks'} were kept with it.`;
}

/** What a restore will and will not do to the two libraries, said before the button. */
function RestoreScope({ set }: { set: StoredBackup }) {
  const { older, newer } = snapshotContents(set);
  const names = set.files.map((f) => f.name);
  return (
    <div className="mt-1 space-y-1 text-muted-foreground" data-testid="restore-scope">
      {!newer && (
        <p>
          The library for newer players (OneLibrary, <code>{ONELIBRARY_DB}</code>) is{' '}
          <strong className="text-foreground">not in this backup</strong>, so the one on the drive,
          if any, will be left exactly as it is. It may no longer match the restored library.
        </p>
      )}
      {!older && (
        <p>
          The library for older players (<code>export.pdb</code>) is{' '}
          <strong className="text-foreground">not in this backup</strong>, so the one on the drive,
          if any, will be left exactly as it is.
        </p>
      )}
      {newer && (
        <p>
          The OneLibrary files are restored together as one set.
          {!names.includes(ONELIBRARY_WAL) || !names.includes(ONELIBRARY_SHM)
            ? ` This backup has no ${[ONELIBRARY_WAL, ONELIBRARY_SHM].filter((n) => !names.includes(n)).join(' or ')}, so any on the drive is removed (after being saved), or the old one would be applied on top of the restored library.`
            : ''}
        </p>
      )}
    </div>
  );
}

/**
 * Backups of the rekordbox library, kept on the drive itself.
 *
 * This is the only window in the app that writes to a drive (apart from the
 * automatic backup it switches on), and what it writes is spelled out on screen:
 * two backup folders, the note at the drive root, and - on a confirmed Restore -
 * the library files the chosen backup holds (and the removal of a leftover
 * OneLibrary -wal / -shm).
 */
export function BackupsDialog({
  root,
  trackCount,
  playlistCount,
  onRestored,
  defaultOpen = false,
  triggerClassName,
  trigger,
}: BackupsDialogProps) {
  const [open, setOpen] = useState(defaultOpen);
  const [health, setHealth] = useState<BackupHealth | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [checks, setChecks] = useState<Record<string, Check>>({});
  const [plan, setPlan] = useState<RestorePlan | null>(null);
  const [verdicts, setVerdicts] = useState<Record<string, LibraryVerdict | null>>({});
  const [confirmDelete, setConfirmDelete] = useState<StoredBackup | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [cueProgress, setCueProgress] = useState<string | null>(null);
  const { toast } = useToast();
  const { autoBackup, setAutoBackup, backupLimit, setBackupLimit, backupOfferDismissed, dismissBackupOffer, backupCues, setBackupCues } =
    useSettings();

  const canWrite = useMemo(() => canWriteToDirectory(root), [root]);
  const cannotWriteWhy = useMemo(() => explainCannotWrite(root), [root]);
  const closeRef = useRef<HTMLButtonElement>(null);

  const refresh = useCallback(async () => {
    if (!root) return;
    setLoading(true);
    setListError(null);
    try {
      setHealth(await listBackups(root));
    } catch (error) {
      setHealth(null);
      setListError(
        `Could not read the backups on the drive. ${describeDriveError(error)} Nothing was changed.`
      );
    } finally {
      setLoading(false);
    }
  }, [root]);

  useEffect(() => {
    if (open) void refresh();
  }, [open, refresh]);

  // What each backup holds. Recorded ones are instant; older ones are read from
  // their own files, one at a time, and shown as they arrive.
  useEffect(() => {
    if (!root || !health) return;
    let cancelled = false;
    void (async () => {
      for (const set of health.sets) {
        if (cancelled) return;
        let verdict: LibraryVerdict | null;
        try {
          verdict = await snapshotVerdict(root, set);
        } catch {
          verdict = null;
        }
        if (cancelled) return;
        setVerdicts((prev) => ({ ...prev, [set.id]: verdict }));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [root, health]);

  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  /** Every drive-changing action runs through this, so none can leave the UI stuck. */
  const run = async (key: string, action: () => Promise<void>) => {
    setBusy(key);
    setNotice(null);
    try {
      await action();
    } catch (error) {
      const text = error instanceof Error ? error.message : describeDriveError(error);
      // Shown in the window itself, where the person is looking; a toast on top
      // of the same words would only cover the buttons.
      setNotice({ tone: 'error', text });
    } finally {
      setBusy(null);
    }
  };

  /** Writing needs permission; ask now, while the click that got us here counts. */
  const allowedToWrite = async (): Promise<boolean> => {
    if (!root) return false;
    if (await ensureReadWritePermission(root)) return true;
    const text =
      'The browser did not give permission to write to this drive, so nothing was changed. Press the button again and choose "Edit files" when asked.';
    setNotice({ tone: 'error', text });
    return false;
  };

  const backUpNow = () =>
    run('new', async () => {
      if (!root || !(await allowedToWrite())) return;
      const result = await createBackup(root, {
        reason: 'manual',
        limit: backupLimit,
        stats: { tracks: trackCount, playlists: playlistCount },
        analysis: backupCues,
        onAnalysisProgress: (p) =>
          setCueProgress(
            p.phase === 'reading'
              ? `Reading cue points and beat grids: ${p.done} of ${p.total} files`
              : `Looking for analysis files: ${p.done} found`
          ),
      }).finally(() => setCueProgress(null));
      const copies =
        (result.verifiedVaults.length === 2
          ? 'Two copies were written to the drive and read back to prove they match.'
          : `Only one copy could be verified. ${result.warnings.join(' ')}`) + cueSentence(result.analysis);
      if (result.doubt) {
        // Saved, because a copy of a damaged file can still be evidence and
        // it was asked for - but never at the cost of a good one.
        const kept =
          result.keptOlder === 0
            ? 'There were no older backups.'
            : `All ${result.keptOlder} older ${result.keptOlder === 1 ? 'backup was' : 'backups were'} kept, and nothing was deleted.`;
        setNotice({
          tone: 'error',
          text: `Backup saved, but it may not be usable. The library on the drive looks wrong: ${whatLooksWrong(result)}. ${kept} Before you rely on this drive, look through the backups below for one that says "Library looks complete". ${copies}`,
        });
      } else {
        setNotice({
          tone: result.verifiedVaults.length === 2 ? 'ok' : 'error',
          text: `Backup saved. ${copies}`,
        });
      }
      await refresh();
    });

  const acceptOffer = async () => {
    setAutoBackup(true);
    dismissBackupOffer();
    await backUpNow();
  };

  const verifyOne = async (set: StoredBackup) => {
    if (!root) return;
    const report = await verifyBackup(root, set);
    const bad = report.checked.filter((c) => !c.ok);
    const check: Check = report.ok
      ? bad.length === 0
        ? { state: 'ok' }
        : { state: 'degraded', detail: bad.map((c) => `${c.vault}: ${c.file} ${c.detail}`).join('; ') }
      : { state: 'bad', detail: bad.map((c) => `${c.vault}: ${c.file} ${c.detail}`).join('; ') };
    setChecks((prev) => ({ ...prev, [set.id]: check }));
  };

  const verify = (sets: StoredBackup[]) =>
    run(sets.length === 1 ? `verify:${sets[0].id}` : 'verify-all', async () => {
      for (const set of sets) await verifyOne(set);
    });

  /** The Restore button: look before asking. A worse library gets a refusal, not a confirm. */
  const startRestore = (set: StoredBackup) =>
    run(`preview:${set.id}`, async () => {
      setNotice(null);
      setConfirmDelete(null);
      let comparison: RestoreComparison | null = null;
      try {
        comparison = root ? await previewRestore(root, set) : null;
      } catch {
        // Could not look. The restore itself checks again and will refuse if it must.
      }
      setPlan({ set, comparison, stage: comparison?.worse ? 'refused' : 'confirm' });
    });

  const restore = (set: StoredBackup, allowWorse = false) =>
    run(`restore:${set.id}`, async () => {
      setPlan(null);
      if (!root || !(await allowedToWrite())) return;
      let result;
      try {
        result = await restoreBackup(root, set, { limit: backupLimit, allowWorse });
      } catch (error) {
        if (error instanceof RestoreRefusedError) {
          // The library changed between the look and the click, or no look was possible.
          setPlan({ set, comparison: error.comparison, stage: 'refused' });
          return;
        }
        throw error;
      }
      const text = `Restored ${result.restored.join(', ')} from the backup of ${when(set.createdAt)}. ${
        result.removed.length
          ? `Removed ${result.removed.join(' and ')} from the drive, because that backup has none and an old one would be applied over the restored library. `
          : ''
      }${
        result.safetySnapshotId
          ? `What was on the drive before is saved as backup ${result.safetySnapshotId}. `
          : ''
      }Eject the drive properly before using it in a player.`;
      setNotice({ tone: 'ok', text });
      toast({ title: 'Library restored', description: text });
      await refresh();
      onRestored?.();
    });

  const remove = (set: StoredBackup) =>
    run(`delete:${set.id}`, async () => {
      setConfirmDelete(null);
      if (!root || !(await allowedToWrite())) return;
      await deleteBackup(root, set.id);
      setNotice({ tone: 'ok', text: 'Backup deleted from both locations.' });
      await refresh();
    });

  const download = (sets: StoredBackup[], label: string) =>
    run(sets.length === 1 ? `zip:${sets[0].id}` : 'zip-all', async () => {
      if (!root) return;
      const entries: { path: string; data: Uint8Array }[] = [];
      const skipped: string[] = [];
      for (const set of sets) {
        let got = 0;
        for (const file of set.files) {
          // Verified read: a damaged copy must not be zipped up as if it were good.
          const bytes = await readBackupFile(root, set.id, file.name, file);
          if (bytes) {
            entries.push({ path: `${set.id}/${file.name}`, data: new Uint8Array(bytes) });
            got++;
          }
        }
        if (got === 0) skipped.push(set.id);
        else {
          entries.push({
            path: `${set.id}/backup.json`,
            data: new TextEncoder().encode(JSON.stringify(set, null, 2)),
          });
        }
      }
      if (entries.length === 0) {
        setNotice({
          tone: 'error',
          text: 'Nothing was downloaded: no copy of this backup passes its checksum. Nothing on the drive was changed.',
        });
        return;
      }
      entries.push({
        path: 'READ-ME-FIRST.txt',
        data: new TextEncoder().encode(
          `Rekordbox Explorer backup archive\nExported ${new Date().toISOString()}\n\n` +
            `Each folder is one snapshot of a rekordbox device library.\n` +
            `To restore by hand: copy EVERY library file in a snapshot folder\n` +
            `(export.pdb, exportExt.pdb, exportLibrary.db, exportLibrary.db-wal,\n` +
            `exportLibrary.db-shm - whichever are there; not backup.json) into\n` +
            `PIONEER/rekordbox/ on the drive, then eject the drive properly.\n` +
            `The three exportLibrary.db files belong together. If the snapshot has\n` +
            `no exportLibrary.db-wal or -shm, delete any on the drive, or an old\n` +
            `journal is applied over the library you put back. If the snapshot has\n` +
            `no exportLibrary.db at all, leave the OneLibrary files on the drive alone.\n\n` +
            `See ${RECOVERY_NOTE_FILENAME} at the root of the drive for the full guide.\n`
        ),
      });
      downloadBytes(createZip(entries), `${safeFileName(label, 'backups')}.zip`, 'application/zip');
      setNotice({
        tone: skipped.length ? 'error' : 'ok',
        text: skipped.length
          ? `Downloaded, but ${skipped.join(', ')} was left out because no copy of it passes its checksum.`
          : 'Downloaded. Keep the .zip somewhere that is not this drive.',
      });
    });

  const sets = health?.sets ?? [];
  const inPrimary = sets.filter((s) => s.vaults.includes('primary')).length;
  const inMirror = sets.filter((s) => s.vaults.includes('mirror')).length;
  const single = health?.singleCopyIds.length ?? 0;
  const anyBusy = busy !== null;
  const showOffer = canWrite && !autoBackup && !backupOfferDismissed && !plan && !confirmDelete;

  if (!open) {
    if (trigger) return <>{trigger(() => setOpen(true))}</>;
    return (
      <Button
        variant="ghost"
        size="sm"
        className={cn('h-8 gap-1.5 px-2 text-xs', triggerClassName)}
        onClick={() => setOpen(true)}
        title="Back up this drive's library, or restore one"
      >
        <ShieldCheck className="h-4 w-4" />
        <span className="hidden sm:inline">Backups</span>
        <span className="sr-only sm:hidden">Backups</span>
      </Button>
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/60 p-3 sm:p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="backups-title"
        className="my-4 w-full max-w-2xl rounded-lg border border-border bg-card p-4 text-card-foreground shadow-xl sm:my-8"
      >
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 id="backups-title" className="flex items-center gap-2 text-base font-semibold">
            <ShieldCheck className="h-4 w-4" />
            Backups on this drive
          </h2>
          <Button ref={closeRef} variant="ghost" size="sm" onClick={() => setOpen(false)}>
            Close
          </Button>
        </div>

        <p className="text-sm text-muted-foreground">
          A backup is a copy of your library, saved twice on the drive itself: in{' '}
          <code>{PRIMARY}</code> and in <code>{MIRROR}</code>. It holds the library for older players
          (<code>export.pdb</code>, <code>exportExt.pdb</code>) and, if the drive has one, the library
          for newer players, OneLibrary (<code>{ONELIBRARY_DB}</code> with its{' '}
          <code>-wal</code> and <code>-shm</code> files, kept together as one set). Every copy is read
          back and checked before it counts.{' '}
          <strong className="text-foreground">
            This is the only place this app writes to your drive:
          </strong>{' '}
          those two folders, a note called <code>{RECOVERY_NOTE_FILENAME}</code> at the drive root,
          and, only when you confirm a restore, the library files in that backup. A restore also
          removes a leftover <code>{ONELIBRARY_WAL}</code> or <code>{ONELIBRARY_SHM}</code> when the
          backup has none, after saving it.
        </p>
        <p
          className="mt-2 flex items-start gap-2 text-sm text-muted-foreground"
          data-testid="offsite-hint"
        >
          <Download className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            Both copies are on this drive, so if the drive fails they go with it. Use{' '}
            <strong className="text-foreground">Download all as .zip</strong> (or Download .zip on one backup) to keep a copy somewhere
            else, such as your computer.
          </span>
        </p>

        {cannotWriteWhy && (
          <p
            role="note"
            className="mt-3 rounded border border-warning/30 bg-warning/10 p-2 text-sm text-muted-foreground"
          >
            {cannotWriteWhy}
          </p>
        )}

        {notice && (
          <p
            role={notice.tone === 'error' ? 'alert' : 'status'}
            className={cn(
              'mt-3 rounded border p-2 text-sm',
              notice.tone === 'error'
                ? 'border-destructive/30 bg-destructive/10 text-foreground'
                : 'border-green-500/30 bg-green-500/10 text-foreground'
            )}
          >
            {notice.text}
          </p>
        )}

        {/* Health */}
        <div className="mt-3 rounded border border-border p-3 text-sm" data-testid="backup-health">
          {listError ? (
            <div role="alert" className="space-y-2">
              <p className="text-foreground">{listError}</p>
              <Button size="sm" variant="outline" onClick={refresh} disabled={loading}>
                Try again
              </Button>
            </div>
          ) : health === null ? (
            <p className="flex items-center gap-2 text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              {root ? 'Reading the backups on the drive…' : 'No drive is open.'}
            </p>
          ) : sets.length === 0 ? (
            <p className="flex items-start gap-2 text-foreground">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
              This drive has no backups yet, so there is no safety net if its library breaks.
            </p>
          ) : (
            <div className="space-y-1">
              <p className="flex items-start gap-2 text-foreground">
                {single === 0 ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-green-500" />
                ) : (
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
                )}
                <span>
                  {sets.length} {sets.length === 1 ? 'backup' : 'backups'}
                  {single === 0
                    ? ', each saved in both locations.'
                    : `; ${single} ${single === 1 ? 'exists' : 'exist'} in only one location. Still usable, but with no second copy.`}{' '}
                  Newest: {when(sets[0].createdAt)}.
                </span>
              </p>
              <p className="pl-6 text-xs text-muted-foreground">
                <code>{PRIMARY}</code>: {inPrimary} · <code>{MIRROR}</code>: {inMirror}
              </p>
            </div>
          )}
        </div>

        {/* First-run offer */}
        {showOffer && (
          <div className="mt-3 rounded border border-primary/40 bg-primary/10 p-3 text-sm">
            <p className="font-medium text-foreground">Back up automatically?</p>
            <p className="mt-1 text-muted-foreground">
              Each time you open this drive here and its library has changed since the last backup,
              a checked copy is saved on the drive. It is off until you switch it on. It writes only
              into the two backup folders, and your browser will ask once to allow editing files when
              you pick the drive.
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <Button size="sm" onClick={acceptOffer} disabled={anyBusy}>
                Turn on and back up now
              </Button>
              <Button size="sm" variant="ghost" onClick={dismissBackupOffer} disabled={anyBusy}>
                Not now
              </Button>
            </div>
          </div>
        )}

        {cueProgress && (
          <p className="mt-3 text-xs text-muted-foreground" role="status" aria-live="polite">
            {cueProgress}
          </p>
        )}

        {/* Actions */}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            className="h-9 gap-1.5"
            onClick={backUpNow}
            disabled={!canWrite || anyBusy}
          >
            {busy === 'new' ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <HardDriveDownload className="h-4 w-4" />
            )}
            Back up now
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="h-9"
            onClick={() => verify(sets)}
            disabled={sets.length === 0 || anyBusy}
          >
            {busy === 'verify-all' ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Verify all'}
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="h-9 gap-1.5"
            onClick={() => download(sets, 'rekordbox-backups')}
            disabled={sets.length === 0 || anyBusy}
          >
            <Download className="h-4 w-4" />
            Download all as .zip
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="ml-auto h-9 w-9 p-0"
            onClick={refresh}
            disabled={loading || !root}
            aria-label="Refresh the backup list"
          >
            <RefreshCw className={cn('h-4 w-4', loading && 'animate-spin')} />
          </Button>
        </div>

        {/* Settings for backups */}
        <div className="mt-3 space-y-2 rounded border border-border p-3 text-sm">
          <div className="flex items-start gap-2">
            <Checkbox
              id="auto-backup"
              checked={autoBackup}
              disabled={!canWrite}
              onCheckedChange={(next) => setAutoBackup(next === true)}
              className="mt-0.5"
            />
            <label htmlFor="auto-backup" className="leading-snug">
              Back up automatically when I open this drive
              <span className="block text-xs text-muted-foreground">
                Only if the library changed since the last backup. Works in Chrome and Edge on a
                computer.
              </span>
            </label>
          </div>
          <div className="flex items-start gap-2">
            <Checkbox
              id="backup-cues"
              checked={backupCues}
              disabled={!canWrite}
              onCheckedChange={(next) => setBackupCues(next === true)}
              className="mt-0.5"
            />
            <label htmlFor="backup-cues" className="leading-snug">
              Keep cue points and beat grids with each backup
              <span className="block text-xs text-muted-foreground">
                Reads every analysis file on the drive, so a backup takes longer on a big stick.
                Waveforms are not kept. Restore does not put these back on the drive; recovery reads
                them when the drive's own analysis files are gone.
              </span>
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="backup-limit" className="text-sm">
              Keep the newest
            </label>
            <Input
              id="backup-limit"
              type="number"
              inputMode="numeric"
              min={MIN_BACKUP_LIMIT}
              max={MAX_BACKUP_LIMIT}
              value={backupLimit}
              onChange={(event) => setBackupLimit(Number(event.target.value))}
              className="h-9 w-20"
            />
            <span className="text-sm">backups</span>
          </div>
          <p className="text-xs text-muted-foreground">
            Between {MIN_BACKUP_LIMIT} and {MAX_BACKUP_LIMIT}. Older ones are deleted only after a
            new backup has been checked, and never the one just made. If the library on the drive
            looks empty or damaged, nothing is deleted at all. Each backup is stored twice, so
            it takes twice its size.
          </p>
        </div>

        {/* Restore: refused first when the backup's library is worse than the drive's */}
        {plan && plan.stage === 'refused' && plan.comparison && (
          <div
            role="alertdialog"
            aria-labelledby="restore-refused-title"
            className="mt-3 rounded border border-destructive/60 bg-destructive/10 p-3 text-sm"
            data-testid="restore-refused"
          >
            <p id="restore-refused-title" className="flex items-start gap-2 font-medium text-foreground">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
              Not restored: the library in the backup from {when(plan.set.createdAt)} is worse than the
              one on the drive
            </p>
            <p className="mt-1 text-foreground">
              <strong>In the backup:</strong> {plan.comparison.backupWords.headline}.
            </p>
            <p className="mt-1 text-foreground">
              <strong>On the drive now:</strong> {plan.comparison.liveWords.headline}.
            </p>
            <p className="mt-1 text-muted-foreground">
              Restoring this backup would make things worse. Nothing on the drive was changed.
              {plan.comparison.worseFiles.length > 0 && (
                <>
                  {' '}
                  It would replace{' '}
                  {plan.comparison.worseFiles.map((name, i) => (
                    <span key={name}>
                      {i > 0 && ' and '}
                      <code>{name}</code>
                    </span>
                  ))}{' '}
                  with something that looks worse.
                </>
              )}
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <Button size="sm" onClick={() => setPlan(null)}>
                Keep the library on the drive
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setPlan({ ...plan, stage: 'anyway' })}
                disabled={anyBusy}
              >
                Restore it anyway
              </Button>
            </div>
          </div>
        )}

        {/* Restore it anyway: the consequence, said again */}
        {plan && plan.stage === 'anyway' && plan.comparison && (
          <div
            role="alertdialog"
            aria-labelledby="restore-anyway-title"
            className="mt-3 rounded border border-destructive/60 bg-destructive/10 p-3 text-sm"
            data-testid="restore-anyway"
          >
            <p id="restore-anyway-title" className="font-medium text-foreground">
              Replace the library on the drive with one that looks worse?
            </p>
            <p className="mt-1 text-foreground">
              The drive now has: {plan.comparison.liveWords.headline}. After this it will have:{' '}
              {plan.comparison.backupWords.headline}.
            </p>
            <p className="mt-1 text-muted-foreground">
              What is on the drive now is saved first as a new backup ("Saved before a restore"), so
              this can be undone. Players may not be able to read the library you end up with.
            </p>
            <RestoreScope set={plan.set} />
            <div className="mt-2 flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="destructive"
                onClick={() => restore(plan.set, true)}
                disabled={anyBusy}
              >
                Yes, replace it with the worse library
              </Button>
              <Button size="sm" onClick={() => setPlan(null)}>
                Cancel
              </Button>
            </div>
          </div>
        )}

        {/* Confirm: restore */}
        {plan && plan.stage === 'confirm' && (
          <div
            role="alertdialog"
            aria-labelledby="restore-title"
            className="mt-3 rounded border border-destructive/40 bg-destructive/10 p-3 text-sm"
          >
            <p id="restore-title" className="font-medium text-foreground">
              Restore the backup from {when(plan.set.createdAt)}?
            </p>
            {plan.comparison?.backupDoubtful && (
              <p className="mt-1 text-foreground" data-testid="restore-doubtful">
                <strong>Be careful:</strong> {plan.comparison.backupWords.headline}. The library on the
                drive now is not any better ({plan.comparison.liveWords.headline}), so this is
                allowed, but it may not give you a library that works.
              </p>
            )}
            <p className="mt-1 text-muted-foreground">
              This <strong className="text-foreground">replaces</strong>{' '}
              {plan.set.files.map((f, i) => (
                <span key={f.name}>
                  {i > 0 && ' and '}
                  <code>PIONEER/rekordbox/{f.name}</code>
                </span>
              ))}{' '}
              on the drive with the copies in that backup. Any playlist or library change made since
              then goes away from the drive. Your music files are not touched.
            </p>
            <RestoreScope set={plan.set} />
            <p className="mt-1 text-muted-foreground">
              Before anything is replaced, the backup is checked against its checksums and what is on
              the drive now is saved as a new backup ("Saved before a restore"), so you can undo
              this. If the restored files do not read back correctly, the previous ones are put back
              automatically.
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="destructive"
                onClick={() => restore(plan.set)}
                disabled={anyBusy}
              >
                Yes, replace the library on the drive
              </Button>
              <Button size="sm" variant="outline" onClick={() => setPlan(null)}>
                Cancel
              </Button>
            </div>
          </div>
        )}

        {/* Confirm: delete */}
        {confirmDelete && (
          <div
            role="alertdialog"
            aria-labelledby="delete-title"
            className="mt-3 rounded border border-destructive/40 bg-destructive/10 p-3 text-sm"
          >
            <p id="delete-title" className="font-medium text-foreground">
              Delete the backup from {when(confirmDelete.createdAt)}?
            </p>
            <p className="mt-1 text-muted-foreground">
              Both copies are removed, from <code>{PRIMARY}</code> and <code>{MIRROR}</code>. Nothing
              else on the drive is touched. This cannot be undone; download it first if you might
              want it.
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="destructive"
                onClick={() => remove(confirmDelete)}
                disabled={anyBusy}
              >
                Delete both copies
              </Button>
              <Button size="sm" variant="outline" onClick={() => setConfirmDelete(null)}>
                Keep it
              </Button>
            </div>
          </div>
        )}

        {/* Snapshots */}
        <ul className="mt-3 space-y-2">
          {sets.map((set) => {
            const check = checks[set.id];
            return (
              <li
                key={set.id}
                className={cn(
                  'rounded-lg border p-3',
                  verdicts[set.id] && verdicts[set.id]!.level < 2
                    ? 'border-destructive/60 bg-destructive/5'
                    : 'border-border'
                )}
                data-testid="backup-row"
                data-library-level={verdicts[set.id] ? verdicts[set.id]!.level : 'pending'}
              >
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                  <span className="font-medium text-foreground">{when(set.createdAt)}</span>
                  <span className="rounded bg-secondary px-1.5 py-0.5 text-[11px] text-secondary-foreground">
                    {BACKUP_REASON_LABEL[set.reason] ?? set.reason}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {totalSize(set) === 0 ? '0 bytes' : formatFileSize(totalSize(set))} × {set.vaults.length}
                  </span>
                  {set.vaults.length === 2 ? (
                    <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                      <CheckCircle2 className="h-3 w-3" /> 2 copies
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-xs text-warning">
                      <AlertTriangle className="h-3 w-3" /> 1 copy
                    </span>
                  )}
                  {check?.state === 'ok' && (
                    <span className="inline-flex items-center gap-1 text-xs text-green-500">
                      <CheckCircle2 className="h-3 w-3" /> Verified
                    </span>
                  )}
                  {check?.state === 'degraded' && (
                    <span className="text-xs text-warning">One copy is damaged; the other is good</span>
                  )}
                  {check?.state === 'bad' && (
                    <span className="text-xs text-destructive">Damaged - cannot be restored</span>
                  )}
                  {!check && <span className="text-xs text-muted-foreground">Not checked yet</span>}
                </div>
                <RowHealth verdict={verdicts[set.id]} />
                <ul className="mt-1.5 flex flex-wrap gap-1.5" aria-label="What this backup holds">
                  {(() => {
                    const held = snapshotContents(set);
                    return (
                      <>
                        {held.older && (
                          <li className="rounded border border-border px-1.5 py-0.5 text-xs text-foreground">
                            {OLDER_PLAYERS_LABEL}
                          </li>
                        )}
                        {held.newer && (
                          <li className="rounded border border-border px-1.5 py-0.5 text-xs text-foreground">
                            {NEWER_PLAYERS_LABEL}
                          </li>
                        )}
                        {set.analysis?.captured && (
                          <li
                            className="rounded border border-border px-1.5 py-0.5 text-xs text-foreground"
                            title="Kept so they can be read back during recovery. Restore does not put them on the drive."
                          >
                            Cue points and beat grids ({set.analysis.tracks ?? 0} tracks)
                          </li>
                        )}
                      </>
                    );
                  })()}
                </ul>
                <p className="mt-1 break-all text-xs text-muted-foreground">
                  {set.files.map((f) => f.name).join(', ')}
                  {/* The count on screen at the time is shown only beside a library that was sound. */}
                  {(!verdicts[set.id] || verdicts[set.id]!.level === 2) && (
                    <>
                      {set.stats?.tracks != null && ` · ${set.stats.tracks} tracks`}
                      {set.stats?.playlists != null && `, ${set.stats.playlists} playlists`}
                    </>
                  )}
                  {set.label ? ` · ${set.label}` : ''}
                </p>
                {check?.detail && <p className="mt-1 text-xs text-muted-foreground">{check.detail}</p>}

                <div className="mt-2 flex flex-wrap gap-1.5">
                  <Button
                    size="sm"
                    className="h-9"
                    // A backup whose library looks empty or damaged is never the
                    // inviting choice: same action, quieter look, and its row says why.
                    variant={verdicts[set.id] && verdicts[set.id]!.level < 2 ? 'outline' : 'default'}
                    onClick={() => startRestore(set)}
                    disabled={!canWrite || anyBusy}
                  >
                    {busy === `restore:${set.id}` || busy === `preview:${set.id}` ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      'Restore this backup'
                    )}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-9"
                    onClick={() => verify([set])}
                    disabled={anyBusy}
                  >
                    {busy === `verify:${set.id}` ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Verify'}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-9 gap-1.5"
                    onClick={() => download([set], set.id)}
                    disabled={anyBusy}
                  >
                    <Download className="h-3.5 w-3.5" />
                    Download .zip
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="ml-auto h-9 w-9 p-0 text-destructive"
                    onClick={() => {
                      setNotice(null);
                      setPlan(null);
                      setConfirmDelete(set);
                    }}
                    disabled={!canWrite || anyBusy}
                    aria-label={`Delete the backup from ${when(set.createdAt)}`}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>

        <p className="mt-3 text-xs text-muted-foreground">
          If a player says the library is corrupt, say no when it offers to delete or rebuild it,
          restore the newest backup from before things broke, and always eject the drive properly.
          The same steps are written in <code>{RECOVERY_NOTE_FILENAME}</code> on the drive, for when
          this page is not available.
        </p>
      </div>
    </div>
  );
}
