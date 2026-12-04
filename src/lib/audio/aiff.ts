/**
 * Decode AIFF to raw samples, because the browser will not.
 *
 * This app needs the File System Access API to read a USB, which means Chrome,
 * Edge or Opera. Those browsers cannot play AIFF — `canPlayType('audio/aiff')`
 * returns `""` and `decodeAudioData` throws `EncodingError`. Safari decodes AIFF
 * happily but has no folder picker. So on the one browser that can open a
 * rekordbox stick, the format most of a vinyl-leaning library is stored in is
 * unplayable.
 *
 * AIFF is uncompressed PCM in a chunked container, so decoding it is a small
 * amount of arithmetic rather than a codec. The header walk and sample
 * conversion live in `pcm-stream.ts`, shared with the streamed player; this
 * file is the whole-buffer entry point. That turns "auditioning does not
 * work for most of your library" into "it works".
 *
 * Layout:
 *
 * ```
 * FORM <size> AIFF
 *   COMM <size> channels(u16) frames(u32) bitDepth(u16) sampleRate(80-bit float)
 *   SSND <size> offset(u32) blockSize(u32) <interleaved big-endian PCM>
 * ```
 *
 * AIFC (compressed AIFF) uses the same container with a codec id appended to
 * COMM. Only the uncompressed variants are handled; anything else is reported
 * rather than silently producing noise.
 */

import { AiffError, decodePcmBuffer, sniffPcmContainer, type DecodedAudio } from './pcm-stream';

export { AiffError };
export type { DecodedAudio };

/** Is this buffer an AIFF/AIFC container? */
export function isAiff(bytes: Uint8Array): boolean {
  return sniffPcmContainer(bytes) === 'aiff';
}

/**
 * Decode an AIFF buffer into planar float samples.
 *
 * Throws {@link AiffError} with a message worth showing a user — a compressed
 * AIFC or a truncated file is a normal thing to meet on a real drive.
 */
export function decodeAiff(bytes: Uint8Array): DecodedAudio {
  if (!isAiff(bytes)) throw new AiffError('This file is not an AIFF.');
  const decoded = decodePcmBuffer(bytes);
  if (!decoded) throw new AiffError('This AIFF contains no audio data.');
  return decoded;
}
