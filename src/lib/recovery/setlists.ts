import type { Playlist, RekordboxDatabase, Track } from '@/types/rekordbox';
import { isAudioFileName } from '@/lib/audio/folder-tracks';
import { MAX_DEPTH, checkAbort, entriesOf, normalisePath } from './anlz-files';

/**
 * Set lists that survive outside the library.
 *
 * When a rekordbox library is damaged and its playlists are gone, the same
 * playlists may still exist on the stick as plain files written by other
 * software: .m3u/.pls files, Serato crates, Traktor collections, VirtualDJ
 * lists. This finds them (read-only; nothing is ever written) and matches
 * their entries to the tracks of the recovered library.
 *
 * NOTE: the Serato, Traktor and VirtualDJ layouts below were written from public
 * format descriptions. They have not been checked against files those programs
 * wrote. Every parser is therefore forgiving: a file it cannot make sense of
 * yields a note, never an exception, and never a guessed playlist.
 */

export type SetListSource = 'm3u' | 'pls' | 'serato' | 'traktor' | 'virtualdj' | 'text';

export interface SetList {
  name: string;
  source: SetListSource;
  /** Path of the file on the drive, from the drive root. */
  file: string;
  /** Track paths exactly as the file wrote them. */
  entries: string[];
}

export interface SetListScan {
  lists: SetList[];
  /** One line per file that could not be used, and per limit that was hit. */
  notes: string[];
  /** Files that were opened. */
  filesRead: number;
}

export interface SetListScanOptions {
  signal?: AbortSignal;
  onProgress?: (p: { done: number; total: number; current: string }) => void;
  /** Test hooks: the real limits are generous and exist to bound a hostile or enormous stick. */
  limits?: Partial<typeof LIMITS>;
}

export const LIMITS = {
  depth: MAX_DEPTH,
  /** Directory entries looked at in total. */
  entries: 400_000,
  /** Candidate files opened. */
  files: 3_000,
  /** Largest playlist file read. Real ones are kilobytes. */
  bytes: 4 * 1024 * 1024,
  /** Entries kept per list. */
  listEntries: 100_000,
  /** Nested elements followed in a Traktor file. */
  xmlDepth: 32,
};

/** Folders that never hold set lists, or that would only repeat what is already known. */
const SKIP_DIRS = new Set([
  'system volume information',
  '$recycle.bin',
  'lost.dir',
  'found.000',
  'usbanlz',
  'rbxplorer_backups',
  'rbxplorer_safety',
]);

const WANTED = /\.(m3u8?|pls|txt|csv|crate|nml|vdjfolder)$/i;

type Kind = 'm3u' | 'pls' | 'text' | 'crate' | 'nml' | 'vdjfolder';

function kindOf(name: string): Kind | null {
  const m = /\.(m3u8?|pls|txt|csv|crate|nml|vdjfolder)$/i.exec(name);
  if (!m) return null;
  const ext = m[1].toLowerCase();
  if (ext === 'm3u' || ext === 'm3u8') return 'm3u';
  if (ext === 'txt' || ext === 'csv') return 'text';
  return ext as Kind;
}

/** UTF-8 (with or without BOM), UTF-16 with a BOM, else windows-1252. Never throws. */
export function decodeText(bytes: Uint8Array): string {
  try {
    if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
    if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return decodeUtf16be(bytes.subarray(2));
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    try {
      return new TextDecoder('windows-1252').decode(bytes);
    } catch {
      let s = '';
      for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
      return s;
    }
  }
}

function decodeUtf16be(bytes: Uint8Array): string {
  const parts: string[] = [];
  const units: number[] = [];
  const flush = () => {
    parts.push(String.fromCharCode(...units));
    units.length = 0;
  };
  for (let i = 0; i + 1 < bytes.length; i += 2) {
    units.push((bytes[i] << 8) | bytes[i + 1]);
    if (units.length >= 4096) flush();
  }
  flush();
  return parts.join('');
}

const baseName = (path: string) => (path.split('/').pop() ?? path).replace(/\.[^.]*$/, '');

function lines(text: string): string[] {
  return text.split(/\r\n|\r|\n/);
}

