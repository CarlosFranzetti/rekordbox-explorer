/**
 * Emit a rekordbox XML from a recovered library.
 *
 * This is deliberately the *only* thing recovery produces. It would be possible
 * to synthesise an `export.pdb` directly, and tempting, because it looks like a
 * one-step fix. It is not one:
 *
 * - A from-scratch PDB means writing the track, artist, album, genre, key and
 *   playlist tables with every DeviceSQL string offset correct.
 * - There is no way to validate the result short of a CDJ. "It parses in our
 *   own reader" is not "a player accepts it in a booth."
 *
 * rekordbox XML is the format AlphaTheta document and support
 * (https://cdn.rekordbox.com/files/20200410160904/xml_format_list.pdf). Importing
 * it rebuilds the playlists, and rekordbox then writes the device databases
 * itself when the DJ exports to a drive.
 *
 * What is and is not known about analysis data (waveforms, beat grids, cues):
 *
 * - NOT verified: that rekordbox reuses the analysis (`ANLZ*.DAT/EXT`) files on
 *   the drive after an XML import. Nothing in the XML points at those files, and
 *   no one working on this has been able to import into rekordbox to see. Do not
 *   promise a DJ that tracks will not be re-analysed.
 * - Documented: the XML can carry a beat grid (`TEMPO`) and cue points / loops
 *   (`POSITION_MARK`) per track. That is the only analysis data this file can
 *   preserve, and it is written only when the source library supplied it
 *   (`Track.cues` / `Track.beatGrid`). Without them a track imports with no cues
 *   and no grid. Output is UNVERIFIED against rekordbox itself.
 */

import type { RekordboxDatabase, Playlist, Track, TrackCue, TrackTempo } from '@/types/rekordbox';

/**
 * XML 1.0 cannot represent most control characters at all - not even escaped -
 * so they are stripped rather than encoded. Matching them is the entire point
 * here, hence the disabled rule.
 */
// eslint-disable-next-line no-control-regex
const ILLEGAL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g;

function esc(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
    .replace(ILLEGAL, '');
}

function kindOf(path: string): string {
  const ext = (path.split('.').pop() ?? '').toLowerCase();
  switch (ext) {
    case 'mp3':
      return 'MP3 File';
    case 'aif':
    case 'aiff':
      return 'AIFF File';
    case 'wav':
      return 'WAV File';
    case 'flac':
      return 'FLAC File';
    case 'm4a':
      return 'M4A File';
    default:
      return 'Unknown';
  }
}

/**
 * rekordbox wants an absolute `file://localhost/...` URL, so the drive's mount
 * point has to be supplied. Getting it wrong means every track imports as
 * missing — recoverable by relocating in rekordbox, but worth getting right.
 */
function location(volumeName: string, filePath: string): string {
  const rel = filePath.replace(/^\/+/, '');
  const encoded = rel.split('/').map(encodeURIComponent).join('/');
  return `file://localhost/Volumes/${encodeURIComponent(volumeName)}/${encoded}`;
}

/**
 * Normalise a star rating to the encoding rekordbox XML uses: 0, 51, 102, 153,
 * 204, 255 for zero to five stars.
 *
 * The three sources recovery reads disagree. `export.pdb` stores the byte
 * encoding already, while OneLibrary and Engine DJ both store a plain 0-5 count
 * (`onelibrary/reader.ts` says so explicitly). Written through unchanged, a
 * five-star track recovered from Engine reached the XML as `Rating="5"`, which
 * rekordbox reads as zero stars — and Engine is the source that recovered the
 * drive this feature was built for, so that was the common case, not the edge
 * case.
 *
 * The two encodings are distinguishable because they only ever overlap at zero:
 * the byte form produces nothing between 1 and 50, so anything at 5 or below is
 * a star count. That makes this safe without knowing which source a track came
 * from, and a no-op for a library read from `export.pdb`.
 */
function ratingAttribute(rating: number | undefined): number {
  const value = rating || 0;
  if (value <= 0) return 0;
  // Rounded because a damaged or averaged source can hand us a fraction, and a
  // non-integer attribute is not something rekordbox will read back.
  if (value <= 5) return Math.round(value) * 51;
  return Math.min(255, Math.round(value));
}

/**
 * A tempo change smaller than this many BPM is float noise, not a tempo change.
 * Output carries two decimals, so half a hundredth is the finest step that can
 * even be written.
 */
const BPM_EPSILON = 0.005;

/**
 * Reduce a beat grid to the points where the tempo actually changes.
 *
 * Sources hand us a point per beat (thousands at a constant tempo), but rekordbox
 * `TEMPO` elements are tempo *changes*: "More than two TEMPO can exist for each
 * track" (pyrekordbox XML docs). The first valid entry is always kept, with the
 * `beatInBar` it came with, and an entry is kept again only when its BPM differs
 * from the last kept one by at least {@link BPM_EPSILON}. Entries with a
 * non-finite or negative time, or a non-positive BPM, are skipped.
 */
