import { useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { ArrowRightLeft, Download, FileUp } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { relocateXml, summariseLocations, type LocationSummary, type RelocateResult } from '@/lib/xml-relocate';
import { readXmlExactly, relocatedName } from '@/lib/xml-file';

/**
 * Point a rekordbox XML at a different drive.
 *
 * A collection exported on one machine lists every track by absolute path. Move
 * the music to another disk, or carry the XML from a Mac to a PC, and rekordbox
 * imports the playlists with every track missing. This rewrites the front of
 * those paths and nothing else.
 *
 * It needs no drive and no folder access, so it works in any browser, phones
 * included — which is why it lives on the landing screen rather than behind an
 * opened library.
 */

/** `trigger` replaces the built-in button: it is given the function that opens the dialog. */
export function RelocateXmlDialog({ trigger }: { trigger?: (open: () => void) => ReactNode } = {}) {
  const [open, setOpen] = useState(false);
  const titleId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState('');
  const [xml, setXml] = useState<string | null>(null);
  const [summary, setSummary] = useState<LocationSummary | null>(null);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [result, setResult] = useState<RelocateResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  function close() {
    setOpen(false);
    setXml(null);
    setSummary(null);
    setResult(null);
    setError(null);
    setFrom('');
    setTo('');
  }

  async function load(file: File) {
    setError(null);
    setResult(null);
    setXml(null);
    setSummary(null);
    setFileName(file.name);
    let text: string;
    try {
      text = await readXmlExactly(file);
    } catch {
      setError(
        'That file is not UTF-8 text, so it is not a rekordbox XML export. Nothing was changed. ' +
          'In rekordbox, use File → Export Collection in xml format and pick that file.'
      );
      return;
    }
    const found = summariseLocations(text);
    if (found.total === 0) {
      setError(
        'No track locations were found in that file. It may not be a rekordbox collection XML. Nothing was changed.'
      );
      return;
    }
    setXml(text);
    setSummary(found);
    setFrom(found.roots[0]?.root ?? '');
  }

  function run() {
    if (xml === null) return;
    setResult(relocateXml(xml, from, to));
  }

  function download() {
    if (!result) return;
    const url = URL.createObjectURL(new Blob([result.xml], { type: 'application/xml' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = relocatedName(fileName || 'rekordbox.xml');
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
      <Button variant="ghost" size="sm" className="w-full gap-2 text-xs text-muted-foreground" onClick={() => setOpen(true)}>
        <ArrowRightLeft className="h-4 w-4" />
        Moved your music? Point a rekordbox XML at the new drive
      </Button>
  );

  const field =
    'h-10 w-full rounded-md border border-border bg-background px-3 font-mono text-sm text-foreground';

  return (
    <>
      {opener}
      {open && (
      <Modal labelledBy={titleId} onClose={close} className="my-8 w-full max-w-lg space-y-4 rounded-lg border border-border bg-card p-4 text-left shadow-xl">
        <div className="flex items-center justify-between">
          <h2 id={titleId} className="flex items-center gap-2 text-base font-semibold text-foreground">
            <ArrowRightLeft className="h-4 w-4" />
            Point an XML at another drive
          </h2>
          <Button variant="ghost" size="sm" onClick={close}>
            Close
          </Button>
        </div>

        <p className="text-sm text-muted-foreground">
          For a rekordbox collection XML whose tracks import as missing because the music now lives
          somewhere else. You get a new file to download.{' '}
          <strong className="text-foreground">Your original is not changed</strong>, and nothing is
          uploaded.
        </p>

        <input
          ref={inputRef}
          type="file"
          accept=".xml,text/xml,application/xml"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void load(file);
          }}
        />
        <Button variant={xml === null ? 'default' : 'outline'} className="w-full gap-2" onClick={() => inputRef.current?.click()}>
          <FileUp className="h-4 w-4" />
          {xml === null ? 'Choose the XML file' : `${fileName} — choose another`}
        </Button>

        {error && (
          <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm text-foreground">
            {error}
          </p>
        )}

        {summary && (
          <>
            <div className="space-y-2">
              <p className="text-sm text-foreground">
                {summary.total.toLocaleString()} tracks. Their files are listed under:
              </p>
              <ul className="space-y-1">
                {summary.roots.map(({ root, count }) => (
                  <li key={root}>
                    <button
                      type="button"
                      onClick={() => {
                        setFrom(root);
                        setResult(null);
                      }}
                      aria-pressed={from === root}
                      className={`flex w-full items-center justify-between gap-3 rounded-md border px-3 py-2 text-left text-sm ${
                        from === root ? 'border-primary bg-primary/10' : 'border-border hover:bg-accent'
                      }`}
                    >
                      <code className="min-w-0 break-all font-mono text-xs">{root}</code>
                      <span className="shrink-0 text-xs text-muted-foreground">{count.toLocaleString()}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>

            <label className="block space-y-1 text-sm text-foreground">
              <span>Paths that start with</span>
              <input
                className={field}
                value={from}
                spellCheck={false}
                autoCapitalize="off"
                autoCorrect="off"
                onChange={(e) => {
                  setFrom(e.target.value);
                  setResult(null);
                }}
              />
              <span className="block text-xs text-muted-foreground">
                Add folders to narrow it, for example <code className="font-mono">D:/Music/</code>.
              </span>
            </label>

            <label className="block space-y-1 text-sm text-foreground">
              <span>Should start with this instead</span>
              <input
                className={field}
                value={to}
                placeholder="E:/   or   /Volumes/NEWDRIVE/"
                spellCheck={false}
                autoCapitalize="off"
                autoCorrect="off"
                onChange={(e) => {
                  setTo(e.target.value);
                  setResult(null);
                }}
              />
              <span className="block text-xs text-muted-foreground">
                Windows drives look like <code className="font-mono">E:/</code>. On a Mac an external
                drive is <code className="font-mono">/Volumes/ITS NAME/</code>.
              </span>
            </label>

            <Button className="w-full" disabled={!from.trim() || !to.trim()} onClick={run}>
              Make the new file
            </Button>
          </>
        )}

        {result && (
          <div className="space-y-3 rounded-md border border-border p-3">
            {result.changed > 0 ? (
              <>
                <p className="text-sm text-foreground">
                  {result.changed.toLocaleString()} track{result.changed === 1 ? '' : 's'} now point
                  {result.changed === 1 ? 's' : ''} at the new location.
                  {result.unchanged > 0 &&
                    ` ${result.unchanged.toLocaleString()} did not start with that path and ${
                      result.unchanged === 1 ? 'was left exactly as it was' : 'were left exactly as they were'
                    }.`}
                </p>
                <Button className="w-full gap-2" onClick={download}>
                  <Download className="h-4 w-4" />
                  Download {relocatedName(fileName || 'rekordbox.xml')}
                </Button>
                <p className="text-xs text-muted-foreground">
                  Import it in rekordbox under Preferences → Advanced → Database → rekordbox xml.
                  Everything else in the file is byte-for-byte what you gave it.
                </p>
              </>
            ) : (
              <p role="alert" className="text-sm text-foreground">
                No track starts with <code className="font-mono">{from}</code>, so there is nothing
                to change. Pick one of the locations listed above — capitals matter everywhere
                except the drive letter.
              </p>
            )}
          </div>
        )}
      </Modal>
      )}
    </>
  );
}
