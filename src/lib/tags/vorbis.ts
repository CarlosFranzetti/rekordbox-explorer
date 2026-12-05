/**
 * Vorbis comments: the tag format of FLAC, Ogg Vorbis and Opus. Lengths are
 * little-endian, keys are case-insensitive, and every length is checked against
 * the bytes actually present.
 */
import { le32 } from './bin';
import { cleanText, parseBpm, parseTrackNumber, parseYear, resolveGenre } from './text';
import type { Fields } from './types';

const MAX_COMMENTS = 5000;

/** `b` starts at the vendor length (after any "\x03vorbis" / "OpusTags" magic). */
export function parseVorbisComments(b: Uint8Array, start: number, into: Fields): void {
  const decoder = new TextDecoder('utf-8');
  if (start + 4 > b.length) return;
  let pos = start + 4 + le32(b, start);
  if (pos + 4 > b.length) return;
  const count = Math.min(le32(b, pos), MAX_COMMENTS);
  pos += 4;
  const seen = new Map<string, string[]>();
  for (let i = 0; i < count && pos + 4 <= b.length; i++) {
    const len = le32(b, pos);
    pos += 4;
    // A length past the end means truncation or damage; keep what was parsed.
    if (len > b.length - pos) break;
    const raw = b.subarray(pos, pos + len);
    pos += len;
    const eq = raw.indexOf(0x3d);
    if (eq <= 0) continue;
    let key = '';
    for (let k = 0; k < eq; k++) key += String.fromCharCode(raw[k]);
    key = key.toUpperCase();
    // Skip the (base64, possibly megabytes of) embedded cover without decoding it.
    if (key === 'METADATA_BLOCK_PICTURE' || key === 'COVERART') continue;
    const value = cleanText(decoder.decode(raw.subarray(eq + 1)));
    if (!value) continue;
    const list = seen.get(key);
    if (list) list.push(value);
    else seen.set(key, [value]);
  }
  const first = (...keys: string[]) => {
    for (const k of keys) {
      const v = seen.get(k);
      if (v) return v[0];
    }
    return undefined;
  };
  const all = (k: string) => seen.get(k)?.join('; ');
  into.title ??= all('TITLE');
  into.artist ??= all('ARTIST');
  into.album ??= first('ALBUM');
  const genre = all('GENRE');
  into.genre ??= genre ? genre.split('; ').map(resolveGenre).filter(Boolean).join('; ') || undefined : undefined;
  into.year ??= parseYear(first('DATE', 'YEAR'));
  into.bpm ??= parseBpm(first('BPM', 'TEMPO'));
  into.key ??= first('INITIALKEY', 'KEY');
  into.trackNumber ??= parseTrackNumber(first('TRACKNUMBER', 'TRACK'));
  into.label ??= first('LABEL', 'ORGANIZATION', 'PUBLISHER');
  into.comment ??= first('COMMENT', 'DESCRIPTION');
}
