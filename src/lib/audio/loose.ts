/**
 * Audio files handed over one by one, for browsers that cannot open a folder.
 *
 * On an iPhone the only thing the app can be given is individual files, so the
 * library is known (from export.pdb) but the audio is not reachable through it.
 * The database still says where each track lives, though, and the last segment
 * of that path is the file's name — which is all a picked `File` carries. So
 * tracks are matched to picked files by name alone.
 *
 * Names are compared NFC-normalised and case-folded. macOS writes decomposed
 * (NFD) names to a FAT stick and rekordbox stores them composed; FAT and exFAT
 * are case-insensitive. Without both, an accented title silently never matches.
 */

export type LooseAudio = ReadonlyMap<string, File>;

export function looseKey(pathOrName: string): string {
  const name = pathOrName.split(/[\\/]/).pop() ?? '';
  return name.normalize('NFC').toLowerCase();
}

/** A new map with `files` added. Later picks replace earlier ones of the same name. */
export function addLooseFiles(existing: LooseAudio, files: ArrayLike<File>): LooseAudio {
  const next = new Map(existing);
  for (let i = 0; i < files.length; i++) {
    const key = looseKey(files[i].name);
    if (key) next.set(key, files[i]);
  }
  return next;
}

export function findLoose(loose: LooseAudio | undefined, filePath: string): File | null {
  return loose?.get(looseKey(filePath)) ?? null;
}

/** What to tell the picker to offer. Extensions as well as the MIME wildcard: iOS greys out AIFF under `audio/*` alone. */
export const AUDIO_ACCEPT = 'audio/*,.mp3,.m4a,.aac,.wav,.aif,.aiff,.flac,.alac,.ogg';
