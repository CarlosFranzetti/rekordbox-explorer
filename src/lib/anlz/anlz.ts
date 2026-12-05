/**
 * Reader for rekordbox analysis files (ANLZ0000.DAT / .EXT / .2EX).
 *
 * Authority: Deep Symmetry's Kaitai spec `rekordbox_anlz.ksy` (crate-digger),
 * cross-checked against https://djl-analysis.deepsymmetry.org/rekordbox-export-analysis/anlz.html
 * Every "ksy:" note below names the type in that file.
 *
 * Fed damaged drives, so: never throws, never loops without consuming bytes,
 * and never trusts a length field beyond the bytes actually present. Whatever
 * was read before the first bad section is returned along with a warning.
 * All integers are big-endian.
 */

export interface BeatGridEntry {
  beatNumber: 1 | 2 | 3 | 4;
  /** Beats per minute (the file stores BPM x 100). */
  tempo: number;
  timeMs: number;
}

export interface Cue {
  kind: 'memory' | 'hot';
  /** 1 = A, 2 = B ... Only on hot cues. */
  hotCueNumber?: number;
  timeMs: number;
  /** Present only when this cue is a loop. */
  loopEndMs?: number;
  /** Row in rekordbox's colour table; omitted when 0 (no colour assigned). */
  colorId?: number;
  rgb?: [number, number, number];
  comment?: string;
  /** Quantised loop length in beats (PCO2 only); omitted when not quantised. */
  loopNumerator?: number;
  loopDenominator?: number;
}

export interface Phrase {
  /** 1-based position of the phrase. */
  index: number;
  /** Beat number at which the phrase starts. */
  beat: number;
  /** Raw phrase id; its meaning depends on the track mood. */
  kindId: number;
  /** Name for kindId under the track's mood (e.g. "chorus"), when known. */
  kind?: string;
  /** Beat at which a fill-in starts, when the phrase has one. */
  fillBeat?: number;
}

export interface PhraseAnalysis {
  mood: 'high' | 'mid' | 'low' | 'unknown';
  /** Beat at which the last phrase ends. */
  endBeat: number;
  phrases: Phrase[];
}

export interface AnlzFile {
  /** Audio file path from PPTH (UTF-16BE), without the trailing NUL. */
  path: string | null;
  beatGrid: BeatGridEntry[];
  cues: Cue[];
  /** Raw PWAV column bytes. */
  waveformPreview?: Uint8Array;
  phrases?: PhraseAnalysis;
  /** Section fourcc tags seen, in file order (unknown ones included). */
  sections: string[];
  warnings: string[];
}

const emptyResult = (): AnlzFile => ({
  path: null,
  beatGrid: [],
  cues: [],
  sections: [],
  warnings: [],
});

// Section tags as big-endian u4 (ksy: enums.section_tags).
const TAG_PPTH = 0x50505448;
const TAG_PQTZ = 0x5051545a;
const TAG_PCOB = 0x50434f42;
const TAG_PCO2 = 0x50434f32;
const TAG_PWAV = 0x50574156;
const TAG_PSSI = 0x50535349;
const MAGIC_PMAI = 0x504d4149;
const MAGIC_PCPT = 0x50435054;
const MAGIC_PCP2 = 0x50435032;

// Every section starts with fourcc, len_header, len_tag (ksy: tagged_section).
const SECTION_PREFIX = 12;

const LOOP = 2; // ksy: enums.cue_entry_type
const NO_LOOP_END = 0xffffffff;

function u16(v: DataView, o: number): number {
  return v.getUint16(o, false);
}
function u32(v: DataView, o: number): number {
  return v.getUint32(o, false);
}

function fourccText(v: DataView, o: number): string {
  let s = '';
  for (let i = 0; i < 4; i++) {
    const c = v.getUint8(o + i);
    s += c >= 0x20 && c < 0x7f ? String.fromCharCode(c) : '.';
  }
  return s;
}

/** UTF-16BE decode by hand: no TextDecoder dependency, lone surrogates survive. */
function utf16be(v: DataView, start: number, end: number): string {
  let s = '';
  const units: number[] = [];
  for (let o = start; o + 1 < end; o += 2) {
    units.push(v.getUint16(o, false));
    if (units.length === 4096) {
      s += String.fromCharCode(...units);
      units.length = 0;
    }
  }
  s += String.fromCharCode(...units);
  // Both PPTH and PCP2 comments carry a trailing NUL (ksy docs).
  return s.replace(/\0+$/, '');
}

export function parseAnlz(bytes: Uint8Array): AnlzFile {
  const out = emptyResult();
  try {
    parseInto(bytes, out);
  } catch (e) {
    // Bounds are checked everywhere, so this is a safety net, not a code path.
    out.warnings.push(`Unexpected error while reading: ${e instanceof Error ? e.message : String(e)}`);
  }
  return out;
}

