import { assessPdb, type Assessment } from '@/lib/recovery';

/**
 * Say what is wrong with a library that opened badly.
 *
 * The parser is forgiving on purpose: it reads whatever rows survive and never
 * throws. The cost of that was a damaged export.pdb "loading successfully" as
 * an empty library, under a toast that said so — telling a DJ with a broken
 * stick that everything was fine and they simply had no music.
 *
 * So after a load, the file is assessed, and if it is damaged the person is
 * told: what happened, that the music itself is untouched, and what to do.
 */

export interface LibraryDamage {
  assessment: Assessment;
  /** Nothing usable came out of the file at all. */
  empty: boolean;
  message: string;
}

const MUSIC_IS_FINE =
  'Your music is not affected: the tracks are separate files in the Contents folder, and nothing on the drive has been changed.';

export async function describeLibraryDamage(file: Blob, trackCount: number): Promise<LibraryDamage | null> {
  let assessment: Assessment;
  try {
    assessment = assessPdb(new Uint8Array(await readBytes(file)));
  } catch {
    return null;
  }
  const empty = trackCount === 0;
  if (assessment.health === 'ok' && !empty) return null;

  if (empty) {
    return {
      assessment,
      empty,
      message:
        `The library file opened, but no tracks could be read from it. ${assessment.health === 'ok' ? 'It looks complete, yet it lists no tracks — it may be from an export that never finished.' : assessment.summary} ` +
        `${MUSIC_IS_FINE} A stick usually carries more than one copy of the library, so the playlists can often be rebuilt: use “Recover a damaged library” below.`,
    };
  }
  return {
    assessment,
    empty,
    message:
      `This library is incomplete. ${assessment.summary} What could be read is shown, but tracks and playlists may be missing. ` +
      `${MUSIC_IS_FINE} Recovery can look for a more complete copy on the drive.`,
  };
}

/** FileReader, because older Safari has no Blob.arrayBuffer(). */
function readBytes(file: Blob): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error('read failed'));
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.readAsArrayBuffer(file);
  });
}
