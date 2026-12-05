export type TagFormat = 'mp3' | 'aiff' | 'wav' | 'flac' | 'm4a' | 'ogg' | 'unknown';

export interface TrackTags {
  format: TagFormat;
  title?: string;
  artist?: string;
  album?: string;
  genre?: string;
  year?: number;
  bpm?: number;
  key?: string;
  trackNumber?: number;
  comment?: string;
  label?: string;
  durationSeconds?: number;
  sampleRate?: number;
  channels?: number;
  bitsPerSample?: number;
  bitrateKbps?: number;
  /**
   * The audio codec when the container alone does not say: `alac` (Apple
   * Lossless) or `aac` in an M4A, `vorbis`/`opus` in an Ogg, the AIFF-C
   * compression id otherwise. Lets the UI say "Apple Lossless" rather than
   * guess from the extension.
   */
  codec?: string;
  /** Bytes actually fetched from the blob, to prove the file was not read whole. */
  bytesRead: number;
  warnings: string[];
}

/** The descriptive and technical fields a format reader can fill in. */
export type Fields = Omit<TrackTags, 'format' | 'bytesRead' | 'warnings'>;