function parseM3u(text: string, max: number): string[] {
  const out: string[] = [];
  for (const raw of lines(text)) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || /^https?:/i.test(line)) continue;
    out.push(line);
    if (out.length >= max) break;
  }
  return out;
}

function parsePls(text: string, max: number): string[] {
  const numbered: [number, string][] = [];
  for (const raw of lines(text)) {
    const m = /^\s*File(\d+)\s*=\s*(.*?)\s*$/i.exec(raw);
    if (m && m[2] && !/^https?:/i.test(m[2])) numbered.push([Number(m[1]), m[2]]);
    if (numbered.length >= max) break;
  }
  return numbered.sort((a, b) => a[0] - b[0]).map((n) => n[1]);
}

const AUDIO_END = /\.(mp3|wav|aiff?|flac|m4a|aac|ogg|oga|opus|wma|alac|mp4)$/i;
const looksLikePath = (s: string) => /[\\/]/.test(s) && AUDIO_END.test(s);

/** One CSV line into fields, honouring double quotes ("" is a literal quote). */
function splitCsv(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out;
}

/**
 * rekordbox and CDJ-style track lists as text: tab separated, or CSV. Only taken
 * when most lines clearly hold a path to an audio file, so notes and readmes pass by.
 */
function parseTextList(text: string, max: number): string[] {
  const out: string[] = [];
  let nonBlank = 0;
  for (const raw of lines(text)) {
    const line = raw.trim();
    if (!line) continue;
    nonBlank++;
    if (nonBlank > max * 2) break;
    const cells = new Set<string>();
    if (line.includes('\t')) for (const c of line.split('\t')) cells.add(c.trim().replace(/^"|"$/g, ''));
    else if (line.includes('"')) for (const c of splitCsv(line)) cells.add(c.trim());
    else {
      cells.add(line);
      for (const c of line.split(',')) cells.add(c.trim());
    }
    const hit = [...cells].find((c) => looksLikePath(c) && !/^https?:/i.test(c));
    if (hit) out.push(hit);
    if (out.length >= max) break;
  }
  // A list worth believing: at least two paths, and paths on most of its lines.
  return out.length >= 2 && out.length >= nonBlank * 0.5 ? out : [];
}

/** Serato: chunks of a 4-byte tag and a big-endian u32 length. `otrk` holds `ptrk`, a UTF-16BE path. */
function parseCrate(bytes: Uint8Array, max: number): { entries: string[]; truncated: boolean } {
  const entries: string[] = [];
  let truncated = false;
  const u32 = (at: number) => ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0;
  const tag = (at: number) => String.fromCharCode(bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]);
  let pos = 0;
  while (pos + 8 <= bytes.length && entries.length < max) {
    const t = tag(pos);
    const size = u32(pos + 4);
    const start = pos + 8;
    let end = start + size;
    if (end > bytes.length) {
      truncated = true;
      end = bytes.length;
    }
    if (t === 'otrk') {
      let p = start;
      while (p + 8 <= end) {
        const it = tag(p);
        const isz = u32(p + 4);
        const iend = Math.min(p + 8 + isz, end);
        if (it === 'ptrk') {
          const path = decodeUtf16be(bytes.subarray(p + 8, iend)).replace(/\0+$/g, '').trim();
          if (path) entries.push(path);
        }
        p = p + 8 + isz;
      }
    }
    if (end >= bytes.length && truncated) break;
    pos = start + size;
  }
  return { entries, truncated };
}

/** Serato names a nested crate Parent%%Child.crate. */
function crateName(file: string): string {
  return baseName(file).split('%%').filter(Boolean).join(' / ') || baseName(file);
}

type Parser = (text: string) => Document | null;
const parseXml: Parser = (text) => {
  if (typeof DOMParser === 'undefined') return null;
  // A document type declaration could define entities that expand into gigabytes.
  if (/<!ENTITY/i.test(text)) return null;
  const doc = new DOMParser().parseFromString(text, 'text/xml');
  return doc.getElementsByTagName('parsererror').length > 0 ? null : doc;
};

