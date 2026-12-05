/**
 * readTags: title, artist, duration and friends from an audio file, reading as
 * little of it as possible. See README.md.
 *
 * The container is sniffed from the first bytes; the file name is only a hint,
 * used for a warning when it disagrees. This never throws: whatever was read
 * before a failure is returned along with a warning.
 */
import { fourcc } from './bin';
import { flacStart, readFlac } from './flac';
import { id3v2TotalSize } from './id3';
import { Source } from './io';
import { looksLikeMp3, readMp3 } from './mp3';
import { looksLikeMp4, readMp4 } from './mp4';
import { looksLikeOgg, readOgg } from './ogg';
import { readAiff, readWav } from './pcm';
import { cleanText } from './text';
import type { Fields, TagFormat, TrackTags } from './types';

export { readRange } from './io';
export type { TagFormat, TrackTags } from './types';

const EXTENSIONS: Record<string, TagFormat> = {
  mp3: 'mp3', mp2: 'mp3',
  aif: 'aiff', aiff: 'aiff', aifc: 'aiff',
  wav: 'wav', wave: 'wav',
  flac: 'flac',
  m4a: 'm4a', mp4: 'm4a', m4b: 'm4a', m4p: 'm4a',
  ogg: 'ogg', oga: 'ogg', opus: 'ogg',
};

function hintFromName(name: string | undefined): TagFormat | undefined {
  const m = name ? /\.([a-z0-9]+)$/i.exec(name) : null;
  return m ? EXTENSIONS[m[1].toLowerCase()] : undefined;
}

async function sniff(src: Source, hint: TagFormat | undefined, head: Uint8Array): Promise<TagFormat> {
  if (head.length >= 12) {
    const outer = fourcc(head, 0);
    const form = fourcc(head, 8);
    if (outer === 'RIFF' && form === 'WAVE') return 'wav';
    if (outer === 'RF64' || outer === 'BW64') return 'wav';
    if (outer === 'FORM' && (form === 'AIFF' || form === 'AIFC')) return 'aiff';
  }
  if (fourcc(head, 0) === 'fLaC') return 'flac';
  if (looksLikeOgg(head)) return 'ogg';
  if (head.length >= 8 && looksLikeMp4(head)) return 'm4a';
  if (id3v2TotalSize(head) > 0) return (await flacStart(src)) >= 0 ? 'flac' : 'mp3';
  if (looksLikeMp3(head)) return 'mp3';
  // Nothing recognisable at the front. An .mp3 may still carry only an ID3v1
  // tag, or junk before the first frame; give it a chance, and only that.
  return hint === 'mp3' ? 'mp3' : 'unknown';
}

function finish(format: TagFormat, fields: Fields, src: Source, name: string | undefined, hint: TagFormat | undefined): TrackTags {
  const warnings = [...src.warnings];
  if (hint && format !== 'unknown' && hint !== format) {
    warnings.push(`The file name says ${hint.toUpperCase()} but the contents are ${format.toUpperCase()}.`);
  }
  const tags: TrackTags = { format, bytesRead: src.bytesRead, warnings };
  for (const k of Object.keys(fields) as (keyof Fields)[]) {
    const v = fields[k];
    if (v === undefined) continue;
    if (typeof v === 'string') {
      const t = cleanText(v);
      if (t !== undefined) (tags as unknown as Record<string, unknown>)[k] = t;
    } else if (typeof v === 'number') {
      if (Number.isFinite(v) && v >= 0) (tags as unknown as Record<string, unknown>)[k] = v;
    }
  }
  if (tags.durationSeconds !== undefined && tags.durationSeconds > 48 * 3600) {
    // A header can claim anything; a day-and-a-half-long track is a damaged header.
    warnings.push('The duration in the header is implausibly long and was dropped.');
    delete tags.durationSeconds;
  }
  return tags;
}

export async function readTags(file: Blob, name?: string): Promise<TrackTags> {
  const src = new Source(file);
  const fields: Fields = {};
  const hint = hintFromName(name);
  let format: TagFormat = 'unknown';
  try {
    if (src.size === 0) {
      src.warn('The file is empty.');
      return finish('unknown', fields, src, name, hint);
    }
    const head = await src.peek(0, 16, 4 * 1024);
    format = await sniff(src, hint, head);
    switch (format) {
      case 'mp3':
        await readMp3(src, fields);
        // An .mp3 hint with no ID3 and no frames is just a file we cannot read.
        if (Object.keys(fields).length === 0 && !looksLikeMp3(head) && id3v2TotalSize(head) === 0) {
          src.warn('This file is not recognisable audio.');
          format = 'unknown';
        }
        break;
      case 'aiff':
        await readAiff(src, fields);
        break;
      case 'wav':
        await readWav(src, fields, head);
        break;
      case 'flac':
        await readFlac(src, fields, await flacStart(src));
        break;
      case 'm4a':
        await readMp4(src, fields);
        break;
      case 'ogg':
        await readOgg(src, fields);
        break;
      default:
        src.warn('This file is not a recognised audio format.');
    }
  } catch (error) {
    // Every reader is bounded and defensive, so this is the "cannot happen" net.
    src.warn(`Reading stopped early: ${error instanceof Error ? error.message : 'unknown error'}.`);
  }
  return finish(format, fields, src, name, hint);
}