function parseInto(bytes: Uint8Array, out: AnlzFile): void {
  if (!bytes || bytes.length < 12) {
    out.warnings.push('Not an ANLZ file: too short to hold a PMAI header.');
    return;
  }
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (u32(v, 0) !== MAGIC_PMAI) {
    out.warnings.push('Not an ANLZ file: missing PMAI magic.');
    return;
  }
  // ksy: seq - magic, len_header, len_file. Sections start at len_header.
  // len_file is not trusted: a rescued file keeps its original size.
  const lenHeader = u32(v, 4);
  if (lenHeader < 12 || lenHeader > bytes.length) {
    out.warnings.push(`PMAI header length ${lenHeader} is invalid; no sections read.`);
    return;
  }

  let pos = lenHeader;
  while (pos < bytes.length) {
    if (bytes.length - pos < SECTION_PREFIX) {
      out.warnings.push(`Trailing ${bytes.length - pos} bytes are too short for a section header.`);
      return;
    }
    const tag = u32(v, pos);
    const name = fourccText(v, pos);
    const lenHdr = u32(v, pos + 4);
    const lenTag = u32(v, pos + 8);
    if (lenHdr < SECTION_PREFIX || lenTag < lenHdr) {
      out.warnings.push(`Section ${name} at ${pos} has an impossible length (header ${lenHdr}, total ${lenTag}); stopped.`);
      return;
    }
    if (lenTag > bytes.length - pos) {
      out.warnings.push(`Section ${name} at ${pos} claims ${lenTag} bytes but only ${bytes.length - pos} remain; stopped.`);
      return;
    }
    out.sections.push(name);
    // The ksy hands each parser the bytes after the 12-byte prefix.
    const bodyStart = pos + SECTION_PREFIX;
    const end = pos + lenTag;
    const hdrEnd = pos + lenHdr;
    try {
      switch (tag) {
        case TAG_PPTH:
          readPath(v, bodyStart, end, out);
          break;
        case TAG_PQTZ:
          readBeatGrid(v, bodyStart, end, out);
          break;
        case TAG_PCOB:
          readCues(v, bodyStart, end, out);
          break;
        case TAG_PCO2:
          readExtendedCues(v, bodyStart, end, out);
          break;
        case TAG_PWAV:
          readWavePreview(v, bytes, bodyStart, hdrEnd, end, out);
          break;
        case TAG_PSSI:
          readPhrases(bytes, bodyStart, end, out);
          break;
        default:
          break; // Unknown or unparsed: skipped by its length.
      }
    } catch (e) {
      out.warnings.push(`Section ${name} could not be read: ${e instanceof Error ? e.message : String(e)}`);
    }
    pos = end; // lenTag >= 12, so this always advances.
  }
}

// ksy: path_tag - len_path (u4), then UTF-16BE of len_path - 2 bytes (the NUL is excluded).
function readPath(v: DataView, o: number, end: number, out: AnlzFile): void {
  if (end - o < 4) return void out.warnings.push('PPTH too short for its length field.');
  const lenPath = u32(v, o);
  if (lenPath <= 1) return; // ksy: `if: len_path > 1`
  const textEnd = Math.min(o + 4 + lenPath - 2, end);
  if (o + 4 + lenPath > end) out.warnings.push('PPTH path runs past its section; read what is there.');
  out.path = utf16be(v, o + 4, textEnd);
}

// ksy: beat_grid_tag - two u4 (the second is always 0x80000), num_beats, then
// 8-byte beat_grid_beat entries (u2 beat_number, u2 tempo*100, u4 time ms).
function readBeatGrid(v: DataView, o: number, end: number, out: AnlzFile): void {
  if (end - o < 12) return void out.warnings.push('PQTZ too short for its header.');
  const declared = u32(v, o + 8);
  const first = o + 12;
  const fit = Math.floor((end - first) / 8);
  const n = Math.min(declared, fit);
  if (n < declared) out.warnings.push(`PQTZ declares ${declared} beats but only ${fit} fit; read ${n}.`);
  let bad = 0;
  for (let i = 0; i < n; i++) {
    const p = first + i * 8;
    const beatNumber = u16(v, p);
    if (beatNumber < 1 || beatNumber > 4) {
      bad++; // A wrong beat number would misplace the downbeat; drop it instead.
      continue;
    }
    out.beatGrid.push({
      beatNumber: beatNumber as 1 | 2 | 3 | 4,
      tempo: u16(v, p + 2) / 100,
      timeMs: u32(v, p + 4),
    });
  }
  if (bad) out.warnings.push(`PQTZ: ${bad} beat(s) with a beat number outside 1-4 were skipped.`);
}

