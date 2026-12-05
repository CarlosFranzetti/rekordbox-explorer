import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Download, Hammer, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { scanDrive, playlistsFromFolders, type RebuildReport, type ScanProgress, type TagReader } from '@/lib/recovery/rebuild';
import { defaultTagReader } from '@/lib/recovery/rebuild-tags';
import { toRekordboxXml } from '@/lib/recovery/xml';
import type { Track } from '@/types/rekordbox';

/**
 * "Rebuild from the files on the drive" — for a stick whose export.pdb is gone
 * and for which no other library exists anywhere.
 *
 * It reads the audio files' own tags and the analysis files in PIONEER/USBANLZ
 * and hands back rekordbox XML. Playlists only ever lived in the database, so
 * they cannot come back; one playlist per folder is offered as a stand-in.
 * It never writes to the drive.
 */

const n = (value: number) => value.toLocaleString('en-US');
const plural = (count: number, one: string, many = `${one}s`) => `${n(count)} ${count === 1 ? one : many}`;

function progressLine(p: ScanProgress): string {
  if (p.phase === 'listing') return `Listing files — ${plural(p.done, 'audio file')} found so far`;
  if (p.total === 0) return 'Reading the drive…';
  const what = p.phase === 'analysis' ? 'Reading analysis' : 'Reading tags';
  const where = p.current ? ` — ${p.current}` : '';
  return `${what} ${n(Math.min(p.done + 1, p.total))} of ${n(p.total)}${where}`;
}

