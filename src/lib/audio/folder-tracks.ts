import { PLAYABLE_EXTENSIONS, extensionOf } from './formats';
import type { FileEntry, Track } from '@/types/rekordbox';

/**
 * Turn the audio files of a folder into something the player can queue.
 *
 * The player was written around library tracks, which it finds by walking a
 * path down from the drive root. A file in the browser has exactly that — the
 * folders that were opened to reach it — so it is given a track built from its
 * path and name, and everything else (two engines, seeking, next/previous,
 * honest error messages) works without a second player.
 *
 * Nothing here needs rekordbox. That is the point: any folder of music plays.
 */

export function isAudioFileName(name: string): boolean {
  return PLAYABLE_EXTENSIONS.has(extensionOf(name));
}

/**
 * `path` is the breadcrumb, starting with the opened folder's own name. That
 * first segment is the root itself, not a child of it, so it is dropped.
 */
export function tracksFromFolder(entries: FileEntry[], path: string[]): Track[] {
  const folders = path.slice(1);
  const tracks: Track[] = [];
  for (const entry of entries) {
    if (entry.isDirectory || !isAudioFileName(entry.name)) continue;
    tracks.push({
      // Negative, so a file can never be mistaken for a library track that
      // happens to share a number with its position in the folder.
      id: -(tracks.length + 1),
      title: entry.name,
      artist: '',
      album: folders[folders.length - 1] ?? '',
      genre: '',
      duration: 0,
      bpm: 0,
      key: '',
      rating: 0,
      bitrate: 0,
      filePath: '/' + [...folders, entry.name].join('/'),
      dateAdded: new Date(0),
    });
  }
  return tracks;
}