function parseTraktor(text: string, file: string, limits: typeof LIMITS): SetList[] | null {
  const doc = parseXml(text);
  if (!doc) return null;
  const out: SetList[] = [];
  const playlists = doc.getElementsByTagName('PLAYLISTS')[0];
  if (!playlists) return [];
  const walk = (node: Element, trail: string[], depth: number) => {
    if (depth > limits.xmlDepth) return;
    for (const child of Array.from(node.children)) {
      // A folder keeps its playlists in a SUBNODES element; look through it.
      if (child.tagName === 'SUBNODES') {
        walk(child, trail, depth + 1);
        continue;
      }
      if (child.tagName !== 'NODE') continue;
      const name = child.getAttribute('NAME') ?? '';
      const type = (child.getAttribute('TYPE') ?? '').toUpperCase();
      if (type === 'PLAYLIST') {
        const entries: string[] = [];
        for (const key of Array.from(child.getElementsByTagName('PRIMARYKEY'))) {
          const k = key.getAttribute('KEY');
          if (k) entries.push(k);
          if (entries.length >= limits.listEntries) break;
        }
        if (entries.length > 0) out.push({ name: [...trail, name].filter(Boolean).join(' / ') || baseName(file), source: 'traktor', file, entries });
      } else {
        walk(child, name && name !== '$ROOT' ? [...trail, name] : trail, depth + 1);
      }
    }
  };
  walk(playlists, [], 0);
  return out;
}

const XML_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function unescapeXml(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
    }
    return XML_ENTITIES[e.toLowerCase()] ?? m;
  });
}

/** VirtualDJ writes loose XML (unescaped ampersands are common), so this reads the attribute rather than the document. */
function parseVdjFolder(text: string, max: number): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/<song\b[^>]*?\bpath\s*=\s*"([^"]*)"/gi)) {
    const p = unescapeXml(m[1]).trim();
    if (p) out.push(p);
    if (out.length >= max) break;
  }
  return out;
}

interface Candidate {
  handle: FileSystemFileHandle;
  path: string;
  kind: Kind;
}

/**
 * Walk the drive for playlist files and read them. Read-only and bounded. Audio
 * is skipped by its extension without being opened, and folders that cannot
 * hold set lists are not entered. Throws only AbortError, when `signal` aborts.
 */