// ksy: cue_tag - u4 list type (0 memory, 1 hot), 2 skipped bytes, u2 num_cues,
// u4 memory_count, then cue_entry (PCPT) records, each len_entry long.
function readCues(v: DataView, o: number, end: number, out: AnlzFile): void {
  if (end - o < 12) return void out.warnings.push('PCOB too short for its header.');
  const num = u16(v, o + 6);
  let p = o + 12;
  for (let i = 0; i < num; i++) {
    if (end - p < 12) return void out.warnings.push(`PCOB lists ${num} cues but stops after ${i}.`);
    const lenEntry = u32(v, p + 8);
    // loop_time is the last field we need, at entry offset 40 (ksy: cue_entry).
    if (u32(v, p) !== MAGIC_PCPT || lenEntry < 44 || lenEntry > end - p) {
      return void out.warnings.push(`PCOB entry ${i} is malformed; kept the ${i} before it.`);
    }
    const hot = u32(v, p + 12);
    const type = v.getUint8(p + 28);
    const time = u32(v, p + 32);
    const loopTime = u32(v, p + 36);
    const cue: Cue = hot > 0 ? { kind: 'hot', hotCueNumber: hot, timeMs: time } : { kind: 'memory', timeMs: time };
    if (type === LOOP && loopTime !== NO_LOOP_END) cue.loopEndMs = loopTime;
    out.cues.push(cue);
    p += lenEntry;
  }
}

// ksy: cue_extended_tag - u4 list type, u2 num_cues, 2 skipped bytes, then
// cue_extended_entry (PCP2) records. Entry offsets below are from its magic.
function readExtendedCues(v: DataView, o: number, end: number, out: AnlzFile): void {
  if (end - o < 8) return void out.warnings.push('PCO2 too short for its header.');
  const num = u16(v, o + 4);
  let p = o + 8;
  for (let i = 0; i < num; i++) {
    if (end - p < 12) return void out.warnings.push(`PCO2 lists ${num} cues but stops after ${i}.`);
    const lenEntry = u32(v, p + 8);
    // loop_time ends at entry offset 28.
    if (u32(v, p) !== MAGIC_PCP2 || lenEntry < 28 || lenEntry > end - p) {
      return void out.warnings.push(`PCO2 entry ${i} is malformed; kept the ${i} before it.`);
    }
    const e = p + lenEntry; // entry end: nothing below may read past it
    const hot = u32(v, p + 12);
    const type = v.getUint8(p + 16);
    const cue: Cue = { kind: hot > 0 ? 'hot' : 'memory', timeMs: u32(v, p + 20) };
    if (hot > 0) cue.hotCueNumber = hot;
    const loopTime = u32(v, p + 24);
    if (type === LOOP && loopTime !== NO_LOOP_END) cue.loopEndMs = loopTime;
    if (lenEntry >= 29 && v.getUint8(p + 28) > 0) cue.colorId = v.getUint8(p + 28);
    if (lenEntry >= 40) {
      const num2 = u16(v, p + 36);
      const den = u16(v, p + 38);
      if (num2 > 0 && den > 0) {
        cue.loopNumerator = num2;
        cue.loopDenominator = den;
      }
    }
    let after = e; // no comment field, so no colour bytes either
    if (lenEntry > 43) {
      // ksy: len_comment then UTF-16BE comment (with trailing NUL), only if len_entry > 43.
      const lenComment = Math.min(u32(v, p + 40), Math.max(0, e - (p + 44)));
      const text = utf16be(v, p + 44, p + 44 + lenComment);
      if (text) cue.comment = text;
      after = p + 44 + lenComment;
    }
    // ksy: color_code, red, green, blue follow the comment, each gated on entry size.
    if (e - after >= 4) {
      const r = v.getUint8(after + 1);
      const g = v.getUint8(after + 2);
      const b = v.getUint8(after + 3);
      if (r || g || b) cue.rgb = [r, g, b]; // all-zero means "no colour", not black
    }
    out.cues.push(cue);
    p = e;
  }
}

// ksy: wave_preview_tag - len_data, u4 (0x10000), then len_data bytes; the data
// exists only if len_tag > len_header.
function readWavePreview(v: DataView, bytes: Uint8Array, o: number, hdrEnd: number, end: number, out: AnlzFile): void {
  if (end <= hdrEnd || end - o < 8) return;
  const len = Math.min(u32(v, o), end - (o + 8));
  if (len > 0) out.waveformPreview = bytes.slice(o + 8, o + 8 + len);
}

const MOOD = [undefined, 'high', 'mid', 'low'] as const;
// ksy: enums.mood_*_phrase
const PHRASES: Record<string, Record<number, string>> = {
  high: { 1: 'intro', 2: 'up', 3: 'down', 5: 'chorus', 6: 'outro' },
  mid: { 1: 'intro', 2: 'verse 1', 3: 'verse 2', 4: 'verse 3', 5: 'verse 4', 6: 'verse 5', 7: 'verse 6', 8: 'bridge', 9: 'chorus', 10: 'outro' },
  low: { 1: 'intro', 2: 'verse 1', 3: 'verse 1', 4: 'verse 1', 5: 'verse 2', 6: 'verse 2', 7: 'verse 2', 8: 'bridge', 9: 'chorus', 10: 'outro' },
};

