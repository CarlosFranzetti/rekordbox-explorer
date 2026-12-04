/**
 * Decode WAV to raw samples.
 *
 * Chrome plays ordinary 16-bit PCM WAV, but a DJ library is not ordinary: vinyl
 * rips land as 24-bit, mastering chains emit 32-bit float, and anything above
 * two channels or written by a pro tool tends to use `WAVE_FORMAT_EXTENSIBLE`,
 * which several browsers refuse. Rather than guess which variant a given
 * browser tolerates, the player tries native playback first and falls back
 * here — so this only runs when the browser has already said no.
 *
 * Same container idea as AIFF, opposite byte order:
 *
 * ```
 * RIFF <size> WAVE
 *   fmt  <size> format(u16) channels(u16) sampleRate(u32) ... bitDepth(u16)
 *   data <size> <interleaved little-endian PCM>
 * ```
 */

import { WavError, decodePcmBuffer, sniffPcmContainer, type DecodedAudio } from './pcm-stream';

export { WavError };

/** Is this buffer a RIFF/WAVE container? */
export function isWav(bytes: Uint8Array): boolean {
  return sniffPcmContainer(bytes) === 'wav';
}

/**
 * Decode a WAV buffer into planar float samples.
 *
 * Throws {@link WavError} with a message worth showing a user.
 */
export function decodeWav(bytes: Uint8Array): DecodedAudio {
  if (!isWav(bytes)) throw new WavError('This file is not a WAV.');
  const decoded = decodePcmBuffer(bytes);
  if (!decoded) throw new WavError('This WAV contains no audio data.');
  return decoded;
}
