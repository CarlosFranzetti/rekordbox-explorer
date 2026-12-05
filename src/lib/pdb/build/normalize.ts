/**
 * Turns a recovered library into exactly what will be written, repairing what can
 * be repaired and saying so. Pure and deterministic: the verifier runs it again
 * on the same input to know what the file must read back as.
 */

import type { Playlist, RekordboxDatabase, Track } from '@/types/rekordbox';
import type { BuildLibrary, BuildTrack } from './types';

/** What the parser shows for a track whose artist id is 0. Written as no artist. */
export const PARSER_UNKNOWN_ARTIST = 'Unknown Artist';

export interface NormTrack {
  id: number;
  source: BuildTrack;
  title: string;
  artist: string;
  album: string;
  albumArtist: string;
  genre: string;
  key: string;
  label: string;
  composer: string;
  remixer: string;
  originalArtist: string;
  filePath: string;
  /** `YYYY-MM-DD` or '' */
  dateAdded: string;
  tempo: number;
  duration: number;
  bitrate: number;
  rating: number;
  year: number;
  strings: {
    releaseDate: string;
    mixName: string;
    analyzePath: string;
    analyzeDate: string;
    comment: string;
  };
}

export interface NormPlaylist {
  id: number;
  parentId: number;
  sortOrder: number;
  isFolder: boolean;
  name: string;
  trackIds: number[];
}

export interface NormArtwork {
  id: number;
  path: string;
}

export interface NormLibrary {
  tracks: NormTrack[];
  /** Depth-first, parents before children. */
  playlists: NormPlaylist[];
  artwork: NormArtwork[];
  repairs: string[];
  reasons: string[];
}

const MAX_U32 = 0xffffffff;
/** No real library nests folders this deep; it guards a crafted tree. */
const MAX_DEPTH = 64;

function validId(id: unknown): id is number {
  return typeof id === 'number' && Number.isInteger(id) && id > 0 && id <= MAX_U32;
}

/** Replace unpaired surrogates, which cannot survive an encode/decode round trip. */
export function wellFormed(text: unknown): { text: string; changed: boolean } {
  if (typeof text !== 'string') return { text: '', changed: text !== undefined && text !== null };
  let out = '';
  let changed = false;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      const d = i + 1 < text.length ? text.charCodeAt(i + 1) : 0;
      if (d >= 0xdc00 && d <= 0xdfff) {
        out += text[i] + text[i + 1];
        i++;
        continue;
      }
      out += '�';
      changed = true;
    } else if (c >= 0xdc00 && c <= 0xdfff) {
      out += '�';
      changed = true;
    } else {
      out += text[i];
    }
  }
  return { text: out, changed };
}

