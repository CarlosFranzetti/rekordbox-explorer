import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { rootFromLibraryFiles } from './from-files';
import { attemptRecovery } from './index';
import { buildFixturePdb } from '@/test/fixtures/pdb-fixture';

const fixture = (name: string) => new Uint8Array(readFileSync(resolve(__dirname, '../../test/fixtures', name)));
const ENGINE = fixture('engine-m.db');
const ONELIB = fixture('onelibrary-sample.db');

// jsdom's File has no arrayBuffer(); browsers all do, and the code under test uses it.
function file(name: string, input: Uint8Array | string = 'x'): File {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  const f = new File([bytes as BlobPart], name);
  const buf = (b: Uint8Array) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
  Object.defineProperty(f, 'arrayBuffer', { value: async () => buf(bytes) });
  Object.defineProperty(f, 'slice', {
    value: (start = 0, end?: number) => ({ arrayBuffer: async () => buf(bytes.subarray(start, end)) }),
  });
  return f;
}

async function pathExists(root: FileSystemDirectoryHandle, path: string): Promise<boolean> {
  try {
    let dir = root;
    const parts = path.split('/');
    const leaf = parts.pop()!;
    for (const p of parts) dir = await dir.getDirectoryHandle(p);
    await dir.getFileHandle(leaf);
    return true;
  } catch {
    return false;
  }
}

describe('rootFromLibraryFiles', () => {
  it('puts each library file where recovery looks for it', async () => {
    const files = [
      file('export.pdb', new Uint8Array(buildFixturePdb())),
      file('exportExt.pdb'),
      file('exportLibrary.db', ONELIB),
      file('exportLibrary.db-wal'),
      file('m.db', ENGINE),
      file('m.db-journal'),
      file('hm.db'),
    ];
    const { root, recognised, ignored } = await rootFromLibraryFiles(files);
    expect(ignored).toEqual([]);
    const at = Object.fromEntries(recognised.map((r) => [r.file, r.as]));
    expect(at).toEqual({
      'export.pdb': 'PIONEER/rekordbox/export.pdb',
      'exportExt.pdb': 'PIONEER/rekordbox/exportExt.pdb',
      'exportLibrary.db': 'PIONEER/rekordbox/exportLibrary.db',
      'exportLibrary.db-wal': 'PIONEER/rekordbox/exportLibrary.db-wal',
      'm.db': 'Engine Library/Database2/m.db',
      'm.db-journal': 'Engine Library/Database2/m.db-journal',
      'hm.db': 'Engine Library/Database2/hm.db',
    });
    for (const p of Object.values(at)) expect(await pathExists(root, p)).toBe(true);
  });

  it('matches names case-insensitively', async () => {
    const { recognised } = await rootFromLibraryFiles([file('EXPORT.PDB'), file('M.DB-SHM')]);
    expect(recognised.map((r) => r.as).sort()).toEqual([
      'Engine Library/Database2/m.db-shm',
      'PIONEER/rekordbox/export.pdb',
    ]);
  });

  it('understands a picker that renamed a duplicate', async () => {
    const { recognised } = await rootFromLibraryFiles([file('m 2.db', ENGINE), file('export (1).pdb')]);
    expect(recognised).toEqual([
      { file: 'm 2.db', as: 'Engine Library/Database2/m.db', note: 'renamed by the picker' },
      { file: 'export (1).pdb', as: 'PIONEER/rekordbox/export.pdb', note: 'renamed by the picker' },
    ]);
  });

  it('keeps the larger of two copies of the same file and says so', async () => {
    const { recognised, ignored } = await rootFromLibraryFiles([
      file('m.db', ENGINE.subarray(0, 4096)),
      file('m 2.db', ENGINE),
    ]);
    expect(recognised).toHaveLength(1);
    expect(recognised[0].file).toBe('m 2.db');
    expect(ignored).toHaveLength(1);
    expect(ignored[0]).toContain('m.db');
  });

  it('reports files that are not library files instead of guessing', async () => {
    const { recognised, ignored } = await rootFromLibraryFiles([
      file('holiday.jpg', new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new Array(60).fill(1)])),
      file('notes.txt', 'shopping list for the weekend gig, nothing to see here'),
      file('m.db', ENGINE),
    ]);
    expect(recognised.map((r) => r.file)).toEqual(['m.db']);
    expect(ignored.map((i) => i.split(' — ')[0]).sort()).toEqual(['holiday.jpg', 'notes.txt']);
  });

  it('recognises a SQLite file by its contents when the name says nothing', async () => {
    const { recognised } = await rootFromLibraryFiles([file('IMG_0042', ENGINE)]);
    expect(recognised).toEqual([
      expect.objectContaining({ file: 'IMG_0042', as: 'Engine Library/Database2/m.db' }),
    ]);
  });

  it('recognises a PDB by its contents, and an encrypted OneLibrary by its shape', async () => {
    const { recognised } = await rootFromLibraryFiles([
      file('copy-of-db', new Uint8Array(buildFixturePdb())),
      file('lib.bin', ONELIB),
    ]);
    expect(Object.fromEntries(recognised.map((r) => [r.file, r.as]))).toEqual({
      'copy-of-db': 'PIONEER/rekordbox/export.pdb',
      'lib.bin': 'PIONEER/rekordbox/exportLibrary.db',
    });
  });

  it('answers clearly, without throwing, when nothing is recognised', async () => {
    const none = await rootFromLibraryFiles([
      file('song.mp3', new Uint8Array([0x49, 0x44, 0x33, ...new Array(60).fill(0)])),
    ]);
    expect(none.recognised).toEqual([]);
    expect(none.ignored).toHaveLength(1);
    const empty = await rootFromLibraryFiles([]);
    expect(empty.recognised).toEqual([]);
    expect(empty.ignored).toEqual([]);
  });

  it('does not copy the file: the original bytes are what recovery reads', async () => {
    const f = file('m.db', ENGINE);
    const { root } = await rootFromLibraryFiles([f]);
    const dir = await (await root.getDirectoryHandle('Engine Library')).getDirectoryHandle('Database2');
    expect(await (await dir.getFileHandle('m.db')).getFile()).toBe(f);
  });
});

describe('recovery from picked files alone', () => {
  it('turns a lone Engine m.db, picked from a phone, into XML with its playlists', async () => {
    // The corrupt export.pdb is picked too, as it would be: recovery has to
    // survive it and still find the intact library.
    const corrupt = new Uint8Array(8192);
    corrupt.set([0, 0x10, 0, 0], 4);
    const { root } = await rootFromLibraryFiles([file('export.pdb', corrupt), file('m.db', ENGINE)]);
    const report = await attemptRecovery(root);
    expect(report.recovered).toBe(true);
    expect(report.best?.kind).toBe('engine');
    expect(report.best?.playlistCount).toBe(2);
    expect(report.best?.trackCount).toBe(3);
    expect(report.analysis).toBeUndefined(); // picked files have no USBANLZ, so nothing is read for cues
    expect(report.xml).toContain('Name="Warmup"');
    expect(report.xml).toContain('Name="Peak"');
    expect(report.xml).toContain('Name="Afterglow"');
    expect(new DOMParser().parseFromString(report.xml!, 'application/xml').querySelector('parsererror')).toBeNull();
  });
});
