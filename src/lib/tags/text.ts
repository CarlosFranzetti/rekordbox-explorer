/** Text decoding and tidying shared by every tag format. */

export function decodeLatin1(b: Uint8Array): string {
  let out = '';
  for (let i = 0; i < b.length; i += 4096) out += String.fromCharCode(...b.subarray(i, i + 4096));
  return out;
}

export function decodeUtf8(b: Uint8Array): string {
  return new TextDecoder('utf-8').decode(b);
}

/**
 * UTF-16 with or without a byte order mark. Without one, `defaultBE` decides:
 * ID3 encoding 2 is big-endian by definition; encoding 1 with no BOM is a
 * broken tag, and little-endian is what such writers (Windows) meant.
 */
export function decodeUtf16(b: Uint8Array, defaultBE: boolean): string {
  let bytes = b;
  let be = defaultBE;
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    be = false;
    bytes = bytes.subarray(2);
  } else if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    be = true;
    bytes = bytes.subarray(2);
  }
  const even = bytes.length & ~1;
  const le = new Uint8Array(even);
  for (let i = 0; i < even; i += 2) {
    le[i] = be ? bytes[i + 1] : bytes[i];
    le[i + 1] = be ? bytes[i] : bytes[i + 1];
  }
  return new TextDecoder('utf-16le').decode(le);
}

export function decodeId3Text(b: Uint8Array, enc: number): string {
  if (enc === 1) return decodeUtf16(b, false);
  if (enc === 2) return decodeUtf16(b, true);
  if (enc === 3) return decodeUtf8(b);
  return decodeLatin1(b);
}

/**
 * For chunks that declare no encoding (RIFF INFO, AIFF NAME, ID3v1): UTF-8 if
 * the bytes are valid UTF-8, otherwise Latin-1. Writers disagree and the spec
 * says Latin-1, but valid multi-byte UTF-8 by accident in Latin-1 text is
 * vanishingly rare, while UTF-8 in these fields is common.
 */
export function decode8(b: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(b);
  } catch {
    return decodeLatin1(b);
  }
}

/** Index of the terminator for the encoding (aligned for UTF-16), or -1. */
export function findTerminator(b: Uint8Array, enc: number, from = 0): number {
  if (enc === 1 || enc === 2) {
    for (let i = from; i + 1 < b.length; i += 2) if (b[i] === 0 && b[i + 1] === 0) return i;
    return -1;
  }
  for (let i = from; i < b.length; i++) if (b[i] === 0) return i;
  return -1;
}

/** Strip NULs, byte order marks and trailing whitespace; empty becomes undefined. */
export function cleanText(s: string | undefined): string | undefined {
  if (s === undefined) return undefined;
  // eslint-disable-next-line no-control-regex
  const out = s.replace(/[\u0000\uFEFF]/g, '').replace(/\s+$/, '');
  return out.length > 0 ? out : undefined;
}

export function parseYear(s: string | undefined): number | undefined {
  const m = s ? /(?:^|\D)(\d{4})(?!\d)/.exec(s) : null;
  const y = m ? Number(m[1]) : NaN;
  return y >= 1000 && y <= 2999 ? y : undefined;
}

export function parseBpm(s: string | undefined): number | undefined {
  const n = s ? Number.parseFloat(s.replace(',', '.')) : NaN;
  return Number.isFinite(n) && n > 0 && n <= 1000 ? Math.round(n * 100) / 100 : undefined;
}

export function parseTrackNumber(s: string | undefined): number | undefined {
  const m = s ? /^\s*(\d{1,5})/.exec(s) : null;
  const n = m ? Number(m[1]) : NaN;
  return n > 0 ? n : undefined;
}

/** ID3v1 genres 0-79, then the Winamp extensions 80-147 that everything understands. */
export const GENRES: readonly string[] = [
  'Blues', 'Classic Rock', 'Country', 'Dance', 'Disco', 'Funk', 'Grunge', 'Hip-Hop', 'Jazz', 'Metal',
  'New Age', 'Oldies', 'Other', 'Pop', 'R&B', 'Rap', 'Reggae', 'Rock', 'Techno', 'Industrial',
  'Alternative', 'Ska', 'Death Metal', 'Pranks', 'Soundtrack', 'Euro-Techno', 'Ambient', 'Trip-Hop', 'Vocal', 'Jazz+Funk',
  'Fusion', 'Trance', 'Classical', 'Instrumental', 'Acid', 'House', 'Game', 'Sound Clip', 'Gospel', 'Noise',
  'Alternative Rock', 'Bass', 'Soul', 'Punk', 'Space', 'Meditative', 'Instrumental Pop', 'Instrumental Rock', 'Ethnic', 'Gothic',
  'Darkwave', 'Techno-Industrial', 'Electronic', 'Pop-Folk', 'Eurodance', 'Dream', 'Southern Rock', 'Comedy', 'Cult', 'Gangsta',
  'Top 40', 'Christian Rap', 'Pop/Funk', 'Jungle', 'Native American', 'Cabaret', 'New Wave', 'Psychedelic', 'Rave', 'Showtunes',
  'Trailer', 'Lo-Fi', 'Tribal', 'Acid Punk', 'Acid Jazz', 'Polka', 'Retro', 'Musical', 'Rock & Roll', 'Hard Rock',
  'Folk', 'Folk-Rock', 'National Folk', 'Swing', 'Fast Fusion', 'Bebop', 'Latin', 'Revival', 'Celtic', 'Bluegrass',
  'Avantgarde', 'Gothic Rock', 'Progressive Rock', 'Psychedelic Rock', 'Symphonic Rock', 'Slow Rock', 'Big Band', 'Chorus', 'Easy Listening', 'Acoustic',
  'Humour', 'Speech', 'Chanson', 'Opera', 'Chamber Music', 'Sonata', 'Symphony', 'Booty Bass', 'Primus', 'Porn Groove',
  'Satire', 'Slow Jam', 'Club', 'Tango', 'Samba', 'Folklore', 'Ballad', 'Power Ballad', 'Rhythmic Soul', 'Freestyle',
  'Duet', 'Punk Rock', 'Drum Solo', 'A Cappella', 'Euro-House', 'Dance Hall',
];

/**
 * ID3v2 TCON: "(17)", "(17)(18)", "(17)Rock", "(RX)", "17" or plain text.
 * A refinement after the references wins, since that is what it is for.
 */
export function resolveGenre(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  let s = raw.trim();
  const named: string[] = [];
  for (let guard = 0; guard < 16; guard++) {
    if (s.startsWith('((')) {
      s = s.slice(1); // "((" is an escaped literal "("
      break;
    }
    const m = /^\((\d{1,3}|RX|CR)\)/.exec(s);
    if (!m) break;
    const g = m[1] === 'RX' ? 'Remix' : m[1] === 'CR' ? 'Cover' : GENRES[Number(m[1])];
    if (g) named.push(g);
    s = s.slice(m[0].length);
  }
  s = s.trim();
  if (s && named.length === 0 && /^\d{1,3}$/.test(s)) return GENRES[Number(s)] ?? undefined;
  if (s) return s;
  return named.length ? named.join('; ') : undefined;
}