function isoDate(date: unknown): string {
  if (!(date instanceof Date)) return '';
  const time = date.getTime();
  if (!Number.isFinite(time) || time === 0) return '';
  const y = date.getUTCFullYear();
  if (y < 1000 || y > 9999) return '';
  return `${y}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
}

function num(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

export function normalizeLibrary(library: BuildLibrary | RekordboxDatabase): NormLibrary {
  const repairs: string[] = [];
  const reasons: string[] = [];
  const input = library as BuildLibrary;
  const rawTracks: BuildTrack[] = Array.isArray(input?.tracks) ? input.tracks : [];
  const rawPlaylists: Playlist[] = Array.isArray(input?.playlists) ? input.playlists : [];

  let fixedStrings = 0;
  const str = (value: unknown): string => {
    const w = wellFormed(value);
    if (w.changed) fixedStrings++;
    return w.text;
  };

  // ---- track ids: keep unique non-zero ones, give the rest fresh numbers.
  let maxId = 0;
  for (const t of rawTracks) if (t && validId(t.id) && t.id > maxId) maxId = t.id;
  const used = new Set<number>();
  /** Input id → the track that answers to it in playlists (the first one with that id). */
  const answering = new Map<number, number>();
  const tracks: NormTrack[] = [];
  let reassigned = 0;
  let pathless = 0;

  for (const t of rawTracks) {
    if (!t || typeof t !== 'object') continue;
    const filePath = str(t.filePath);
    if (filePath === '') {
      pathless++;
      continue;
    }
    let id: number;
    if (validId(t.id) && !used.has(t.id)) {
      id = t.id;
    } else {
      if (maxId >= MAX_U32) {
        reasons.push('There are more tracks than track numbers to give them.');
        break;
      }
      id = ++maxId;
      reassigned++;
    }
    used.add(id);
    if (validId(t.id) && !answering.has(t.id)) answering.set(t.id, id);

    const tempoRaw = Math.round(num(t.bpm) * 100);
    const duration = Math.round(num(t.duration));
    const bitrate = Math.round(num(t.bitrate));
    const rating = Math.round(num(t.rating));
    const year = Math.round(num(t.year));
    const artist = str(t.artist);

    tracks.push({
      id,
      source: t,
      title: str(t.title),
      artist: artist === PARSER_UNKNOWN_ARTIST ? '' : artist,
      album: str(t.album),
      albumArtist: str(t.albumArtist),
      genre: str(t.genre),
      key: str(t.key),
      label: str(t.label),
      composer: str(t.composer),
      remixer: str(t.remixer),
      originalArtist: str(t.originalArtist),
      filePath,
      dateAdded: isoDate(t.dateAdded),
      tempo: tempoRaw > 0 && tempoRaw <= 50_000 ? tempoRaw : 0,
      duration: duration > 0 && duration <= 36_000 ? duration : 0,
      bitrate: bitrate > 0 && bitrate <= 100_000 ? bitrate : 0,
      rating: rating >= 0 && rating <= 5 ? rating : 0,
      year: year >= 1900 && year <= 2200 ? year : 0,
      strings: {
        releaseDate: str(t.releaseDate),
        mixName: str(t.mixName),
        analyzePath: str(t.analyzePath),
        analyzeDate: str(t.analyzeDate),
        comment: str(t.comment),
      },
    });
  }
  if (reassigned > 0) repairs.push(`${reassigned} track(s) had a missing or repeated id and were given a new one.`);
  if (pathless > 0) repairs.push(`${pathless} track(s) had no file path and were left out: a player cannot find them.`);

  // ---- playlists: walk the tree from the roots; children arrays are the truth.
  let maxPl = 0;
  const visitAll = (list: Playlist[], seen: Set<Playlist>) => {
    for (const p of list) {
      if (!p || typeof p !== 'object' || seen.has(p)) continue;
      seen.add(p);
      if (validId(p.id) && p.id > maxPl) maxPl = p.id;
      if (Array.isArray(p.children)) visitAll(p.children, seen);
    }
  };
  visitAll(rawPlaylists, new Set());

  const playlists: NormPlaylist[] = [];
  const plUsed = new Set<number>();
  const seen = new Set<Playlist>();
  let cycles = 0;
  let plReassigned = 0;
  let unnamed = 0;
  let droppedEntries = 0;
  let folderTracks = 0;
  let tooDeep = 0;

  const walk = (list: Playlist[], parentId: number, depth: number) => {
    let sort = 0;
    for (const p of list) {
      if (!p || typeof p !== 'object') continue;
      if (seen.has(p)) {
        cycles++;
        continue;
      }
      seen.add(p);
      if (depth > MAX_DEPTH) {
        tooDeep++;
        continue;
      }
      let id: number;
      if (validId(p.id) && !plUsed.has(p.id)) id = p.id;
      else {
        id = ++maxPl;
        plReassigned++;
      }
      plUsed.add(id);
      let name = str(p.name);
      if (name === '') {
        name = 'Untitled';
        unnamed++;
      }
      const isFolder = p.isFolder === true;
      const trackIds: number[] = [];
      const rawIds = Array.isArray(p.trackIds) ? p.trackIds : [];
      if (isFolder) {
        if (rawIds.length > 0) folderTracks++;
      } else {
        for (const raw of rawIds) {
          const mapped = validId(raw) ? answering.get(raw) : undefined;
          if (mapped === undefined) droppedEntries++;
          else trackIds.push(mapped);
        }
      }
      playlists.push({ id, parentId, sortOrder: sort++, isFolder, name, trackIds });
      if (Array.isArray(p.children) && p.children.length > 0) {
        if (isFolder) walk(p.children, id, depth + 1);
        else {
          // A playlist cannot hold playlists; hang them beside it instead.
          repairs.push(`Playlist "${name}" had playlists inside it; they were moved next to it.`);
          walk(p.children, parentId, depth);
          // Re-number siblings so sort orders stay 0, 1, 2 …
          let s = 0;
          for (const x of playlists) if (x.parentId === parentId) x.sortOrder = s++;
          sort = s;
        }
      }
    }
  };
  walk(rawPlaylists, 0, 0);

  if (cycles > 0) repairs.push(`${cycles} playlist(s) appeared twice in the tree (a loop); only the first place was kept.`);
  if (tooDeep > 0) repairs.push(`${tooDeep} playlist(s) nested more than ${MAX_DEPTH} folders deep were left out.`);
  if (plReassigned > 0) repairs.push(`${plReassigned} playlist(s) had a missing or repeated id and were given a new one.`);
  if (unnamed > 0) repairs.push(`${unnamed} playlist(s) had no name and are called "Untitled".`);
  if (droppedEntries > 0) repairs.push(`${droppedEntries} playlist entr(y/ies) pointed at a track that is not in the library and were left out.`);
  if (folderTracks > 0) repairs.push(`${folderTracks} folder(s) listed tracks directly; folders cannot hold tracks, so those were left out.`);

  const artwork: NormArtwork[] = [];
  const artIds = new Set<number>();
  for (const a of Array.isArray(input?.artwork) ? input.artwork : []) {
    if (!a || !validId(a.id) || artIds.has(a.id)) continue;
    const path = str(a.path);
    if (path === '') continue;
    artIds.add(a.id);
    artwork.push({ id: a.id, path });
  }

  if (fixedStrings > 0) repairs.push(`${fixedStrings} text field(s) held broken characters, replaced with "�".`);
  return { tracks, playlists, artwork, repairs, reasons };
}

/** What the app's parser must read back from a file built from `norm`. */
export function expectedDatabase(norm: NormLibrary): RekordboxDatabase {
  const tracks: Track[] = norm.tracks.map((t) => ({
    id: t.id,
    title: t.title || 'Unknown Title',
    artist: t.artist || PARSER_UNKNOWN_ARTIST,
    album: t.album,
    genre: t.genre,
    key: t.key,
    label: t.label,
    duration: t.duration,
    bpm: t.tempo / 100,
    bitrate: t.bitrate,
    year: t.year || undefined,
    rating: t.rating,
    filePath: t.filePath,
    dateAdded: t.dateAdded ? new Date(t.dateAdded) : new Date(0),
  }));
  const byId = new Map<number, Playlist>();
  const roots: Playlist[] = [];
  for (const p of norm.playlists) {
    const node: Playlist = {
      id: p.id,
      name: p.name,
      parentId: p.parentId === 0 ? null : p.parentId,
      isFolder: p.isFolder,
      children: [],
      trackIds: [...p.trackIds],
    };
    byId.set(p.id, node);
    const parent = p.parentId === 0 ? undefined : byId.get(p.parentId);
    if (parent) parent.children.push(node);
    else roots.push(node);
  }
  return { tracks, playlists: roots };
}
