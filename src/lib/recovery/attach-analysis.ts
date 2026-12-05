import type { AnlzFile } from '@/lib/anlz';
import type { RekordboxDatabase, Track } from '@/types/rekordbox';
import {
  CONCURRENCY,
  cuesToTrackCues,
  findUsbAnlz,
  gridToTempos,
  normalisePath,
  pool,
  readAnlzEntry,
  walkAnlzTree,
} from './anlz-files';

/**
 * Give a recovered library the cue points and beat grids that export.pdb and
 * OneLibrary never carried.
 *
 * On a rekordbox stick those live in PIONEER/USBANLZ, one folder per track, each
 * file stamped with the path of its audio file. A drive whose database is
 * damaged usually still has them, so a recovery that ignores the folder throws
 * away the thing a DJ spent the most hours on. Matching is by that stamped path
 * against `Track.filePath`.
 *
 * Read-only, and it must never be the reason recovery fails: nothing here
 * throws, and on any trouble the library comes back as it went in.
 *
 * Not done: export.pdb track rows also carry an `analyze_path` string that names
 * the ANLZ folder directly. `Track` does not carry it and the parser does not
 * read it, and this change was not to touch either, so only the PPTH is used.
 */

export interface AttachReport {
  /** Analysis folders (a .DAT and/or .EXT) read successfully. */
  analysisFiles: number;
  /** Tracks whose path an analysis file claimed. */
  matched: number;
  tracksGivenCues: number;
  tracksGivenGrid: number;
  cuesAttached: number;
  /** Matched tracks that already had cues from their source; those were left alone. */
  keptOwnCues: number;
  /** Analysis files whose audio path no track has (or that carry no path). */
  unmatchedAnalysis: number;
  /** Tracks no analysis file claims. */
  unmatchedTracks: number;
  /** Analysis folders that could not be read or parsed. */
  failedReads: number;
  notes: string[];
}

export interface AttachProgress {
  done: number;
  total: number;
}

export interface AttachOptions {
  signal?: AbortSignal;
  onProgress?: (p: AttachProgress) => void;
}

export function emptyAttachReport(): AttachReport {
  return {
    analysisFiles: 0,
    matched: 0,
    tracksGivenCues: 0,
    tracksGivenGrid: 0,
    cuesAttached: 0,
    keptOwnCues: 0,
    unmatchedAnalysis: 0,
    unmatchedTracks: 0,
    failedReads: 0,
    notes: [],
  };
}

interface Hit {
  dir: string;
  parsed: AnlzFile;
  datBytes: number;
}

export async function attachAnalysis(
  root: FileSystemDirectoryHandle,
  db: RekordboxDatabase,
  opts: AttachOptions = {}
): Promise<{ db: RekordboxDatabase; report: AttachReport }> {
  const report = emptyAttachReport();
  report.unmatchedTracks = db.tracks.length;
  try {
    const found = await findUsbAnlz(root);
    if (!found) {
      report.notes.push('There is no PIONEER/USBANLZ folder on this drive, so there are no analysis files to read.');
      return { db, report };
    }
    const walked = await walkAnlzTree(found.dir, found.path, opts.signal);
    if (walked.hitLimit) report.notes.push('The analysis folder is larger than this tool will walk; some files were left out.');

    // One claim per audio path. When two folders name the same file, keep the one
    // with more cues, then the larger .DAT, then the earlier folder name, so the
    // answer does not depend on which read finished first (same rule as rebuild.ts).
    const claims = new Map<string, Hit>();
    let pathless = 0;
    let done = 0;
    const total = walked.entries.length;
    opts.onProgress?.({ done: 0, total });
    await pool(walked.entries, CONCURRENCY, opts.signal, async (entry) => {
      try {
        const read = await readAnlzEntry(entry);
        report.analysisFiles++;
        if (read.warnings.length) report.notes.push(...read.warnings);
        if (!read.merged.path) {
          pathless++;
          return;
        }
        const key = normalisePath(read.merged.path);
        const hit: Hit = { dir: entry.dir, parsed: read.merged, datBytes: read.datBytes };
        const prior = claims.get(key);
        const better =
          !prior ||
          (hit.parsed.cues.length !== prior.parsed.cues.length
            ? hit.parsed.cues.length > prior.parsed.cues.length
            : hit.datBytes !== prior.datBytes
              ? hit.datBytes > prior.datBytes
              : hit.dir < prior.dir);
        if (better) claims.set(key, hit);
      } catch {
        report.failedReads++;
      } finally {
        done++;
        opts.onProgress?.({ done, total });
      }
    });

    if (opts.signal?.aborted) {
      // Half an attachment would be a library whose cues depend on read order.
      report.notes.push('Stopped before all analysis files were read; no cue points were added.');
      return { db, report: { ...emptyAttachReport(), notes: report.notes, analysisFiles: report.analysisFiles, failedReads: report.failedReads, unmatchedTracks: db.tracks.length } };
    }
    if (report.failedReads > 0) {
      report.notes.push(`${report.failedReads} analysis file${report.failedReads === 1 ? '' : 's'} could not be read and ${report.failedReads === 1 ? 'was' : 'were'} skipped.`);
    }

    const used = new Set<string>();
    let matched = 0;
    const tracks: Track[] = db.tracks.map((t) => {
      const key = normalisePath(t.filePath ?? '');
      const hit = claims.get(key);
      if (!hit) return t;
      used.add(key);
      matched++;
      let out = t;
      const hasOwnCues = !!t.cues && t.cues.length > 0;
      const cues = hit.parsed.cues.length ? cuesToTrackCues(hit.parsed.cues) : [];
      if (hasOwnCues) {
        // Never merge two cue sets: two timelines for one track is worse than one.
        if (cues.length) report.keptOwnCues++;
      } else if (cues.length) {
        out = { ...out, cues };
        report.tracksGivenCues++;
        report.cuesAttached += cues.length;
      }
      if (!(t.beatGrid && t.beatGrid.length > 0)) {
        const grid = gridToTempos(hit.parsed.beatGrid);
        if (grid.length) {
          out = { ...out, beatGrid: grid };
          report.tracksGivenGrid++;
        }
      }
      return out;
    });

    report.matched = matched;
    report.unmatchedTracks = db.tracks.length - matched;
    report.unmatchedAnalysis = pathless + [...claims.keys()].filter((k) => !used.has(k)).length;
    return { db: { ...db, tracks }, report };
  } catch (e) {
    // Abort during the walk, or anything unforeseen: the library goes back as it came.
    const aborted = e instanceof DOMException && e.name === 'AbortError';
    return {
      db,
      report: {
        ...emptyAttachReport(),
        unmatchedTracks: db.tracks.length,
        notes: [aborted ? 'Stopped before the analysis files were read; no cue points were added.' : 'The analysis files could not be read, so no cue points were added.'],
      },
    };
  }
}