export function compressBeatGrid(grid: readonly TrackTempo[]): TrackTempo[] {
  const kept: TrackTempo[] = [];
  for (const g of grid) {
    if (!g || !Number.isFinite(g.timeMs) || g.timeMs < 0) continue;
    if (!Number.isFinite(g.bpm) || g.bpm <= 0) continue;
    const last = kept[kept.length - 1];
    if (!last || Math.abs(g.bpm - last.bpm) >= BPM_EPSILON) kept.push(g);
  }
  return kept;
}

/** What `toRekordboxXmlWithReport` wrote, and what it had to leave out. */
export interface XmlCueReport {
  /** Cue and loop `POSITION_MARK`s written (loops are counted in `loopsWritten` too). */
  marksWritten: number;
  loopsWritten: number;
  /** Tracks that got at least one `TEMPO`. */
  gridsWritten: number;
  tempoPointsWritten: number;
  /** Cues or grid entries left out: NaN/negative time, beyond the track, bad hot cue number. */
  dropped: number;
  /** Loop ends pulled back to the track end, or loops turned into plain cues. */
  clamped: number;
}

const seconds = (ms: number): string => (ms / 1000).toFixed(3);

/**
 * Hot cue slots written. The XML spec documents only A-C (Num 0-2):
 * https://pyrekordbox.readthedocs.io/en/latest/formats/xml.html ("Hot Cue: A=0,
 * B=1, C=2; Memory Cue: -1"). Real exports show Num="3" too (an Engine DJ
 * community post quoting a rekordbox XML: https://community.enginedj.com/t/rekordbox-import-hotcue-offset/46395/).
 * NOTHING found confirms Num above 3. rekordbox has eight hot cue slots (A-H), so
 * 0-7 are written and anything higher is dropped and counted rather than guessed.
 */
const MAX_HOT_NUM = 7;

/** A cue may sit this far past the stated length: `TotalTime` is whole seconds. */
const DURATION_SLACK_S = 1;

function markLines(t: Track, report: XmlCueReport): string[] {
  const limitMs =
    t.duration && t.duration > 0 && Number.isFinite(t.duration)
      ? (t.duration + DURATION_SLACK_S) * 1000
      : Infinity;
  const marks: { ms: number; line: string }[] = [];

  for (const c of t.cues ?? ([] as TrackCue[])) {
    if (!c || !Number.isFinite(c.timeMs) || c.timeMs < 0 || c.timeMs > limitMs) {
      report.dropped++;
      continue;
    }
    let num = -1;
    if (c.kind === 'hot') {
      const n = (c.hotCueNumber ?? 0) - 1;
      if (!Number.isInteger(n) || n < 0 || n > MAX_HOT_NUM) {
        report.dropped++;
        continue;
      }
      num = n;
    }
    let end: number | undefined;
    if (c.loopEndMs !== undefined) {
      if (Number.isFinite(c.loopEndMs)) {
        const e = Math.min(c.loopEndMs, limitMs);
        if (e > c.timeMs) end = e;
      }
      if (end === undefined || end !== c.loopEndMs) report.clamped++;
    }
    // Red/Green/Blue: only seen on hot cues of Type 0 in real exports
    // (the Engine DJ community post above: Num 0-3 carry them, the memory cue
    // does not). The official format list does not mention them, so they are
    // written only there, and only when the cue has a colour.
    const byte = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
    const colour =
      c.kind === 'hot' && end === undefined && c.rgb && c.rgb.every((v) => Number.isFinite(v))
        ? ` Red="${byte(c.rgb[0])}" Green="${byte(c.rgb[1])}" Blue="${byte(c.rgb[2])}"`
        : '';
    const line =
      `      <POSITION_MARK Name="${esc(c.comment)}" Type="${end === undefined ? 0 : 4}"` +
      ` Start="${seconds(c.timeMs)}"${end === undefined ? '' : ` End="${seconds(end)}"`}` +
      ` Num="${num}"${colour}/>`;
    marks.push({ ms: c.timeMs, line });
    report.marksWritten++;
    if (end !== undefined) report.loopsWritten++;
  }
  marks.sort((a, b) => a.ms - b.ms);
  return marks.map((m) => m.line);
}

function tempoLines(t: Track, report: XmlCueReport): string[] {
  const grid = t.beatGrid ?? [];
  const kept = compressBeatGrid(grid);
  report.dropped += countInvalid(grid);
  if (kept.length > 0) {
    report.gridsWritten++;
    report.tempoPointsWritten += kept.length;
  }
  return kept.map(
    (g) =>
      `      <TEMPO Inizio="${seconds(g.timeMs)}" Bpm="${g.bpm.toFixed(2)}"` +
      ` Metro="4/4" Battito="${g.beatInBar}"/>`,
  );
}

