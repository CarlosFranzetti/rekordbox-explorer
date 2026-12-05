/**
 * Recovery from individually picked files.
 *
 * iOS cannot hand a web page a drive: picking a whole folder makes it copy every
 * file first, which hangs on a stick full of music. A DJ on an iPhone can,
 * however, pick a handful of small files one by one. This places those files at
 * the paths `attemptRecovery` looks for, inside the same read-only virtual
 * directory the Firefox/Safari folder pick uses, so the recovery engine needs to
 * know nothing about where its bytes came from.
 *
 * Files are recognised by name first (rekordbox controls those and never varies
 * them), then by their first bytes, because an iOS picker may rename a duplicate
 * ("m 2.db") and a file shared from another app can lose its name's meaning.
 * Nothing is copied: each File keeps its own bytes and only gains a path.
 */

import { createVirtualRoot } from '@/lib/virtual-fs';
import { identifyFile } from '@/lib/file-sniff';
import { ENGINE_DB_RELPATH } from './engine';
import { readLeftover } from './leftovers';

const REKORDBOX_DIR = 'PIONEER/rekordbox';
const ENGINE_DIR = ENGINE_DB_RELPATH.slice(0, -1).join('/');

const ONELIBRARY = `${REKORDBOX_DIR}/exportLibrary.db`;
const EXPORT_PDB = `${REKORDBOX_DIR}/export.pdb`;
const EXPORT_EXT_PDB = `${REKORDBOX_DIR}/exportExt.pdb`;
const ENGINE_M = ENGINE_DB_RELPATH.join('/');

export interface RecognisedFile {
  /** The name the file was picked under. */
  file: string;
  /** The drive path it was placed at. */
  as: string;
  /** Set when the file was recognised by something other than its plain name. */
  note?: string;
}

export interface LibraryFilesRoot {
  root: FileSystemDirectoryHandle;
  recognised: RecognisedFile[];
  /** Picked files that are not library files, or lost to a better copy, with the reason. */
  ignored: string[];
}

/** Names rekordbox and Engine write, lower-cased, mapped to where they live on a stick. */
const BY_NAME: Record<string, string> = {
  'export.pdb': EXPORT_PDB,
  'exportext.pdb': EXPORT_EXT_PDB,
  'exportlibrary.db': ONELIBRARY,
  'm.db': ENGINE_M,
  'hm.db': `${ENGINE_DIR}/hm.db`,
};

/**
 * Match a picked name against the known library files, forgiving the " 2" or
 * " (1)" a picker appends to a duplicate, and keeping any -wal/-journal/-shm.
 */
function matchName(name: string): { path: string; renamed: boolean } | null {
  const lower = name.normalize('NFC').toLowerCase().trim();
  const m = /^(.*?)(?: \d+| \(\d+\))?(\.(?:db|pdb))(-wal|-journal|-shm)?(?: \d+| \(\d+\))?$/.exec(lower);
  if (!m) return null;
  const base = BY_NAME[m[1] + m[2]];
  if (!base) return null;
  return { path: base + (m[3] ?? ''), renamed: m[1] + m[2] + (m[3] ?? '') !== lower };
}

const SQLITE_MAGIC = 'SQLite format 3';

function isSqlite(bytes: Uint8Array): boolean {
  for (let i = 0; i < SQLITE_MAGIC.length; i++) if (bytes[i] !== SQLITE_MAGIC.charCodeAt(i)) return false;
  return true;
}

const PAGE = 4096;

/** What the dialog's list says for a file that is part of a library, not a whole file. */
const PIECE_NOTE = 'piece of a library';

/** A real file header: zero gap, then a table count between 9 and 64 and table 0 of type 0. */
function hasFileHeader(bytes: Uint8Array): boolean {
  if (bytes.length < 0x20) return false;
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const tables = v.getUint32(8, true);
  return v.getUint32(0, true) === 0 && tables >= 9 && tables <= 64 && v.getUint32(0x1c, true) === 0;
}

export async function rootFromLibraryFiles(files: File[]): Promise<LibraryFilesRoot> {
  interface Candidate {
    file: File;
    path: string;
    note?: string;
  }
  const placed = new Map<string, Candidate>();
  const ignored: string[] = [];

  // A slot takes one file. When two compete (the original and "m 2.db"), keep
  // the larger: a damaged copy is usually the shorter one, and the reader can
  // use every page the longer one kept.
  function claim(c: Candidate): void {
    const held = placed.get(c.path);
    if (!held) {
      placed.set(c.path, c);
      return;
    }
    const [keep, drop] = c.file.size > held.file.size ? [c, held] : [held, c];
    placed.set(c.path, keep);
    ignored.push(`${drop.file.name} — a larger copy of ${c.path} was picked as well, so this one was not used.`);
  }

  const unnamed: File[] = [];
  for (const file of files) {
    const hit = matchName(file.name);
    if (hit) claim({ file, path: hit.path, note: hit.renamed ? 'renamed by the picker' : undefined });
    else unnamed.push(file);
  }

  // Names that mean nothing: look at the bytes. Sorted so the outcome does not
  // depend on the order a picker happened to return the files in.
  unnamed.sort((a, b) => a.name.localeCompare(b.name));
  for (const file of unnamed) {
    let bytes = new Uint8Array(0);
    try {
      bytes = new Uint8Array(await file.slice(0, 64).arrayBuffer());
    } catch {
      // Unreadable: falls through to "ignored" below, with the others still used.
    }
    const kind = identifyFile(bytes, file.name).kind;

    // A piece a disk check or carving tool left (.CHK, .REC, no extension, f1234567.pdb) has no
    // header, so its first bytes can pass for anything. Read it as a piece when it holds
    // library pages and is not a whole file with its own header.
    if ((kind === 'pdb' || kind === 'unknown') && !isSqlite(bytes) && !(kind === 'pdb' && hasFileHeader(bytes))) {
      const piece = await readLeftover(file, file.name, '');
      if (piece) {
        let path = `FOUND.000/${file.name}`;
        for (let n = 2; placed.has(path); n++) path = `FOUND.000/${n}-${file.name}`;
        claim({ file, path, note: PIECE_NOTE });
        continue;
      }
    }

    if (isSqlite(bytes)) {
      // The only unencrypted SQLite library recovery reads is Engine's m.db.
      claim({ file, path: ENGINE_M, note: 'recognised as an Engine library by its contents' });
    } else if (kind === 'pdb') {
      const path = placed.has(EXPORT_PDB) ? EXPORT_EXT_PDB : EXPORT_PDB;
      claim({ file, path, note: 'recognised as a rekordbox database by its contents' });
    } else if (kind === 'unknown' && file.size >= 2 * PAGE && file.size % PAGE === 0 && !placed.has(ONELIBRARY)) {
      // Encrypted OneLibrary has no magic, but it is always whole 4096-byte pages.
      claim({ file, path: ONELIBRARY, note: 'looks like an encrypted OneLibrary database (guessed from its size)' });
    } else {
      ignored.push(`${file.name} — not a rekordbox or Engine library file.`);
    }
  }

  const kept = [...placed.values()];

  // Give each file the path it will be found at. Defining the property on the
  // File avoids copying a database that may be tens of megabytes.
  for (const c of kept) {
    Object.defineProperty(c.file, 'webkitRelativePath', { value: `USB/${c.path}`, configurable: true });
  }

  return {
    root: createVirtualRoot(kept.map((c) => c.file)),
    recognised: kept.map((c) => ({ file: c.file.name, as: c.path, ...(c.note ? { note: c.note } : {}) })),
    ignored,
  };
}
