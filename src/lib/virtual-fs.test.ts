import { describe, it, expect } from 'vitest';
import { createVirtualRoot, looksLikeDirectoryPick } from './virtual-fs';

/**
 * This is what lets Firefox and Safari read a whole stick. Everything that
 * walks a drive — database discovery, the compatibility check, the file
 * browser, the player — is handed one of these in place of a real handle, so a
 * gap here shows up somewhere else as "file not found".
 */

function picked(relativePath: string, body = 'x'): File {
  const file = new File([body], relativePath.split('/').pop()!);
  Object.defineProperty(file, 'webkitRelativePath', { value: relativePath });
  return file;
}

const database = picked('LOS02/PIONEER/rekordbox/export.pdb', 'database');

const stick = () =>
  createVirtualRoot([
    database,
    picked('LOS02/PIONEER/rekordbox/exportExt.pdb'),
    picked('LOS02/Contents/Quadrant/Afterglow.aiff', 'audio'),
    picked('LOS02/Contents/Beyonce\u0301/Halo.mp3'), // NFD, as macOS writes it
  ]);

describe('createVirtualRoot', () => {
  it('names the root after the picked folder, not as a child of it', async () => {
    const root = stick();
    expect(root.name).toBe('LOS02');
    await expect(root.getDirectoryHandle('LOS02')).rejects.toThrow();
    await expect(root.getDirectoryHandle('PIONEER')).resolves.toBeDefined();
  });

  it('walks down to a file and hands back the very file that was picked', async () => {
    const dir = await (await stick().getDirectoryHandle('PIONEER')).getDirectoryHandle('rekordbox');
    const file = await (await dir.getFileHandle('export.pdb')).getFile();
    // The same object, not a copy: nothing is read until something asks.
    expect(file).toBe(database);
  });

  // FAT and exFAT ignore case, and the database does not always agree with
  // the directory about it.
  it('finds names regardless of case, as the drive itself would', async () => {
    const dir = await (await stick().getDirectoryHandle('pioneer')).getDirectoryHandle('REKORDBOX');
    await expect(dir.getFileHandle('EXPORTEXT.PDB')).resolves.toBeDefined();
  });

  it('matches a composed name against one stored decomposed', async () => {
    const contents = await stick().getDirectoryHandle('Contents');
    const artist = await contents.getDirectoryHandle('Beyonc\u00e9'); // NFC, as rekordbox stores it
    await expect(artist.getFileHandle('Halo.mp3')).resolves.toBeDefined();
  });

  it('reports a missing entry the way the real API does', async () => {
    await expect(stick().getFileHandle('nope.txt')).rejects.toMatchObject({ name: 'NotFoundError' });
    await expect(stick().getDirectoryHandle('nope')).rejects.toMatchObject({ name: 'NotFoundError' });
  });

  it('does not confuse a file with a folder', async () => {
    await expect(stick().getFileHandle('PIONEER')).rejects.toMatchObject({ name: 'TypeMismatchError' });
  });

  it('lists folders and files with their kinds', async () => {
    const dir = await (await stick().getDirectoryHandle('PIONEER')).getDirectoryHandle('rekordbox');
    const seen: [string, string][] = [];
    for await (const [name, handle] of dir.entries()) seen.push([name, handle.kind]);
    expect(seen.sort()).toEqual([
      ['export.pdb', 'file'],
      ['exportExt.pdb', 'file'],
    ]);
    const top: string[] = [];
    for await (const name of stick().keys()) top.push(name);
    expect(top.sort()).toEqual(['Contents', 'PIONEER']);
  });

  // The promise this app makes is that it never writes to a drive.
  it('refuses anything that would create a file or folder', async () => {
    await expect(stick().getFileHandle('new.txt', { create: true })).rejects.toMatchObject({
      name: 'NotAllowedError',
    });
    await expect(stick().getDirectoryHandle('new', { create: true })).rejects.toMatchObject({
      name: 'NotAllowedError',
    });
  });

  it('copes with ten thousand files without walking the list more than once', () => {
    const many = Array.from({ length: 10_000 }, (_, i) => picked(`USB/Contents/A${i % 200}/t${i}.mp3`));
    const started = performance.now();
    createVirtualRoot(many);
    expect(performance.now() - started).toBeLessThan(2000);
  });
});

describe('looksLikeDirectoryPick', () => {
  it('recognises a real folder pick', () => {
    expect(looksLikeDirectoryPick([picked('USB/PIONEER/rekordbox/export.pdb')])).toBe(true);
  });

  // iOS ignores the directory attribute and answers with loose files.
  it('recognises plain files, which must not be treated as a drive', () => {
    expect(looksLikeDirectoryPick([new File(['x'], 'export.pdb')])).toBe(false);
    expect(looksLikeDirectoryPick([])).toBe(false);
  });
});

describe('names handed back by a virtual folder', () => {
  // A rebuilt XML wrote the composed form of a name that was decomposed on the
  // disk, so the path in it did not exist. Lookups are forgiving; listings
  // must be exact.
  it('lists files and folders under the names they have on disk', async () => {
    const decomposed = 'Café';
    const file = new File(['x'], `${decomposed}.mp3`);
    Object.defineProperty(file, 'webkitRelativePath', { value: `USB/${decomposed}/${decomposed}.mp3` });
    const root = createVirtualRoot([file]);
    const dirs: string[] = [];
    for await (const [name] of root.entries()) dirs.push(name);
    expect(dirs).toEqual([decomposed]);
    const inner = await root.getDirectoryHandle('Café'); // composed still finds it
    const names: string[] = [];
    for await (const [name, handle] of inner.entries()) names.push(name, handle.name);
    expect(names).toEqual([`${decomposed}.mp3`, `${decomposed}.mp3`]);
  });
});
