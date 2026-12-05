import { useEffect } from 'react';
import type { ReactNode } from 'react';
import {
  AlertCircle,
  ArrowRightLeft,
  CheckCircle,
  FileUp,
  FolderOpen,
  HardDrive,
  Info,
  LifeBuoy,
  Loader2,
  Music,
  Usb,
  XCircle,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { USBStatus, DriveReport } from '@/types/rekordbox';
import { isFileSystemAccessSupported } from '@/hooks/useRekordbox';
import { useSettings } from '@/hooks/useSettings';
import { DonateSection } from '@/components/DonateSection';
import { isDirectoryInputSupported } from '@/lib/virtual-fs';
import { AUDIO_ACCEPT } from '@/lib/audio/loose';
import { picksAreCopied } from '@/lib/device';
import { cn } from '@/lib/utils';
import { RelocateXmlDialog } from '@/components/RelocateXmlDialog';
import { RecoverFromFilesDialog } from '@/components/RecoverFromFilesDialog';
import { BackupsDialog } from '@/components/backup/BackupsDialog';
import { AltRow, JobRow, ON_PRIMARY, PathCode } from '@/components/landing/JobRow';
import { DialogRow } from '@/components/landing/DialogRow';

interface LandingScreenProps {
  status: USBStatus;
  onSelectFolder: () => void;
  onFullScan: () => void;
  onReset: () => void;
  onSelectFile?: () => void;
  fileInputRef?: React.RefObject<HTMLInputElement>;
  onFileInput?: (event: React.ChangeEvent<HTMLInputElement>) => void;
  folderInputRef?: React.RefObject<HTMLInputElement>;
  onFolderInput?: (event: React.ChangeEvent<HTMLInputElement>) => void;
  /** Open any folder for browsing and playing, with no rekordbox library needed. */
  onBrowseFolder?: () => void;
  /** Browse the folder that was just found not to hold a library. */
  onBrowseCurrentFolder?: () => void;
  /** A whole folder on purpose, where that is slow (a phone). */
  onBrowseWholeFolder?: () => void;
  /** What has been asked for and not yet handed over by the browser. */
  picking?: null | 'library' | 'folder' | 'tracks';
  onStopWaiting?: () => void;
  browseFilesInputRef?: React.RefObject<HTMLInputElement>;
  onBrowseFilesInput?: (event: React.ChangeEvent<HTMLInputElement>) => void;
  /** The drive that was just opened, if any - kept so a broken library can be restored. */
  rootHandle?: FileSystemDirectoryHandle | null;
  onReloadLibrary?: () => void;
}

function PlayerRow({ ok, label, detail }: { ok: boolean; label: string; detail: string }) {
  return (
    <div className="flex items-start gap-2">
      {ok ? (
        <CheckCircle className="mt-0.5 h-4 w-4 shrink-0 text-green-500" />
      ) : (
        <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
      )}
      <div className="min-w-0">
        <p className="font-medium">{label}</p>
        <p className="text-xs text-muted-foreground">{detail}</p>
      </div>
    </div>
  );
}

/**
 * "Will this stick work in the booth?" — the question people actually have.
 *
 * Leads with the answer per player generation rather than with which files
 * exist, because "you have export.pdb but no exportLibrary.db" means nothing
 * to most people and "this will not show up on older CDJs" means everything.
 */
export function CompatibilityInfo({ drive }: { drive: DriveReport }) {
  const { compatibility, check, playlistComparison } = drive;

  return (
    <div className="mt-4 space-y-3 rounded-lg border bg-card p-4">
      <h3 className="flex items-center gap-2 font-medium">
        <Info className="h-4 w-4" />
        Player compatibility
      </h3>

      <p className="text-sm text-foreground">{compatibility.headline}</p>

      <div className="space-y-3 text-sm">
        <PlayerRow
          ok={compatibility.olderPlayers === 'yes'}
          label="Older players"
          detail="CDJ-2000NXS2, CDJ-3000, XDJ-1000MK2, XDJ-RX2, XDJ-XZ"
        />
        <PlayerRow
          ok={compatibility.newerPlayers === 'yes'}
          label="Newer players"
          detail="CDJ-3000X, XDJ-AZ, OPUS-QUAD, OMNIS-DUO, CDJ-3000 fw 3.15+"
        />
      </div>

      {compatibility.warnings.map((w) => (
        <div key={w} className="flex items-start gap-2 rounded border border-warning/30 bg-warning/10 p-2">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
          <p className="text-xs text-muted-foreground">{w}</p>
        </div>
      ))}

      {playlistComparison && (
        <div
          className={`rounded border p-2 ${
            playlistComparison.equivalent
              ? 'border-green-500/30 bg-green-500/10'
              : 'border-warning/30 bg-warning/10'
          }`}
        >
          <p className="text-xs text-muted-foreground">{playlistComparison.summary}</p>
          {!playlistComparison.equivalent && (
            <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
              {playlistComparison.onlyInLegacy.map((n) => (
                <li key={`l-${n}`}>· “{n}” — older players only</li>
              ))}
              {playlistComparison.onlyInOneLibrary.map((n) => (
                <li key={`o-${n}`}>· “{n}” — newer players only</li>
              ))}
              {playlistComparison.differingCounts.map((d) => (
                <li key={`d-${d.name}`}>
                  · “{d.name}” — {d.legacyCount} tracks on older, {d.oneLibraryCount} on newer
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="space-y-0.5 border-t pt-2 text-xs text-muted-foreground">
        {check.legacy && <p>Found {check.legacy.path}</p>}
        {check.oneLibrary && <p>Found {check.oneLibrary.path}</p>}
      </div>
    </div>
  );
}


/** PIONEER › rekordbox › export.pdb, wrapping between folders on a narrow phone. */
function LibraryPath() {
  return (
    <>
      <PathCode>PIONEER</PathCode> › <PathCode>rekordbox</PathCode> › <PathCode>export.pdb</PathCode>
    </>
  );
}

function GroupLabel({ children }: { children: ReactNode }) {
  return <h2 className="px-1 pb-0.5 pt-4 text-xs font-semibold tracking-wide text-foreground/70">{children}</h2>;
}

/** A message box for a status that stopped the library opening. */
function Notice({
  tone,
  title,
  children,
}: {
  tone: 'warning' | 'destructive';
  title: string;
  children: ReactNode;
}) {
  return (
    <div
      role="alert"
      className={cn(
        'flex items-start gap-3 rounded-xl border p-4',
        tone === 'warning' ? 'border-warning/40 bg-warning/10' : 'border-destructive/50 bg-destructive/10'
      )}
    >
      <AlertCircle
        aria-hidden="true"
        className={cn('mt-0.5 h-5 w-5 shrink-0', tone === 'warning' ? 'text-warning' : 'text-destructive')}
      />
      <div className="min-w-0">
        <p className="font-semibold text-foreground">{title}</p>
        <div className="mt-1 break-words text-sm text-foreground/80">{children}</div>
      </div>
    </div>
  );
}

const BIG_BUTTON = 'min-h-11 w-full gap-2 motion-reduce:transition-none';

export function LandingScreen({ status, onSelectFolder, onFullScan, onReset, onSelectFile, fileInputRef, onFileInput, folderInputRef, onFolderInput, onBrowseFolder, onBrowseCurrentFolder, browseFilesInputRef, onBrowseFilesInput, rootHandle, onReloadLibrary, onBrowseWholeFolder, picking, onStopWaiting }: LandingScreenProps) {
  // The DJ's chosen theme, on this screen too. Until now only the library view
  // applied it, so the opening screen was always the default dark.
  useSettings();

  const supportsFileSystemAccess = isFileSystemAccessSupported();
  // Firefox and desktop Safari: no directory picker, but a directory input.
  const canPickFolder = !supportsFileSystemAccess && isDirectoryInputSupported() && !!folderInputRef;
  // A phone copies every picked file before the page may read it, so there
  // the whole drive is never the first thing offered. See lib/device.ts.
  const phone = picksAreCopied();
  const supportsFolderInput = canPickFolder && !phone;
  const waiting = status.type === 'idle' && !!picking;
  const idle = status.type === 'idle' && !waiting;
  const helpOffered = !waiting && (status.type === 'idle' || status.type === 'error' || status.type === 'invalid');
  const broken = status.type === 'error';

  // The browser says nothing between the tap and its answer. `cancel` is the
  // only word it sends when the picker is dismissed, and React does not wire
  // it up on inputs, so it is listened for directly.
  useEffect(() => {
    if (!onStopWaiting) return;
    const inputs = [fileInputRef?.current, folderInputRef?.current, browseFilesInputRef?.current].filter(
      (el): el is HTMLInputElement => !!el
    );
    inputs.forEach((el) => el.addEventListener('cancel', onStopWaiting));
    return () => inputs.forEach((el) => el.removeEventListener('cancel', onStopWaiting));
  }, [fileInputRef, folderInputRef, browseFilesInputRef, onStopWaiting]);

  const recoverRow = (
    <DialogRow
      tone={broken ? 'urgent' : 'quiet'}
      icon={<LifeBuoy />}
      title="My USB is broken"
      description="Get the library back as a rekordbox XML. The USB is not changed."
      dialog={<RecoverFromFilesDialog />}
    />
  );
  const relocateRow = (
    <DialogRow
      icon={<ArrowRightLeft />}
      title="I moved my music"
      description="Point a rekordbox XML at the new drive or folder."
      dialog={<RelocateXmlDialog />}
    />
  );

  // A library that will not open is exactly when a backup on the drive matters.
  const backups = rootHandle && (status.type === 'error' || status.type === 'partial') && (
    <div className="rounded-xl border border-border bg-card p-3 text-sm">
      <p className="text-foreground/80">
        If a backup made by this app is on the drive, you can put it back. Nothing is
        replaced until you confirm.
      </p>
      <div className="mt-2">
        <BackupsDialog
          root={rootHandle}
          onRestored={onReloadLibrary}
          triggerClassName="border border-border"
        />
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-background">
      {/* Hidden file input for Safari/iOS fallback */}
      {fileInputRef && onFileInput && (
        <input
          ref={fileInputRef}
          type="file"
          // Nudges the iOS Files picker toward the database. It is a hint, not a
          // guarantee — iOS still lets you pick anything — so the load path
          // sniffs the actual bytes as well.
          accept=".pdb,application/octet-stream"
          onChange={onFileInput}
          className="hidden"
        />
      )}
      {browseFilesInputRef && onBrowseFilesInput && (
        <input
          ref={browseFilesInputRef}
          type="file"
          multiple
          accept={AUDIO_ACCEPT}
          onChange={onBrowseFilesInput}
          className="hidden"
          data-browse-files
        />
      )}
      {folderInputRef && onFolderInput && (
        <input
          ref={folderInputRef}
          type="file"
          multiple
          // Not in React's typings, and it must be the attribute, not a prop.
          {...({ webkitdirectory: '' } as Record<string, string>)}
          onChange={onFolderInput}
          className="hidden"
        />
      )}

      <main className="mx-auto flex min-h-screen w-full max-w-[540px] flex-col px-4 pb-6 pt-6 animate-fade-in motion-reduce:animate-none sm:justify-center sm:py-12">
        <header>
          <div className="flex items-center gap-3">
            {/* Decorative: the name beside it says what it is. */}
            <img src="/favicon.svg" alt="" width={40} height={40} className="h-10 w-10 shrink-0" />
            <h1 className="text-xl font-bold text-foreground">Rekordbox Explorer</h1>
          </div>
          <p className="mt-3 text-[15px] leading-relaxed text-foreground/75">
            Look through a rekordbox USB and play its tracks, in this browser. Nothing is
            installed or uploaded.
          </p>
        </header>

        <div className="mt-5 flex flex-col gap-2">
          {waiting && (
            <div role="status" className="space-y-3 rounded-xl border border-primary/50 bg-primary/10 p-4">
              <div className="flex items-center gap-3">
                <Loader2 className="h-5 w-5 shrink-0 animate-spin text-primary" />
                <p className="font-medium text-foreground">
                  {picking === 'library' && 'Waiting for the library file'}
                  {picking === 'tracks' && 'Waiting for your tracks'}
                  {picking === 'folder' && 'Waiting for the folder'}
                </p>
              </div>
              {phone ? (
                <p className="text-sm text-foreground/80">
                  Your phone copies each file you choose before this page is allowed to read it.
                  {picking === 'folder'
                    ? ' A whole USB drive is every track on it, so this can take many minutes and may never finish. Nothing is wrong with your drive, and nothing on it is being changed.'
                    : picking === 'tracks'
                      ? ' A track is often 50 to 100 MB, so allow a few seconds for each one. Nothing on your drive is being changed.'
                      : ' The library file is small, so this should take a moment.'}
                </p>
              ) : (
                <p className="text-sm text-foreground/80">
                  Choose it in the window your browser opened. A large drive can take a little while
                  to list. Nothing on your drive is being changed.
                </p>
              )}
              {picking === 'folder' && phone && (
                <p className="text-sm text-foreground">
                  Quicker: stop, then open the library file on its own, or pick a few tracks.
                </p>
              )}
              <Button variant="outline" className={BIG_BUTTON} onClick={onStopWaiting}>
                Stop waiting and choose something else
              </Button>
            </div>
          )}

          {/* A phone: the library file on its own first, the whole drive only on purpose. */}
          {idle && phone && onSelectFile && (
            <>
              <JobRow
                tone="primary"
                icon={<Usb />}
                title="Open my rekordbox USB"
                description={
                  <>
                    Pick <LibraryPath />. Add tracks to listen.
                  </>
                }
                onClick={onSelectFile}
              />
              {canPickFolder && (
                <AltRow icon={<HardDrive />} label="Whole drive instead" note="slow on phones" onClick={onSelectFolder} />
              )}
              {onBrowseFolder && (
                <JobRow
                  icon={<Music />}
                  title="Just play some files"
                  description="Pick a few tracks. No rekordbox needed."
                  onClick={onBrowseFolder}
                />
              )}
              {canPickFolder && onBrowseWholeFolder && (
                <AltRow
                  icon={<FolderOpen />}
                  label="A whole folder instead"
                  note="slow on phones"
                  onClick={onBrowseWholeFolder}
                />
              )}
            </>
          )}

          {/* A computer that can open the whole drive: library and music together. */}
          {idle && !phone && (supportsFileSystemAccess || supportsFolderInput) && (
            <>
              <JobRow
                tone="primary"
                icon={<Usb />}
                title="Open my rekordbox USB"
                description="Choose the drive once. The library and the music open together."
                onClick={onSelectFolder}
              />
              {supportsFolderInput && (
                /* Firefox and Safari word this as an upload. It is not one, and
                   a DJ about to hand over a whole stick deserves to know that. */
                <p className="flex items-start gap-2 rounded-lg border border-primary/30 px-3 py-2 text-xs leading-relaxed text-foreground/80">
                  <Info aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
                  <span>
                    Your browser may ask whether to &ldquo;upload&rdquo; the folder. Nothing is
                    uploaded &mdash; that is its word for letting this page read the files, and they
                    never leave your device.
                  </span>
                </p>
              )}
              {onSelectFile && (
                <AltRow icon={<FileUp />} label="Library file only" note="export.pdb, without the music" onClick={onSelectFile} />
              )}
            </>
          )}

          {/* No way to open a folder at all: the library file on its own. */}
          {idle && !phone && !supportsFileSystemAccess && !supportsFolderInput && onSelectFile && (
            <>
              <JobRow
                tone="primary"
                icon={<FileUp />}
                title="Open my rekordbox USB"
                description={
                  <>
                    Pick <LibraryPath />. Add the music after.
                  </>
                }
                onClick={onSelectFile}
              />
              <p className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-xs leading-relaxed text-foreground/80">
                <AlertCircle aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" />
                <span>
                  This browser cannot open a whole folder, so pick the library file on its own. In
                  the Files app, open your USB, go to <PathCode>PIONEER/rekordbox/</PathCode> and
                  choose <PathCode>export.pdb</PathCode>. You can add the music afterwards to listen
                  to it.
                </span>
              </p>
            </>
          )}

          {idle && !phone && onBrowseFolder && (
            <JobRow
              icon={<Music />}
              title="Just play some files"
              description="Pick a folder or a few tracks. No rekordbox needed."
              onClick={onBrowseFolder}
            />
          )}

          {status.type === 'loading' && (
            <div role="status" className="flex flex-col items-center gap-3 rounded-xl border border-border bg-card py-8">
              <Loader2 className="h-8 w-8 animate-spin text-primary" />
              <p className="text-foreground/80">Looking for the rekordbox library&hellip;</p>
            </div>
          )}

          {status.type === 'partial' && (
            <>
              <Notice tone="warning" title="Only part of a library was found">
                {status.message}
              </Notice>

              {status.drive && <CompatibilityInfo drive={status.drive} />}

              <div className="mt-2 flex gap-2">
                <Button onClick={onFullScan} className={cn(BIG_BUTTON, 'flex-1', ON_PRIMARY)}>
                  Full scan
                </Button>
                <Button onClick={onReset} variant="outline" className={cn(BIG_BUTTON, 'flex-1')}>
                  Choose another
                </Button>
              </div>
              {backups}
            </>
          )}

          {status.type === 'invalid' && (
            <>
              <Notice tone="destructive" title="Not a Rekordbox USB">
                {status.message}
              </Notice>
              {onBrowseCurrentFolder && (
                <Button onClick={onBrowseCurrentFolder} className={cn(BIG_BUTTON, 'mt-2', ON_PRIMARY)}>
                  <FolderOpen className="h-4 w-4" />
                  Browse and play these files anyway
                </Button>
              )}
              <Button onClick={onReset} variant="outline" className={BIG_BUTTON}>
                Choose another folder
              </Button>
            </>
          )}

          {/* The message has just told the DJ the library did not open, so the
              way to get it back comes first, before trying again. */}
          {broken && (
            <>
              <Notice tone="destructive" title="The library did not open">
                {status.message}
              </Notice>
              <GroupLabel>If something went wrong</GroupLabel>
              {recoverRow}
              {backups}
              {/* Show file picker on Safari/unsupported browsers instead of Try again */}
              {!supportsFileSystemAccess && onSelectFile ? (
                <Button onClick={onSelectFile} variant="outline" className={BIG_BUTTON}>
                  <FileUp className="h-4 w-4" />
                  Choose the library file again
                </Button>
              ) : (
                <Button onClick={onReset} variant="outline" className={BIG_BUTTON}>
                  Try again
                </Button>
              )}
              {relocateRow}
            </>
          )}

          {helpOffered && !broken && (
            <>
              <GroupLabel>If something went wrong</GroupLabel>
              {recoverRow}
              {relocateRow}
            </>
          )}
        </div>

        <footer className="mt-auto space-y-4 pt-8 text-center text-xs text-foreground/70">
          <p>
            Looks for <PathCode>PIONEER/rekordbox/export.pdb</PathCode> on the drive.
          </p>
          {/* The people using this are the test team. Ask them, where they are. */}
          <p>
            This is a beta, and it gets better from what you tell us.{' '}
            <a
              href="https://github.com/CarlosFranzetti/rekordbox-explorer/issues/new/choose"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-block py-1 font-medium text-foreground underline decoration-primary underline-offset-2 hover:decoration-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Report a problem or ask for a feature
            </a>
          </p>
          <DonateSection />
        </footer>
      </main>
    </div>
  );
}
