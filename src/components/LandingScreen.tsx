import { useCallback, useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import {
  AlertCircle,
  ArrowRightLeft,
  CheckCircle,
  FileArchive,
  FileUp,
  FolderOpen,
  Hammer,
  HardDrive,
  Info,
  LifeBuoy,
  Loader2,
  Music,
  Search,
  ShieldCheck,
  Usb,
  XCircle,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DrivePath, GroupLabel, JobRow } from '@/components/landing/JobRow';
import type { USBStatus, DriveReport } from '@/types/rekordbox';
import { isFileSystemAccessSupported } from '@/hooks/useRekordbox';
import { DonateSection } from '@/components/DonateSection';
import { isDirectoryInputSupported } from '@/lib/virtual-fs';
import { AUDIO_ACCEPT } from '@/lib/audio/loose';
import { picksAreCopied } from '@/lib/device';
import { useSettings } from '@/hooks/useSettings';
import { RelocateXmlDialog } from '@/components/RelocateXmlDialog';
import { RecoveryDialog } from '@/components/RecoveryDialog';
import { RebuildFromDriveDialog } from '@/components/RebuildFromDriveDialog';
import { RecoverFromFilesDialog } from '@/components/RecoverFromFilesDialog';
import { BackupsDialog } from '@/components/backup/BackupsDialog';
import { RescueDialog } from '@/components/RescueDialog';
import type { RekordboxDatabase } from '@/types/rekordbox';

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
  /** Show a library the Rescue window brought back. */
  onOpenRescued?: (db: RekordboxDatabase, root: FileSystemDirectoryHandle | null) => void;
}