// ksy: song_structure_tag. After u4 len_entry_bytes and u2 len_entries the rest
// is XOR-masked when raw_mood (u2 at tag offset 6) exceeds 20; the mask is 19
// bytes, each (base + len_entries) & 0xFF, repeating.
const MASK_BASE = [0xcb, 0xe1, 0xee, 0xfa, 0xe5, 0xee, 0xad, 0xee, 0xe9, 0xd2, 0xe9, 0xeb, 0xe1, 0xe9, 0xf3, 0xe8, 0xe9, 0xf4, 0xe1];
const PHRASE_ENTRY = 24;
const PHRASE_BODY_HEADER = 14; // mood, 6 skipped, end_beat, 2 skipped, bank, 1 skipped

function readPhrases(bytes: Uint8Array, o: number, end: number, out: AnlzFile): void {
  if (end - o < 6 + PHRASE_BODY_HEADER) return void out.warnings.push('PSSI too short for its header.');
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const lenEntryBytes = u32(v, o);
  const count = u16(v, o + 4);
  const body = bytes.slice(o + 6, end);
  const bv = new DataView(body.buffer);
  if (bv.getUint16(0, false) > 20) {
    for (let i = 0; i < body.length; i++) body[i] ^= (MASK_BASE[i % 19] + count) & 0xff;
  }
  if (lenEntryBytes !== PHRASE_ENTRY) out.warnings.push(`PSSI entry size is ${lenEntryBytes}, expected ${PHRASE_ENTRY}; used ${PHRASE_ENTRY}.`);
  const moodRaw = bv.getUint16(0, false);
  const mood = MOOD[moodRaw] ?? 'unknown';
  const names = PHRASES[mood === 'unknown' ? 'mid' : mood]; // ksy: unrecognised mood falls back to mid
  const fit = Math.floor((body.length - PHRASE_BODY_HEADER) / PHRASE_ENTRY);
  const n = Math.min(count, fit);
  if (n < count) out.warnings.push(`PSSI declares ${count} phrases but only ${n} fit.`);
  const phrases: Phrase[] = [];
  for (let i = 0; i < n; i++) {
    const p = PHRASE_BODY_HEADER + i * PHRASE_ENTRY;
    const kindId = bv.getUint16(p + 4, false);
    const phrase: Phrase = { index: bv.getUint16(p, false), beat: bv.getUint16(p + 2, false), kindId };
    if (names[kindId]) phrase.kind = names[kindId];
    if (body[p + 21] !== 0) phrase.fillBeat = bv.getUint16(p + 22, false);
    phrases.push(phrase);
  }
  out.phrases = { mood, endBeat: bv.getUint16(8, false), phrases };
}

/** Identity of a cue for merging: hot cues by slot, memory cues by position. */
function cueKey(c: Cue): string {
  return c.kind === 'hot' ? `h${c.hotCueNumber ?? 0}` : `m${c.timeMs}:${c.loopEndMs ?? ''}`;
}

/**
 * Combine the files of one track. .EXT's PCO2 entries carry colour and
 * comments, so they replace the matching .DAT PCOB entry; cues only the .DAT
 * holds are kept (a damaged .EXT must not lose them). Output has no duplicates.
 */
export function mergeAnlz(dat?: AnlzFile, ext?: AnlzFile, twoEx?: AnlzFile): AnlzFile {
  const out = emptyResult();
  const files: [string, AnlzFile | undefined][] = [['DAT', dat], ['EXT', ext], ['2EX', twoEx]];
  const seen = new Set<string>();
  const cues = new Map<string, Cue>();
  for (const [label, f] of files) {
    if (!f) continue;
    for (const s of f.sections) {
      if (seen.has(s)) continue;
      seen.add(s);
      out.sections.push(s);
    }
    for (const w of f.warnings) out.warnings.push(`${label}: ${w}`);
    out.path ??= f.path;
    if (!out.beatGrid.length) out.beatGrid = f.beatGrid;
    out.waveformPreview ??= f.waveformPreview;
    out.phrases ??= f.phrases;
    for (const c of f.cues) cues.set(cueKey(c), c); // later file wins: EXT over DAT
  }
  const all = [...cues.values()];
  out.cues = [
    ...all.filter((c) => c.kind === 'memory').sort((a, b) => a.timeMs - b.timeMs),
    ...all.filter((c) => c.kind === 'hot').sort((a, b) => (a.hotCueNumber ?? 0) - (b.hotCueNumber ?? 0)),
  ];
  return out;
}
