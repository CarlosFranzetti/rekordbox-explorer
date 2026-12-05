/**
 * Input and output shapes of the whole-file `export.pdb` builder.
 *
 * The input is the app's own `RekordboxDatabase`. A recovered library often knows
 * more than the viewer shows (where the analysis file is, the sample rate, a
 * comment), so each track may carry the optional fields below. Anything absent is
 * written the way the real export in `src/test/fixtures/real/` leaves a field it
 * has no value for — never guessed.
 */

import type { Playlist, RekordboxDatabase, Track } from '@/types/rekordbox';

export interface BuildTrack extends Track {
  /** `/PIONEER/USBANLZ/Pxxx/xxxxxxxx/ANLZ0000.DAT`, as the source library had it. Never derived. */
  analyzePath?: string;
  /** `YYYY-MM-DD`, as rekordbox writes it. */
  analyzeDate?: string;
  /** `YYYY-MM-DD`. */
  releaseDate?: string;
  mixName?: string;
  comment?: string;
  /** Id of a row in `BuildLibrary.artwork`. An id with no such row is written as 0. */
  artworkId?: number;
  sampleRate?: number;
  sampleDepth?: number;
  fileSize?: number;
  trackNumber?: number;
  discNumber?: number;
  playCount?: number;
  /** 0 none, 1 pink … 8 purple (the eight fixed rows of the colours table). */
  colorId?: number;
  composer?: string;
  remixer?: string;
  originalArtist?: string;
  albumArtist?: string;
}

export interface BuildArtwork {
  id: number;
  /** `/PIONEER/Artwork/…`, as the source library had it. */
  path: string;
}

export interface BuildLibrary extends RekordboxDatabase {
  tracks: BuildTrack[];
  playlists: Playlist[];
  artwork?: BuildArtwork[];
}

export interface BuildReport {
  ok: boolean;
  /** Why nothing was produced. Empty when `ok`. */
  reasons: string[];
  /** What the builder changed in the input to make it writable (an id reassigned, an entry dropped). */
  repairs: string[];
  /** Facts about the file, for a details line. */
  notes: string[];
  stats: {
    tracks: number;
    playlists: number;
    entries: number;
    pages: number;
    bytes: number;
  };
}

export interface BuildResult {
  /** Present only when `report.ok`. */
  bytes?: Uint8Array;
  report: BuildReport;
}

export interface VerifyResult {
  ok: boolean;
  problems: string[];
}