export async function findSetLists(root: FileSystemDirectoryHandle, options: SetListScanOptions = {}): Promise<SetListScan> {
  const limits = { ...LIMITS, ...options.limits };
  const { signal } = options;
  const notes: string[] = [];
  const candidates: Candidate[] = [];
  let seen = 0;
  let hitEntries = false;
  let hitDepth = false;
  let hitFiles = false;

  // Breadth first and iterative: no recursion depth to blow, and the nearest folders are read first.
  let level: { dir: FileSystemDirectoryHandle; path: string }[] = [{ dir: root, path: '' }];
  for (let depth = 0; level.length > 0; depth++) {
    const next: typeof level = [];
    for (const { dir, path } of level) {
      checkAbort(signal);
      try {
        for await (const [name, handle] of entriesOf(dir)) {
          checkAbort(signal);
          if (++seen > limits.entries) {
            hitEntries = true;
            break;
          }
          if (handle.kind === 'directory') {
            const lower = name.toLowerCase();
            if (SKIP_DIRS.has(lower)) continue;
            if (name.startsWith('.') && lower !== '_serato_') continue;
            if (depth + 1 > limits.depth) {
              hitDepth = true;
              continue;
            }
            next.push({ dir: handle as FileSystemDirectoryHandle, path: `${path}/${name}` });
            continue;
          }
          if (name.startsWith('.') || !WANTED.test(name) || isAudioFileName(name)) continue;
          const kind = kindOf(name);
          if (!kind) continue;
          const full = `${path}/${name}`;
          // Serato crates are only meaningful inside _Serato_/Subcrates (SmartCrates are rules, not tracks).
          if (kind === 'crate' && !/\/_serato_\/subcrates\//i.test(full)) continue;
          if (candidates.length >= limits.files) {
            hitFiles = true;
            continue;
          }
          candidates.push({ handle: handle as FileSystemFileHandle, path: full, kind });
        }
      } catch (err) {
        if ((err as { name?: string } | null)?.name === 'AbortError') throw err;
        notes.push(`${path || '/'}: this folder could not be listed, so playlist files in it were not looked for.`);
      }
      if (hitEntries) break;
    }
    if (hitEntries) break;
    level = next;
  }
  if (hitEntries) notes.push('The drive has more files than the search will look through; the rest of it was not searched for playlist files.');
  if (hitDepth) notes.push('Some folders are nested too deeply to search and were skipped.');
  if (hitFiles) notes.push(`More than ${limits.files} possible playlist files were found; only the first ${limits.files} were read.`);

  const lists: SetList[] = [];
  const seenKey = new Set<string>();
  let filesRead = 0;
  for (let i = 0; i < candidates.length; i++) {
    checkAbort(signal);
    const c = candidates[i];
    options.onProgress?.({ done: i, total: candidates.length, current: c.path });
    let bytes: Uint8Array;
    try {
      const file = await c.handle.getFile();
      if (file.size > limits.bytes) {
        notes.push(`${c.path}: too large to be a playlist file (${Math.round(file.size / 1024 / 1024)} MB); skipped.`);
        continue;
      }
      bytes = new Uint8Array(await file.arrayBuffer());
      filesRead++;
    } catch {
      notes.push(`${c.path}: could not be read.`);
      continue;
    }
    try {
      const found = readCandidate(c, bytes, limits, notes);
      for (const list of found) {
        if (list.entries.length === 0) continue;
        const key = `${list.source}\u0000${list.name}\u0000${list.entries.join('\u0000')}`;
        if (seenKey.has(key)) continue;
        seenKey.add(key);
        lists.push(list);
      }
    } catch {
      notes.push(`${c.path}: could not be understood as a playlist; skipped.`);
    }
  }
  options.onProgress?.({ done: candidates.length, total: candidates.length, current: '' });
  return { lists, notes, filesRead };
}

function readCandidate(c: Candidate, bytes: Uint8Array, limits: typeof LIMITS, notes: string[]): SetList[] {
  const one = (source: SetListSource, entries: string[], name = baseName(c.path)): SetList[] => [{ name, source, file: c.path, entries }];
  switch (c.kind) {
    case 'm3u':
      return one('m3u', parseM3u(decodeText(bytes), limits.listEntries));
    case 'pls':
      return one('pls', parsePls(decodeText(bytes), limits.listEntries));
    case 'text':
      return one('text', parseTextList(decodeText(bytes), limits.listEntries));
    case 'vdjfolder':
      return one('virtualdj', parseVdjFolder(decodeText(bytes), limits.listEntries));
    case 'crate': {
      const { entries, truncated } = parseCrate(bytes, limits.listEntries);
      if (truncated) notes.push(`${c.path}: the crate file ends early (it was never finished or the drive lost its end); the tracks before that point were used.`);
      return one('serato', entries, crateName(c.path));
    }
    case 'nml': {
      const parsed = parseTraktor(decodeText(bytes), c.path, limits);
      if (parsed === null) notes.push(`${c.path}: could not be read as a Traktor collection; skipped.`);
      return parsed ?? [];
    }
  }
}

// ---------------------------------------------------------------------------
// Matching
// ---------------------------------------------------------------------------

export interface MatchedSetList {
  name: string;
  source: SetListSource;
  file: string;
  /** Track ids in the order the list had them. A track listed twice appears once. */
  trackIds: number[];
  /** Entries in the file. */
  total: number;
  /** Entries that matched a track. */
  matched: number;
  /** Entry text, as written, for each entry that matched no track. */
  unmatched: string[];
  /** Entry text for entries that fit more than one track equally well, and so were not guessed. */
  ambiguous: string[];
}

/** The key a path is compared by, with any drive or volume prefix removed. */
export function pathKey(raw: string): string {
  let p = raw.trim();
  if (/^file:\/\//i.test(p)) {
    p = p.replace(/^file:\/\/(localhost)?/i, '');
    try {
      p = decodeURIComponent(p);
    } catch {
      p = p.replace(/%([0-9a-f]{2})/gi, (_m, h: string) => String.fromCharCode(parseInt(h, 16)));
    }
    p = p.replace(/^\/([a-z]:)/i, '$1'); // file:///C:/x
  }
  p = p.replace(/\/:/g, '/'); // Traktor: Volume/:dir/:file
  p = p.replace(/\\/g, '/').replace(/\/{2,}/g, '/');
  p = p.replace(/^\/?volumes\/[^/]+(?=\/)/i, '').replace(/^[a-z]:(?=\/|$)/i, '');
  return normalisePath(p);
}

const lastSegments = (key: string, n: number): string | null => {
  const parts = key.split('/').filter(Boolean);
  return parts.length >= n ? parts.slice(-n).join('/') : null;
};

function index(tracks: Track[], keyOf: (key: string) => string | null): Map<string, number[]> {
  const map = new Map<string, number[]>();
  for (const t of tracks) {
    const k = keyOf(pathKey(t.filePath));
    if (k === null) continue;
    const ids = map.get(k);
    if (ids) ids.push(t.id);
    else map.set(k, [t.id]);
  }
  return map;
}

/**
 * Map each entry to a track. In order, stopping at the first tier that has any
 * hit: full path, last three segments, last two, file name alone. A tier with
 * more than one candidate makes the entry ambiguous and it is NOT guessed.
 * Lists with no match at all are dropped.
 */
export function matchSetLists(lists: SetList[], tracks: Track[]): MatchedSetList[] {
  const tiers = [
    index(tracks, (k) => k),
    index(tracks, (k) => lastSegments(k, 3)),
    index(tracks, (k) => lastSegments(k, 2)),
    index(tracks, (k) => lastSegments(k, 1)),
  ];
  const keyers: ((k: string) => string | null)[] = [(k) => k, (k) => lastSegments(k, 3), (k) => lastSegments(k, 2), (k) => lastSegments(k, 1)];
  // The 3- and 2-segment tiers apply only where the entry has that many segments and
  // the path is not already fully covered by the tier above it.
  const out: MatchedSetList[] = [];
  for (const list of lists) {
    const ids: number[] = [];
    const inList = new Set<number>();
    const unmatched: string[] = [];
    const ambiguous: string[] = [];
    let matched = 0;
    for (const entry of list.entries) {
      const key = pathKey(entry);
      let verdict: 'none' | 'ambiguous' | number = 'none';
      for (let t = 0; t < tiers.length; t++) {
        const k = keyers[t](key);
        if (k === null) continue;
        const hits = tiers[t].get(k);
        if (!hits) continue;
        // Distinct tracks only: a track present twice with the same path is the same file.
        verdict = hits.length === 1 ? hits[0] : 'ambiguous';
        break;
      }
      if (verdict === 'none') unmatched.push(entry);
      else if (verdict === 'ambiguous') ambiguous.push(entry);
      else {
        matched++;
        if (!inList.has(verdict)) {
          inList.add(verdict);
          ids.push(verdict);
        }
      }
    }
    if (matched === 0) continue;
    out.push({ name: list.name, source: list.source, file: list.file, trackIds: ids, total: list.entries.length, matched, unmatched, ambiguous });
  }
  return out;
}

// ---------------------------------------------------------------------------
// The recovery hook
// ---------------------------------------------------------------------------

type Family = 'serato' | 'traktor' | 'virtualdj' | 'files';
const familyOf = (s: SetListSource): Family => (s === 'serato' || s === 'traktor' || s === 'virtualdj' ? s : 'files');
const FOLDER: Record<Family, string> = {
  serato: 'From Serato crates',
  traktor: 'From Traktor playlists',
  virtualdj: 'From VirtualDJ lists',
  files: 'From playlist files',
};
const WHERE: Record<Family, string> = {
  serato: 'Serato crate files',
  traktor: 'Traktor collection files',
  virtualdj: 'VirtualDJ list files',
  files: 'playlist files',
};
const COMBINED_FOLDER = 'Playlists found on the drive';

export interface SetListOutcome {
  /** The library with the found playlists added. The input is not modified. */
  db: RekordboxDatabase;
  /** One honest sentence for the summary. */
  sentence: string;
  /** Per-list detail for the source notes. */
  notes: string[];
  /** Name of each top-level folder added. */
  folders: string[];
  playlists: number;
}

function maxPlaylistId(list: Playlist[]): number {
  let max = 0;
  const stack = [...list];
  while (stack.length > 0) {
    const p = stack.pop()!;
    if (p.id > max) max = p.id;
    stack.push(...p.children);
  }
  return max;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * Add matched set lists to a library under their own top-level folder. Existing
 * playlists are never touched, merged into or replaced. Pure: returns a new database.
 */
export function addSetListPlaylists(db: RekordboxDatabase, matched: MatchedSetList[], scanNotes: string[] = []): SetListOutcome | undefined {
  if (matched.length === 0) return undefined;
  let nextId = maxPlaylistId(db.playlists) + 1;
  const byFamily = new Map<Family, MatchedSetList[]>();
  for (const m of matched) {
    const f = familyOf(m.source);
    byFamily.set(f, [...(byFamily.get(f) ?? []), m]);
  }
  const families = [...byFamily.keys()];
  const makeFolder = (name: string, parentId: number | null): Playlist => ({ id: nextId++, name, parentId, isFolder: true, children: [], trackIds: [] });
  const makeList = (m: MatchedSetList, parentId: number): Playlist => ({ id: nextId++, name: m.name, parentId, isFolder: false, children: [], trackIds: [...m.trackIds] });

  let top: Playlist;
  if (families.length === 1) {
    top = makeFolder(FOLDER[families[0]], null);
    for (const m of byFamily.get(families[0])!) top.children.push(makeList(m, top.id));
  } else {
    top = makeFolder(COMBINED_FOLDER, null);
    for (const f of families) {
      const sub = makeFolder(FOLDER[f], top.id);
      for (const m of byFamily.get(f)!) sub.children.push(makeList(m, sub.id));
      top.children.push(sub);
    }
  }

  const total = matched.reduce((n, m) => n + m.total, 0);
  const unmatched = matched.reduce((n, m) => n + m.unmatched.length, 0);
  const ambiguous = matched.reduce((n, m) => n + m.ambiguous.length, 0);
  const where = families.map((f) => WHERE[f]);
  const whereText = where.length > 1 ? `${where.slice(0, -1).join(', ')} and ${where[where.length - 1]}` : where[0];
  let sentence =
    `${plural(matched.length, 'playlist was', 'playlists were')} also found in ${whereText} on the drive and added under '${top.name}'`;
  const gaps: string[] = [];
  if (unmatched > 0) gaps.push(`${unmatched} of their ${plural(total, 'track')} ${unmatched === 1 ? 'does' : 'do'} not match a track in this library`);
  if (ambiguous > 0) gaps.push(`${ambiguous} could not be told apart from other tracks with the same file name and ${ambiguous === 1 ? 'was' : 'were'} left out`);
  sentence += gaps.length > 0 ? `; ${gaps.join(', and ')}.` : '.';

  const notes: string[] = [];
  const shown = (xs: string[]) => xs.slice(0, 10).join(' | ') + (xs.length > 10 ? ` | and ${xs.length - 10} more` : '');
  for (const m of matched) {
    let line = `Set list "${m.name}" from ${m.file}: ${m.matched} of ${plural(m.total, 'entry', 'entries')} matched a track`;
    if (m.unmatched.length > 0) line += `; not found: ${shown(m.unmatched)}`;
    if (m.ambiguous.length > 0) line += `; not guessed (same name as several tracks): ${shown(m.ambiguous)}`;
    notes.push(line + '.');
  }
  notes.push(...scanNotes);

  const folders = [top.name];
  return { db: { ...db, playlists: [...db.playlists, top] }, sentence, notes, folders, playlists: matched.length };
}

/**
 * Find, match and add, in one step. Returns undefined when there is nothing to
 * add (no tracks to match against, no set lists, or none that matched). Never
 * throws except AbortError.
 */
export async function recoverSetLists(
  root: FileSystemDirectoryHandle,
  db: RekordboxDatabase,
  options: SetListScanOptions = {}
): Promise<SetListOutcome | undefined> {
  if (db.tracks.length === 0) return undefined;
  const scan = await findSetLists(root, options);
  const matched = matchSetLists(scan.lists, db.tracks);
  return addSetListPlaylists(db, matched, scan.notes);
}