export function RebuildFromDriveDialog({
  root,
  readTags = defaultTagReader,
  trigger,
}: {
  root: FileSystemDirectoryHandle | null;
  /** Injectable so tests and the tag library can be swapped in. */
  readTags?: TagReader;
  /** Replaces the built-in button: it is given the function that opens the dialog. */
  trigger?: (open: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<ScanProgress | null>(null);
  const [result, setResult] = useState<{ tracks: Track[]; report: RebuildReport } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [folderPlaylists, setFolderPlaylists] = useState(false);
  const [driveName, setDriveName] = useState('');
  const abortRef = useRef<AbortController | null>(null);
  const lastPaint = useRef(0);
  const lastPhase = useRef<string>('');

  // Leaving the page or closing the window must not leave a scan reading a stick.
  useEffect(() => () => abortRef.current?.abort(), []);

  async function run() {
    if (!root) return;
    const ac = new AbortController();
    abortRef.current = ac;
    setBusy(true);
    setMessage(null);
    setResult(null);
    setProgress({ phase: 'listing', done: 0, total: 0, current: '' });
    setDriveName(root.name);
    try {
      const r = await scanDrive(root, {
        readTags,
        signal: ac.signal,
        onProgress: (p) => {
          const now = Date.now();
          // A thousand paints a second help nobody; a change of phase always shows.
          if (p.phase === lastPhase.current && now - lastPaint.current < 80 && p.done < p.total) return;
          lastPhase.current = p.phase;
          lastPaint.current = now;
          setProgress(p);
        },
      });
      setResult(r);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setMessage('Stopped. Nothing was written to the drive.');
      } else {
        setMessage(
          `The drive could not be read all the way through (${err instanceof Error ? err.message : 'unknown error'}). Nothing was written to it. Check the stick is still plugged in and try again.`,
        );
      }
    } finally {
      abortRef.current = null;
      setBusy(false);
      setProgress(null);
    }
  }

  function close() {
    abortRef.current?.abort();
    setOpen(false);
  }

  function download() {
    if (!result) return;
    const name = driveName.trim() || root?.name || 'USB';
    const xml = toRekordboxXml(
      { tracks: result.tracks, playlists: folderPlaylists ? playlistsFromFolders(result.tracks) : [] },
      { volumeName: name },
    );
    const url = URL.createObjectURL(new Blob([xml], { type: 'application/xml' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'rebuilt-rekordbox.xml';
    a.click();
    // Not at once: some browsers cancel a download whose URL is revoked before it starts.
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
        title="Rebuild a collection from the audio files on the drive"
      >
        <Hammer className="h-4 w-4" />
        <span>Rebuild from files</span>
      </Button>
  );

  const report = result?.report;

  return (
    <>
      {opener}
      {open && (
      <Modal
        labelledBy="rebuild-title"
        onClose={close}
        className="my-8 w-full max-w-lg rounded-lg border border-border bg-card p-4 shadow-xl"
      >
        <div className="mb-3 flex items-center justify-between">
          <h2 id="rebuild-title" className="flex items-center gap-2 text-base font-semibold">
            <Hammer className="h-4 w-4" />
            Rebuild from the files on the drive
          </h2>
          <Button variant="ghost" size="sm" onClick={close}>
            Close
          </Button>
        </div>

        {!result && (
          <div className="space-y-2 text-sm text-muted-foreground">
            <p>
              This reads the music files on the drive and the analysis rekordbox saved beside them, and
              builds a new collection from what it finds.
            </p>
            <p>
              <strong className="text-foreground">It brings back</strong> title, artist, album, genre, BPM,
              key and length from each file&apos;s own tags, plus cue points, hot cues, loops and beat grids.{' '}
              <strong className="text-foreground">It cannot bring back</strong> playlists, ratings or play
              counts: those only ever lived in the database.
            </p>
            <p>
              <strong className="text-foreground">Nothing is written to the drive.</strong> You get a
              rekordbox XML file to import on a computer.
            </p>
          </div>
        )}

        {!root && (
          <p className="mt-3 rounded border border-warning/30 bg-warning/10 p-2 text-xs text-muted-foreground">
            This needs the whole drive open, not single files. That works in Chrome, Edge, Firefox or Safari
            on a computer; a phone copies every file it is given, so it cannot do this. On a phone, use
            &ldquo;Recover playlists from the database files&rdquo; instead.
          </p>
        )}

        {!result && (
          <Button className="mt-3 w-full gap-2" onClick={run} disabled={!root || busy}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Hammer className="h-4 w-4" />}
            {busy ? 'Reading the drive…' : 'Rebuild from this drive'}
          </Button>
        )}

        {busy && (
          <div className="mt-3 space-y-2" role="status" aria-live="polite">
            <p className="break-all text-xs text-muted-foreground">{progress ? progressLine(progress) : 'Starting…'}</p>
            <Button variant="outline" size="sm" className="w-full" onClick={() => abortRef.current?.abort()}>
              Stop
            </Button>
          </div>
        )}

        {message && (
          <p className="mt-3 rounded border border-border bg-muted/40 p-2 text-xs text-muted-foreground" role="status">
            {message}
          </p>
        )}

        {result && report && (
          <div className="mt-1 space-y-3 text-sm">
            {report.audioFiles === 0 ? (
              <p className="rounded border border-warning/30 bg-warning/10 p-2 text-xs text-muted-foreground">
                No music files were found in the Contents folder, so there is nothing to rebuild. Nothing was
                written to the drive.
              </p>
            ) : (
              <>
                <p>
                  Read {plural(report.audioFiles, 'music file')} in {Math.max(1, Math.round(report.elapsedMs / 1000))}s.
                </p>
                <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
                  <li>
                    Tags found in <strong className="text-foreground">{n(report.withTags)}</strong> of {n(report.audioFiles)} files.
                    {report.withGuessedNames > 0 && (
                      <>
                        {' '}
                        <strong className="text-foreground">{plural(report.withGuessedNames, 'track')}</strong>{' '}
                        {report.withGuessedNames === 1 ? 'was' : 'were'} missing a title, artist or album in the tags, so that
                        part was filled in from the file and folder names. Check {report.withGuessedNames === 1 ? 'it' : 'those'}.
                      </>
                    )}
                  </li>
                  <li>
                    {plural(report.totalCues, 'cue point')} (hot cues, memory cues and loops) on{' '}
                    {plural(report.withCues, 'track')}; beat grids for {plural(report.withGrid, 'track')}.
                  </li>
                  {report.unmatchedAudio.length > 0 && (
                    <li>
                      {plural(report.unmatchedAudio.length, 'file')} had no analysis, so no cues or beat grid.
                    </li>
                  )}
                  {report.unmatchedAnalysis.length > 0 && (
                    <li>
                      {plural(report.unmatchedAnalysis.length, 'analysis folder')} {report.unmatchedAnalysis.length === 1 ? 'belongs' : 'belong'} to music that is not on the drive; left out.
                    </li>
                  )}
                  {report.collisions > 0 && (
                    <li>
                      {plural(report.collisions, 'extra analysis', 'extra analyses')} for the same music; the copy with the most cues was used.
                    </li>
                  )}
                  {report.failedReads.length > 0 && (
                    <li>
                      <strong className="text-foreground">{plural(report.failedReads.length, 'file')} could not be read</strong>;
                      they are still in the list, named from the file.
                    </li>
                  )}
                </ul>
                <p className="text-xs text-muted-foreground">
                  Not recovered: playlists, ratings and play counts.
                </p>

                {(report.unmatchedAudio.length > 0 ||
                  report.unmatchedAnalysis.length > 0 ||
                  report.failedReads.length > 0 ||
                  report.warnings.length > 0) && (
                  <details className="rounded border border-border p-2 text-xs">
                    <summary className="cursor-pointer text-muted-foreground">Show the details</summary>
                    <div className="mt-2 space-y-2">
                      {report.warnings.length > 0 && <List title="Notes" items={report.warnings} />}
                      {report.failedReads.length > 0 && (
                        <List title="Could not be read" items={report.failedReads.map((f) => `${f.path} — ${f.message}`)} />
                      )}
                      {report.unmatchedAudio.length > 0 && <List title="Music with no analysis" items={report.unmatchedAudio} />}
                      {report.unmatchedAnalysis.length > 0 && (
                        <List title="Analysis with no music" items={report.unmatchedAnalysis} />
                      )}
                    </div>
                  </details>
                )}

                <div className="flex items-center gap-2">
                  <Checkbox
                    id="rebuild-folder-playlists"
                    checked={folderPlaylists}
                    onCheckedChange={(v) => setFolderPlaylists(v === true)}
                  />
                  <Label htmlFor="rebuild-folder-playlists" className="text-sm font-normal">
                    Make one playlist per folder (Artist, then Album)
                  </Label>
                </div>

                <div className="space-y-1">
                  <Label htmlFor="rebuild-drive-name" className="text-sm">
                    Drive name
                  </Label>
                  <Input id="rebuild-drive-name" value={driveName} onChange={(e) => setDriveName(e.target.value)} />
                  <p className="text-xs text-muted-foreground">
                    This becomes the path rekordbox looks for the files under. If it is wrong, the &ldquo;Point an
                    XML at the new drive&rdquo; tool can change it later.
                  </p>
                </div>

                <Button className="w-full gap-2" onClick={download}>
                  <Download className="h-4 w-4" />
                  Download rekordbox XML
                </Button>
                <p className="text-xs text-muted-foreground">
                  Next: on a computer, open rekordbox and import it under Preferences → Advanced → Database →
                  rekordbox xml. Then export a fresh stick from rekordbox.
                </p>
              </>
            )}
            <Button variant="outline" size="sm" className="w-full" onClick={run} disabled={busy || !root}>
              Read the drive again
            </Button>
          </div>
        )}
      </Modal>
      )}
    </>
  );
}

function List({ title, items }: { title: string; items: string[] }) {
  const shown = items.slice(0, 200);
  return (
    <div>
      <p className="font-medium text-foreground">
        {title} ({n(items.length)})
      </p>
      <ul className="mt-1 max-h-40 overflow-y-auto break-all text-muted-foreground">
        {shown.map((s, i) => (
          <li key={i}>{s}</li>
        ))}
        {items.length > shown.length && <li>…and {n(items.length - shown.length)} more</li>}
      </ul>
    </div>
  );
}
