export interface Track {
  id: number;
  title: string;
  artist: string;
  album: string;
  genre: string;
  duration: number; // in seconds
  bpm: number;
  key: string;
  rating: number;
  bitrate: number;
  filePath: string;
  dateAdded: Date;
  label?: string;
  year?: number;
  /**
   * Cue points, hot cues and loops. Only present where a source carries them:
   * the analysis files on the stick, or an Engine DJ library. export.pdb itself
   * holds none, so a library read from it alone leaves this undefined.
   */
  cues?: TrackCue[];
  /** The beat grid, as the points where the tempo is (re)stated. */
  beatGrid?: TrackTempo[];
}

export interface TrackCue {
  kind: 'memory' | 'hot';
  /** 1 = A, 2 = B … Only for hot cues. */
  hotCueNumber?: number;
  /** Position in milliseconds from the start of the audio. */
  timeMs: number;
  /** Set when the cue is a loop. */
  loopEndMs?: number;
  rgb?: [number, number, number];
  comment?: string;
}

export interface TrackTempo {
  /** Where this tempo starts, in milliseconds. */
  timeMs: number;
  bpm: number;
  /** Which beat of the bar falls at `timeMs`: 1 to 4. */
  beatInBar: 1 | 2 | 3 | 4;
}

export interface Playlist {
  id: number;
  name: string;
  parentId: number | null;
  isFolder: boolean;
  children: Playlist[];
  trackIds: number[];
}

export interface RekordboxDatabase {
  tracks: Track[];
  playlists: Playlist[];
}

export interface FileEntry {
  name: string;
  path: string;
  isDirectory: boolean;
  size?: number;
  handle: FileSystemHandle;
}

export interface LibraryPresence {
  hasLegacy: boolean;
  hasPlus: boolean;
}

/** Which decks a drive will work in, and whether its two libraries agree. */
export interface DriveReport {
  compatibility: import('@/lib/library-check').CompatibilityReport;
  check: import('@/lib/library-check').DriveCheck;
  /** Only present when the drive carries both libraries and both were readable. */
  playlistComparison?: import('@/lib/library-check').PlaylistComparison;
}

export type USBStatus = 
  | { type: 'idle' }
  | { type: 'loading' }
  | {
      type: 'valid';
      database: RekordboxDatabase;
      libraries: LibraryPresence;
      drive?: DriveReport;
      /** A plain folder opened for browsing and playing. There is no rekordbox library in it. */
      filesOnly?: boolean;
    }
  | { type: 'partial'; message: string; libraries?: LibraryPresence; drive?: DriveReport }
  | { type: 'invalid'; message: string }
  | { type: 'error'; message: string };

export type ViewMode = 'library' | 'files';

export type SortColumn = 'title' | 'artist' | 'album' | 'genre' | 'duration' | 'bpm' | 'key' | 'label' | 'year';
export type SortDirection = 'asc' | 'desc';