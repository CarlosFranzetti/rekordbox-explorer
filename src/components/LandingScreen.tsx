import { useEffect } from 'react';
import { FolderOpen, HardDrive, Usb, AlertCircle, Loader2, FileUp, CheckCircle, XCircle, Info } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import type { USBStatus, DriveReport } from '@/types/rekordbox';
import { isFileSystemAccessSupported } from '@/hooks/useRekordbox';
import { DonateSection } from '@/components/DonateSection';
import { isDirectoryInputSupported } from '@/lib/virtual-fs';
import { AUDIO_ACCEPT } from '@/lib/audio/loose';
import { picksAreCopied } from '@/lib/device';
import { RelocateXmlDialog } from '@/components/RelocateXmlDialog';
import { RecoveryDialog } from '@/components/RecoveryDialog';
import { RebuildFromDriveDialog } from '@/components/RebuildFromDriveDialog';
import { RecoverFromFilesDialog } from '@/components/RecoverFromFilesDialog';
import { BackupsDialog } from '@/components/backup/BackupsDialog';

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

export function LandingScreen({ status, onSelectFolder, onFullScan, onReset, onSelectFile, fileInputRef, onFileInput, folderInputRef, onFolderInput, onBrowseFolder, onBrowseCurrentFolder, browseFilesInputRef, onBrowseFilesInput, rootHandle, onReloadLibrary, onBrowseWholeFolder, picking, onStopWaiting }: LandingScreenProps) {
  const supportsFileSystemAccess = isFileSystemAccessSupported();
  // Firefox and desktop Safari: no directory picker, but a directory input.
  const canPickFolder = !supportsFileSystemAccess && isDirectoryInputSupported() && !!folderInputRef;
  // A phone copies every picked file before the page may read it, so there
  // the whole drive is never the first thing offered. See lib/device.ts.
  const phone = picksAreCopied();
  const supportsFolderInput = canPickFolder && !phone;
  const waiting = status.type === 'idle' && !!picking;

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

  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-4">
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
      
      <Card className="w-full max-w-md animate-fade-in border-border bg-card">
        <CardHeader className="text-center">
          <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-primary/10">
            <HardDrive className="h-8 w-8 text-primary" />
          </div>
          <CardTitle className="text-2xl font-bold text-foreground">
            Rekordbox Explorer
          </CardTitle>
          <CardDescription className="text-muted-foreground">
            Browse your Rekordbox USB library without loading the full app
          </CardDescription>
        </CardHeader>
        
        <CardContent className="space-y-4">
          {waiting && (
            <div role="status" className="space-y-3 rounded-lg border border-primary/40 bg-primary/10 p-4">
              <div className="flex items-center gap-3">
                <Loader2 className="h-5 w-5 shrink-0 animate-spin text-primary" />
                <p className="font-medium text-foreground">
                  {picking === 'library' && 'Waiting for the library file'}
                  {picking === 'tracks' && 'Waiting for your tracks'}
                  {picking === 'folder' && 'Waiting for the folder'}
                </p>
              </div>
              {phone ? (
                <p className="text-sm text-muted-foreground">
                  Your phone copies each file you choose before this page is allowed to read it.
                  {picking === 'folder'
                    ? ' A whole USB drive is every track on it, so this can take many minutes and may never finish. Nothing is wrong with your drive, and nothing on it is being changed.'
                    : picking === 'tracks'
                      ? ' A track is often 50 to 100 MB, so allow a few seconds for each one. Nothing on your drive is being changed.'
                      : ' The library file is small, so this should take a moment.'}
                </p>
              ) : (
                <p className="text-sm text-muted-foreground">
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

          {!waiting && status.type === 'idle' && phone && onSelectFile && (
            <div className="space-y-3">
              <Button
                onClick={onSelectFile}
                className="w-full gap-2 bg-primary text-primary-foreground hover:bg-primary/90"
                size="lg"
              >
                <FileUp className="h-5 w-5" />
                Open my library
              </Button>
              <p className="text-sm text-muted-foreground">
                On your USB choose{' '}
                <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">PIONEER</code>, then{' '}
                <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">rekordbox</code>, then{' '}
                <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">export.pdb</code>. It is
                small and opens at once. To listen, tap a track and add its file.
              </p>
              {onBrowseFolder && (
                <>
                  <Button onClick={onBrowseFolder} variant="outline" className="w-full gap-2">
                    <FolderOpen className="h-4 w-4" />
                    Play some tracks
                  </Button>
                  <p className="text-sm text-muted-foreground">
                    No rekordbox needed. Pick a few tracks from anywhere and listen.
                  </p>
                </>
              )}
              {canPickFolder && (
                <p className="text-xs text-muted-foreground">
                  A phone copies every file it is given, so a whole drive is slow here and can stall.{' '}
                  <button type="button" onClick={onSelectFolder} className="text-primary underline-offset-2 hover:underline">
                    Open the whole USB anyway
                  </button>
                  {onBrowseWholeFolder && (
                    <>
                      {' '}or{' '}
                      <button type="button" onClick={onBrowseWholeFolder} className="text-primary underline-offset-2 hover:underline">
                        play a whole folder
                      </button>
                    </>
                  )}
                  .
                </p>
              )}
            </div>
          )}

          {!waiting && status.type === 'idle' && !phone && (supportsFileSystemAccess || supportsFolderInput) && (
            <p className="text-sm text-muted-foreground">
              Choose your USB drive once. We automatically open
              {' '}<code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">PIONEER/rekordbox/export.pdb</code>
              {' '}and use the same drive for playback. No need to find the database or add songs individually.
            </p>
          )}

          {!waiting && status.type === 'idle' && supportsFileSystemAccess && (
            <Button 
              onClick={onSelectFolder} 
              className="w-full gap-2 bg-primary text-primary-foreground hover:bg-primary/90"
              size="lg"
            >
              <Usb className="h-5 w-5" />
              Open USB library & music
            </Button>
          )}

          {!waiting && status.type === 'idle' && supportsFolderInput && (
            <div className="space-y-3">
              <Button
                onClick={onSelectFolder}
                className="w-full gap-2 bg-primary text-primary-foreground hover:bg-primary/90"
                size="lg"
              >
                <Usb className="h-5 w-5" />
                Open USB library & music
              </Button>
              {/* Firefox and Safari word this as an upload. It is not one, and
                  a DJ about to hand over a whole stick deserves to know that. */}
              <p className="text-xs text-muted-foreground">
                Your browser may ask whether to &ldquo;upload&rdquo; the folder. Nothing is
                uploaded &mdash; that is its word for letting this page read the files, and they
                never leave your device.
              </p>
              {onSelectFile && (
                <Button onClick={onSelectFile} variant="outline" className="w-full gap-2">
                  <FileUp className="h-4 w-4" />
                  Browse only: open export.pdb
                </Button>
              )}
            </div>
          )}

          {!waiting && status.type === 'idle' && !phone && !supportsFileSystemAccess && !supportsFolderInput && onSelectFile && (
            <div className="space-y-3">
              <div className="flex items-start gap-3 rounded-lg border border-warning/30 bg-warning/10 p-3">
                <AlertCircle className="mt-0.5 h-5 w-5 flex-shrink-0 text-warning" />
                <div className="text-sm text-muted-foreground">
                  <p className="mb-1">This browser cannot open a whole folder, so pick the library file on its own.</p>
                  <p>In the Files app, open your USB, go to <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">PIONEER/rekordbox/</code> and choose <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">export.pdb</code>. You can add the music afterwards to listen to it.</p>
                </div>
              </div>
              <Button 
                onClick={onSelectFile} 
                className="w-full gap-2 bg-primary text-primary-foreground hover:bg-primary/90"
                size="lg"
              >
                <FileUp className="h-5 w-5" />
                Select export.pdb File
              </Button>
            </div>
          )}

          {!waiting && status.type === 'idle' && !phone && onBrowseFolder && (
            <div className="space-y-1">
              <Button onClick={onBrowseFolder} variant="outline" className="w-full gap-2">
                <FolderOpen className="h-4 w-4" />
                Browse and play any music folder
              </Button>
              <p className="text-center text-xs text-muted-foreground">
                No rekordbox needed. Pick a folder, or a few tracks, and listen.
              </p>
            </div>
          )}

          {status.type === 'loading' && (
            <div className="flex flex-col items-center gap-3 py-4">
              <Loader2 className="h-8 w-8 animate-spin text-primary" />
              <p className="text-muted-foreground">Scanning for Rekordbox database...</p>
            </div>
          )}

          {status.type === 'partial' && (
            <div className="space-y-4">
              <div className="flex items-start gap-3 rounded-lg border border-warning/30 bg-warning/10 p-4">
                <AlertCircle className="mt-0.5 h-5 w-5 flex-shrink-0 text-warning" />
                <div>
                  <p className="font-medium text-foreground">Partial Structure Found</p>
                  <p className="mt-1 text-sm text-muted-foreground">{status.message}</p>
                </div>
              </div>
              
              {status.drive && <CompatibilityInfo drive={status.drive} />}

              <div className="flex gap-2">
                <Button 
                  onClick={onFullScan} 
                  variant="default"
                  className="flex-1"
                >
                  Full Scan
                </Button>
                <Button 
                  onClick={onReset} 
                  variant="outline"
                  className="flex-1"
                >
                  Choose Another
                </Button>
              </div>
            </div>
          )}

          {status.type === 'invalid' && (
            <div className="space-y-4">
              <div className="flex items-start gap-3 rounded-lg border border-destructive/30 bg-destructive/10 p-4">
                <AlertCircle className="mt-0.5 h-5 w-5 flex-shrink-0 text-destructive" />
                <div>
                  <p className="font-medium text-foreground">Not a Rekordbox USB</p>
                  <p className="mt-1 text-sm text-muted-foreground">{status.message}</p>
                </div>
              </div>
              {onBrowseCurrentFolder && (
                <Button onClick={onBrowseCurrentFolder} className="w-full gap-2">
                  <FolderOpen className="h-4 w-4" />
                  Browse and play these files anyway
                </Button>
              )}
              <Button 
                onClick={onReset} 
                variant="outline"
                className="w-full"
              >
                Choose Another Folder
              </Button>
            </div>
          )}

          {status.type === 'error' && (
            <div className="space-y-4">
              <div className="flex items-start gap-3 rounded-lg border border-destructive/30 bg-destructive/10 p-4">
                <AlertCircle className="mt-0.5 h-5 w-5 flex-shrink-0 text-destructive" />
                <div>
                  <p className="font-medium text-foreground">Error</p>
                  <p className="mt-1 text-sm text-muted-foreground">{status.message}</p>
                </div>
              </div>
              {/* Show file picker on Safari/unsupported browsers instead of Try Again */}
              {!supportsFileSystemAccess && onSelectFile ? (
                <Button 
                  onClick={onSelectFile} 
                  className="w-full gap-2 bg-primary text-primary-foreground hover:bg-primary/90"
                  size="lg"
                >
                  <FileUp className="h-5 w-5" />
                  Select export.pdb File
                </Button>
              ) : (
                <Button 
                  onClick={onReset} 
                  variant="outline"
                  className="w-full"
                >
                  Try Again
                </Button>
              )}
            </div>
          )}
          
          {/* Also show compatibility info if status is valid (though this component usually unmounts when valid, 
              but in case we want to show it before transitioning or in a dialog, it's good to have. 
              However, the app likely switches to the main view immediately. 
              We might want to add a way to view this info in the main app later.) */}

          <p className="text-center text-xs text-muted-foreground">
            Looks for <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">PIONEER/rekordbox/export.pdb</code>
          </p>

          {(status.type === 'idle' || status.type === 'error' || status.type === 'invalid') && <RelocateXmlDialog />}
          {(status.type === 'idle' || status.type === 'error' || status.type === 'invalid') && <RecoverFromFilesDialog />}

          {/* The drive is open but its library is not usable. Everything that can
              be tried with the whole drive in hand belongs here, where the person
              is — these used to be reachable only from inside a loaded library. */}
          {rootHandle && (status.type === 'error' || status.type === 'partial' || status.type === 'invalid') && (
            <div className="space-y-2 rounded-lg border bg-card p-3 text-sm">
              <p className="text-muted-foreground">
                This drive is open. Two things can be tried with it, and neither writes anything:
                look for another copy of the library on it, or rebuild the collection from the
                music files and their cue points.
              </p>
              <div className="flex flex-wrap gap-2">
                <RecoveryDialog root={rootHandle} />
                <RebuildFromDriveDialog root={rootHandle} />
              </div>
            </div>
          )}

          {/* A library that will not open is exactly when a backup on the drive matters. */}
          {rootHandle && (status.type === 'error' || status.type === 'partial') && (
            <div className="rounded-lg border bg-card p-3 text-sm">
              <p className="text-muted-foreground">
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
          )}

          {/* The people using this are the test team. Ask them, where they are. */}
          <p className="text-center text-xs text-muted-foreground">
            This is a beta, and it gets better from what you tell us.{' '}
            <a
              href="https://github.com/CarlosFranzetti/rekordbox-explorer/issues/new/choose"
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary underline-offset-2 hover:underline"
            >
              Report a problem or ask for a feature
            </a>
          </p>

          <DonateSection />
        </CardContent>
      </Card>
    </div>
  );
}