/** Entries `compressBeatGrid` skips as unusable, as opposed to merging as redundant. */
function countInvalid(grid: readonly TrackTempo[]): number {
  let n = 0;
  for (const g of grid) {
    if (!g || !Number.isFinite(g.timeMs) || g.timeMs < 0 || !Number.isFinite(g.bpm) || g.bpm <= 0) n++;
  }
  return n;
}

function trackElement(t: Track, volumeName: string, report: XmlCueReport): string {
  const open =
    `    <TRACK TrackID="${t.id}" Name="${esc(t.title)}" Artist="${esc(t.artist)}"` +
    ` Album="${esc(t.album)}" Genre="${esc(t.genre)}" Kind="${kindOf(t.filePath)}"` +
    ` TotalTime="${Math.round(t.duration || 0)}"` +
    ` AverageBpm="${t.bpm ? t.bpm.toFixed(2) : ''}"` +
    ` Year="${t.year ?? ''}" Rating="${ratingAttribute(t.rating)}"` +
    ` Location="${location(volumeName, t.filePath)}"`;
  const children = [...tempoLines(t, report), ...markLines(t, report)];
  // Tracks with nothing to carry keep the original self-closing form exactly.
  if (children.length === 0) return `${open}/>`;
  return `${open}>\n${children.join('\n')}\n    </TRACK>`;
}

function playlistNodes(pl: Playlist, indent: number, out: string[]): void {
  const pad = ' '.repeat(indent);
  const own = pl.trackIds;

  if (pl.children.length > 0) {
    // rekordbox models a folder and a playlist as different node types, and a
    // folder cannot hold tracks. Engine allows both, so a node with children
    // *and* tracks gets its tracks as a same-named playlist inside the folder
    // rather than losing them.
    const count = pl.children.length + (own.length > 0 ? 1 : 0);
    out.push(`${pad}<NODE Name="${esc(pl.name)}" Type="0" Count="${count}">`);
    for (const child of pl.children) playlistNodes(child, indent + 2, out);
    if (own.length > 0) {
      out.push(`${pad}  <NODE Name="${esc(pl.name)}" Type="1" KeyType="0" Entries="${own.length}">`);
      for (const id of own) out.push(`${pad}    <TRACK Key="${id}"/>`);
      out.push(`${pad}  </NODE>`);
    }
    out.push(`${pad}</NODE>`);
    return;
  }

  out.push(`${pad}<NODE Name="${esc(pl.name)}" Type="1" KeyType="0" Entries="${own.length}">`);
  for (const id of own) out.push(`${pad}  <TRACK Key="${id}"/>`);
  out.push(`${pad}</NODE>`);
}

export interface XmlOptions {
  /** The drive's volume name, e.g. `LOS02`, used to build absolute paths. */
  volumeName: string;
}

/** Serialise a library as a rekordbox XML document. */
export function toRekordboxXml(db: RekordboxDatabase, opts: XmlOptions): string {
  return toRekordboxXmlWithReport(db, opts).xml;
}

/** As {@link toRekordboxXml}, also reporting how many cues and grids were written or dropped. */
export function toRekordboxXmlWithReport(
  db: RekordboxDatabase,
  opts: XmlOptions,
): { xml: string; report: XmlCueReport } {
  const report: XmlCueReport = {
    marksWritten: 0,
    loopsWritten: 0,
    gridsWritten: 0,
    tempoPointsWritten: 0,
    dropped: 0,
    clamped: 0,
  };
  const out: string[] = [];
  out.push('<?xml version="1.0" encoding="UTF-8"?>');
  out.push('<DJ_PLAYLISTS Version="1.0.0">');
  out.push('  <PRODUCT Name="rekordbox" Version="6.0.0" Company="AlphaTheta"/>');
  out.push(`  <COLLECTION Entries="${db.tracks.length}">`);
  for (const t of db.tracks) out.push(trackElement(t, opts.volumeName, report));
  out.push('  </COLLECTION>');
  out.push('  <PLAYLISTS>');
  out.push(`    <NODE Type="0" Name="ROOT" Count="${db.playlists.length}">`);
  for (const pl of db.playlists) playlistNodes(pl, 6, out);
  out.push('    </NODE>');
  out.push('  </PLAYLISTS>');
  out.push('</DJ_PLAYLISTS>');
  return { xml: out.join('\n') + '\n', report };
}

/** Count the track references a document will contain, for reporting. */
export function countEntries(playlists: Playlist[]): number {
  let total = 0;
  const walk = (list: Playlist[]) => {
    for (const pl of list) {
      total += pl.trackIds.length;
      walk(pl.children);
    }
  };
  walk(playlists);
  return total;
}
