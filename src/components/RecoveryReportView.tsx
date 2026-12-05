import { AlertTriangle, CheckCircle2, Download, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { AttachReport, RecoveryReport, RecoverySource } from '@/lib/recovery';

/**
 * The result of a recovery run: summary, the download, what to do next, and the
 * health of every library that was looked at. Shared by the whole-drive dialog and
 * the pick-the-files dialog so a DJ sees the same words either way.
 */

const HEALTH_LABEL: Record<string, string> = {
  ok: 'Complete',
  damaged: 'Damaged',
  truncated: 'Incomplete',
  unwritten: 'Never written',
  unreadable: 'Unreadable',
};

function SourceRow({ source }: { source: RecoverySource }) {
  const good = (source.playlistCount ?? 0) > 0 || (source.trackCount ?? 0) > 0;
  const pct = Math.round(source.assessment.completeness * 100);

  return (
    <div className="rounded border border-border p-3">
      <div className="flex items-start gap-2">
        {good ? (
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-green-500" />
        ) : (
          <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
        )}
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-foreground">{source.label}</p>
          <p className="font-mono text-xs text-muted-foreground">{source.path}</p>

          <p className="mt-1 text-xs text-muted-foreground">
            <span className="font-medium">
              {HEALTH_LABEL[source.assessment.health] ?? source.assessment.health}
            </span>
            {source.assessment.pagesExpected > 0 && (
              <> · {pct}% present ({source.assessment.pagesPresent}/{source.assessment.pagesExpected} pages)</>
            )}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">{source.assessment.summary}</p>

          {good && (
            <p className="mt-1 text-xs text-foreground">
              Readable: <strong>{source.trackCount}</strong> tracks,{' '}
              <strong>{source.playlistCount}</strong> playlists
            </p>
          )}
          {source.error && (
            <p className="mt-1 text-xs text-destructive">Could not read: {source.error}</p>
          )}
          {source.sidecarNotes.map((n) => (
            <p key={n} className="mt-1 text-xs text-warning">
              {n}
            </p>
          ))}
        </div>
      </div>
    </div>
  );
}

function analysisLine(a: AttachReport): string {
  const n = (x: number, one: string, many: string) => `${x.toLocaleString()} ${x === 1 ? one : many}`;
  if (a.analysisFiles === 0) return 'The analysis folder on the drive had no readable files, so no cue points were added.';
  let line = `Analysis files on the drive: ${n(a.analysisFiles, 'file', 'files')} read, ${n(a.matched, 'track', 'tracks')} matched; ${n(a.cuesAttached, 'cue point', 'cue points')} and ${n(a.tracksGivenGrid, 'beat grid', 'beat grids')} added.`;
  if (a.keptOwnCues > 0) line += ` ${n(a.keptOwnCues, 'track kept', 'tracks kept')} the cue points its own library had.`;
  if (a.failedReads > 0) line += ` ${n(a.failedReads, 'file', 'files')} could not be read.`;
  return line;
}

export function RecoveryReportView({
  report,
  onDownload,
  children,
}: {
  report: RecoveryReport;
  onDownload: () => void;
  /** Extra controls shown just above the download button (e.g. the drive name). */
  children?: React.ReactNode;
}) {
  return (
    <div className="mt-4 space-y-3">
      <div
        className={`rounded border p-3 ${
          report.recovered ? 'border-green-500/30 bg-green-500/10' : 'border-warning/30 bg-warning/10'
        }`}
      >
        <p className="text-sm font-medium text-foreground">{report.summary}</p>
      </div>

      {report.analysis && <p className="text-xs text-muted-foreground">{analysisLine(report.analysis)}</p>}

      {report.xml && children}

      {report.xml && (
        // Wraps rather than overflowing: the label is wider than a phone screen.
        <Button className="h-auto min-h-10 w-full gap-2 whitespace-normal py-2" onClick={onDownload}>
          <Download className="h-4 w-4" />
          Download recovered playlists (rekordbox XML)
        </Button>
      )}

      {report.advice.length > 0 && (
        <ol className="list-decimal space-y-1.5 pl-5 text-xs text-muted-foreground">
          {report.advice.map((a) => (
            <li key={a}>{a}</li>
          ))}
        </ol>
      )}

      <div className="space-y-2">
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Libraries found</p>
        {report.sources.length === 0 && (
          <p className="text-xs text-muted-foreground">No library files found on this drive.</p>
        )}
        {report.sources.map((s) => (
          <SourceRow key={s.path} source={s} />
        ))}
      </div>

      <div className="flex items-start gap-2 rounded border border-border p-2">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
        <p className="text-xs text-muted-foreground">
          If nothing here recovered your playlists, stop using the drive and take a full disk image
          before anything else. Deleted data often still exists in unallocated space, and every write
          risks landing on top of it.
        </p>
      </div>
    </div>
  );
}