export function PlayerRow({ ok, label, detail }: { ok: boolean; label: string; detail: string }) {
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

/** The message at the top of a state that is not the opening screen. */
function StateMessage({ tone, title, children }: { tone: 'warning' | 'destructive'; title: string; children: ReactNode }) {
  const box =
    tone === 'warning' ? 'border-warning/30 bg-warning/10 [&>svg]:text-warning' : 'border-destructive/30 bg-destructive/10 [&>svg]:text-destructive';
  return (
    <div role="alert" className={`flex items-start gap-3 rounded-xl border p-4 ${box}`}>
      <AlertCircle className="mt-0.5 h-5 w-5 flex-shrink-0" />
      <div className="min-w-0">
        <p className="font-semibold text-foreground">{title}</p>
        <p className="mt-1 text-sm text-foreground/80">{children}</p>
      </div>
    </div>
  );
}

export function LandingScreen({ status, onSelectFolder, onFullScan, onReset, onSelectFile, fileInputRef, onFileInput, folderInputRef, onFolderInput, onBrowseFolder, onBrowseCurrentFolder, browseFilesInputRef, onBrowseFilesInput, rootHandle, onReloadLibrary, onBrowseWholeFolder, picking, onStopWaiting, onOpenRescued }: LandingScreenProps) {
  // Applies the chosen theme here too. Until now only the library view did,
  // so a fresh visit always opened in the dark theme whatever had been chosen.
  useSettings();
  const supportsFileSystemAccess = isFileSystemAccessSupported();
  // Firefox and desktop Safari: no directory picker, but a directory input.
  const canPickFolder = !supportsFileSystemAccess && isDirectoryInputSupported() && !!folderInputRef;
  // A phone copies every picked file before the page may read it, so there
  // the whole drive is never the first thing offered. See lib/device.ts.
  const phone = picksAreCopied();
  const supportsFolderInput = canPickFolder && !phone;
  // The error screen offers the same three rows as the opening one, so a pick
  // made from there gets the same waiting panel.
  const waiting = (status.type === 'idle' || status.type === 'error') && !!picking;
  const failed = status.type === 'error' || status.type === 'partial' || status.type === 'invalid';
  const driveOpen = !!rootHandle && failed;
  // A drive whose library would not open: rescuing it is the one thing to do
  // next, so it takes the single primary row and the others step down.
  const rescueLeads = driveOpen && (status.type === 'error' || status.type === 'partial');
  const lead = rescueLeads ? 'standard' : 'primary';
  const showRows = !waiting && (status.type === 'idle' || status.type === 'error');
  const showTools = !waiting && (status.type === 'idle' || failed);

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

  // A dialog replaces its row while it is open, and the row comes back when it
  // closes. Focus goes back to it rather than being dropped on the page.
  const returnFocusTo = useRef<string | null>(null);
  const toolRow = useCallback(
    (key: string, icon: ReactNode, title: string, description: string, tone: 'tool' | 'primary' = 'tool') => (open: () => void) => (
      <JobRow
        ref={(el) => {
          if (el && returnFocusTo.current === key) {
            returnFocusTo.current = null;
            el.focus();
          }
        }}
        tone={tone}
        icon={icon}
        title={title}
        description={description}
        onClick={() => {
          returnFocusTo.current = key;
          open();
        }}
      />
    ),
    []
  );

  // ---- The three main jobs, in the order this device should offer them ----

  const usbReassurance = supportsFolderInput && (
    // Firefox and Safari word this as an upload. It is not one, and a DJ about
    // to hand over a whole stick deserves to know that.
    <p key="upload" className="flex items-start gap-2 px-1 text-xs leading-snug text-foreground/80">
      <Info aria-hidden="true" className="mt-px h-3.5 w-3.5 shrink-0 text-primary" />
      <span>
        Your browser may ask whether to &ldquo;upload&rdquo; the folder. Nothing is uploaded &mdash; that is its
        word for letting this page read the files, and they never leave your device.
      </span>
    </p>
  );

  const rows: ReactNode[] = [];
  if (phone) {
    if (onSelectFile) {
      rows.push(
        <JobRow
          key="pdb"
          tone={lead}
          icon={<FileUp />}
          title="Open export.pdb"
          description={<>Small, opens at once: <DrivePath parts={['PIONEER', 'rekordbox', 'export.pdb']} /></>}
          onClick={onSelectFile}
        />
      );
    }
    if (onBrowseFolder) {
      rows.push(
        <JobRow
          key="play"
          tone={onSelectFile ? 'standard' : lead}
          icon={<Music />}
          title="Play music"
          description="Pick a few tracks and listen. No rekordbox needed."
          onClick={onBrowseFolder}
        />
      );
    }
    if (canPickFolder) {
      rows.push(
        <div key="usb" className="space-y-1.5">
          <JobRow
            tone="slow"
            icon={<Usb />}
            title="Open USB"
            description="Slow on a phone — it copies every track first"
            onClick={onSelectFolder}
          />
          {onBrowseWholeFolder && (
            <p className="px-1 text-xs text-foreground/80">
              Or{' '}
              <button
                type="button"
                onClick={onBrowseWholeFolder}
                className="rounded text-foreground underline decoration-primary underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                play a whole folder
              </button>
              , just as slow.
            </p>
          )}
        </div>
      );
    }
  } else {
    const canOpenFolder = supportsFileSystemAccess || supportsFolderInput;
    if (canOpenFolder) {
      rows.push(
        <div key="usb" className="space-y-2">
          <JobRow
            tone={lead}
            icon={<Usb />}
            title="Open USB"
            description="The whole drive: your library and its music, together."
            onClick={onSelectFolder}
          />
          {usbReassurance}
        </div>
      );
    } else if (onSelectFile) {
      rows.push(
        <div key="nofolder" className="flex items-start gap-3 rounded-xl border border-warning/30 bg-warning/10 p-3">
          <AlertCircle className="mt-0.5 h-5 w-5 flex-shrink-0 text-warning" />
          <div className="text-sm text-foreground/80">
            <p className="mb-1">This browser cannot open a whole folder, so pick the library file on its own.</p>
            <p>
              Open your USB, go to <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">PIONEER/rekordbox/</code>{' '}
              and choose <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">export.pdb</code>. You can add
              the music afterwards to listen to it.
            </p>
          </div>
        </div>
      );
    }
    if (onSelectFile) {
      rows.push(
        <JobRow
          key="pdb"
          tone={canOpenFolder ? 'standard' : lead}
          icon={<FileUp />}
          title="Open export.pdb"
          description={<>Just the library: <DrivePath parts={['PIONEER', 'rekordbox', 'export.pdb']} /></>}
          onClick={onSelectFile}
        />
      );
    }
    if (onBrowseFolder) {
      rows.push(
        <JobRow
          key="play"
          tone={canOpenFolder || onSelectFile ? 'standard' : lead}
          icon={<Music />}
          title="Play music"
          description={
            canOpenFolder
              ? 'Pick a folder of tracks and listen. No rekordbox needed.'
              : 'Pick a few tracks and listen. No rekordbox needed.'
          }
          onClick={onBrowseFolder}
        />
      );
    }
  }

  const primaryRows = showRows && (
    <section aria-labelledby={status.type === 'error' ? 'landing-open' : undefined} className="space-y-2.5" data-landing="jobs">
      {status.type === 'error' && <GroupLabel id="landing-open">Or open something else</GroupLabel>}
      {rows}
    </section>
  );

  // ---- Tools ----

  // One window does what the separate recovery tools did, in one go. Those stay,
  // under "Other ways", for anyone who wants a particular route.
  const tools = showTools && (
    <section aria-labelledby="landing-tools" className="space-y-2" data-landing="tools">
      <GroupLabel id="landing-tools">{driveOpen ? 'Try these with this drive' : 'Tools'}</GroupLabel>
      <div className="space-y-2">
        <RescueDialog
          root={driveOpen ? rootHandle ?? null : null}
          onOpenLibrary={onOpenRescued}
          trigger={toolRow(
            'rescue',
            <LifeBuoy />,
            driveOpen ? 'Rescue this drive' : 'Rescue a drive',
            driveOpen
              ? 'Checks every copy of your library, the backups and your music files, and puts together the best it can.'
              : 'Unplugged too early, or the library will not open? Gets back what it can, in one go.',
            rescueLeads ? 'primary' : 'tool'
          )}
        />
        <RescueDialog
          root={null}
          start="zip"
          onOpenLibrary={onOpenRescued}
          trigger={toolRow('rescue-zip', <FileArchive />, 'Recover from a rescue zip', 'Open a rekordbox-rescue zip this app saved, and look at it or put it on a drive.')}
        />
        {driveOpen && rootHandle && (
          <BackupsDialog
            root={rootHandle}
            onRestored={onReloadLibrary}
            triggerClassName="border border-border"
            trigger={toolRow('backups', <ShieldCheck />, 'Backups', 'Put back a backup this app made. Nothing changes until you confirm.')}
          />
        )}
        <RelocateXmlDialog
          trigger={toolRow('relocate', <ArrowRightLeft />, 'Point an XML at a new drive', 'Moved your music? Rewrite every track location in a rekordbox XML.')}
        />
        <details className="group rounded-xl" data-landing="other-ways">
          <summary className="cursor-pointer select-none rounded px-1 py-1.5 text-xs font-medium text-foreground/80 underline decoration-primary underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            Other ways to recover, one at a time
          </summary>
          <div className="mt-2 space-y-2">
            {driveOpen && rootHandle && (
              <>
                <RecoveryDialog
                  root={rootHandle}
                  trigger={toolRow('search', <Search />, 'Search this drive for another copy', 'Looks for an intact library elsewhere on it. Nothing is written.')}
                />
                <RebuildFromDriveDialog
                  root={rootHandle}
                  trigger={toolRow('rebuild', <Hammer />, 'Rebuild from the music files', 'A collection from the tracks and their cue points. Nothing is written.')}
                />
              </>
            )}
            <RecoverFromFilesDialog
              trigger={toolRow('recover', <LifeBuoy />, 'Recover a damaged library', 'Get playlists back from the small database files. Works on a phone.')}
            />
          </div>
        </details>
      </div>
    </section>
  );

  return (
    <div className="min-h-screen bg-background px-4 pb-10 pt-6 sm:pt-12">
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

      <main className="mx-auto w-full max-w-[540px] animate-fade-in space-y-6 motion-reduce:animate-none">
        <header className="space-y-2">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-primary/40 bg-primary/10">
              <HardDrive aria-hidden="true" className="h-5 w-5 text-primary" />
            </div>
            <h1 className="text-xl font-bold text-foreground sm:text-2xl">Rekordbox Explorer</h1>
          </div>
          <p className="text-sm text-foreground/80">
            Look through a rekordbox USB, play its tracks and edit its playlists, here in your browser. Nothing is uploaded; every playlist save backs the library up on the drive first.
          </p>
        </header>

        {waiting && (
          <div role="status" className="space-y-3 rounded-xl border border-primary/40 bg-primary/10 p-4">
            <div className="flex items-center gap-3">
              <Loader2 className="h-5 w-5 shrink-0 animate-spin text-primary motion-reduce:animate-none" />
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
            <Button variant="outline" className="w-full" onClick={onStopWaiting}>
              Stop waiting and choose something else
            </Button>
          </div>
        )}

        {status.type === 'loading' && (
          <div role="status" className="flex flex-col items-center gap-3 py-8">
            <Loader2 className="h-8 w-8 animate-spin text-primary motion-reduce:animate-none" />
            <p className="text-foreground/80">Scanning for the rekordbox database…</p>
          </div>
        )}

        {status.type === 'idle' && (
          <>
            {primaryRows}
            {tools}
          </>
        )}

        {status.type === 'error' && (
          <>
            <StateMessage tone="destructive" title="Something went wrong">{status.message}</StateMessage>
            {tools}
            {primaryRows}
          </>
        )}

        {status.type === 'partial' && (
          <>
            <div className="space-y-4">
              <StateMessage tone="warning" title="Partial structure found">{status.message}</StateMessage>
              {status.drive && <CompatibilityInfo drive={status.drive} />}
              <div className="flex gap-2">
                <Button onClick={onFullScan} variant="default" className="flex-1">
                  Full scan
                </Button>
                <Button onClick={onReset} variant="outline" className="flex-1">
                  Choose another
                </Button>
              </div>
            </div>
            {tools}
          </>
        )}

        {status.type === 'invalid' && (
          <>
            <div className="space-y-3">
              <StateMessage tone="destructive" title="Not a rekordbox USB">{status.message}</StateMessage>
              {onBrowseCurrentFolder && (
                <Button onClick={onBrowseCurrentFolder} className="w-full gap-2">
                  <FolderOpen className="h-4 w-4" />
                  Browse and play these files anyway
                </Button>
              )}
              <Button onClick={onReset} variant="outline" className="w-full">
                Choose another folder
              </Button>
            </div>
            {tools}
          </>
        )}

        <footer className="space-y-4 border-t border-border pt-5">
          {/* The people using this are the test team. Ask them, where they are. */}
          <p className="text-center text-xs text-foreground/80">
            This is a beta, and it gets better from what you tell us.{' '}
            <a
              href="https://github.com/CarlosFranzetti/rekordbox-explorer/issues/new/choose"
              target="_blank"
              rel="noopener noreferrer"
              className="rounded text-foreground underline decoration-primary underline-offset-2 hover:decoration-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Report a problem or ask for a feature
            </a>
          </p>
          {/* One rule above the footer is enough; DonateSection brings its own. */}
          <div className="[&_[data-orientation=horizontal]]:hidden">
            <DonateSection />
          </div>
        </footer>
      </main>
    </div>
  );
}
