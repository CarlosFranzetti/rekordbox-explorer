/**
 * A read-only directory handle built from an `<input webkitdirectory>` FileList.
 *
 * Only Chromium has `showDirectoryPicker`. Firefox and desktop Safari do have
 * directory inputs, and those hand back every file on the stick with its
 * `webkitRelativePath`. Wrapping that in the same handle interface the real
 * API produces means database discovery, OneLibrary loading, the compatibility
 * check, the file browser, recovery and audition all work unchanged — none of
 * them has to know which kind of handle it was given.
 *
 * Only what this codebase calls is implemented: `getDirectoryHandle`,
 * `getFileHandle` -> `getFile`, `entries`/`values`/`keys`, `name`, `kind`.
 * Nothing here can write, and `create: true` is refused. That is also how the
 * backup code knows a drive was opened read-only: this handle has no
 * `removeEntry`, so `canWriteToDirectory` says no and backups are not offered.
 */

const nfc = (s: string) => s.normalize('NFC');
/** FAT32/exFAT are case-insensitive; the real API inherits that from the OS. */
const fold = (s: string) => nfc(s).toLowerCase();

// Folder inputs already supply the files. Keep them tied to their selected root
// so a failed database lookup can use their original picker paths.
const pickedFiles = new WeakMap<FileSystemDirectoryHandle, Map<string, File[]>>();

export function matchPickedTrack(root: FileSystemDirectoryHandle, parts: string[]): File | null {
  const [contents, artist] = parts.map(fold);
  if (contents !== 'contents' || parts.length < 3) return null;
  const candidates = pickedFiles.get(root)?.get(fold(parts[parts.length - 1])) ?? [];
  const suffix = '/' + parts.slice(1).map(fold).join('/');
  const exact = candidates.filter(file => ('/' + fold(file.webkitRelativePath)).endsWith(suffix));
  if (exact.length) return exact.length === 1 ? exact[0] : null;

  // Album folder spelling can differ from the database. Only relax that
  // component if Contents/artist and the complete filename still identify one file.
  const sameArtist = candidates.filter(file => {
    const path = fold(file.webkitRelativePath).split('/');
    return path.slice(-4, -2).join('/') === `contents/${artist}`;
  });
  return sameArtist.length === 1 ? sameArtist[0] : null;
}

/** Directory inputs exist where `webkitdirectory` is a property of the element. */
export function isDirectoryInputSupported(): boolean {
  return typeof document !== 'undefined' && 'webkitdirectory' in document.createElement('input');
}

/**
 * True when a picked FileList really came from a directory pick. A browser that
 * ignores `webkitdirectory` (iOS Safari does) answers with plain files and no
 * relative paths, and those must go down the single-file route instead.
 */
export function looksLikeDirectoryPick(files: ArrayLike<File>): boolean {
  for (let i = 0; i < files.length; i++) {
    const rel = (files[i] as File & { webkitRelativePath?: string }).webkitRelativePath;
    if (rel && rel.includes('/')) return true;
  }
  return false;
}

function notFound(name: string): DOMException {
  return new DOMException(`A requested file or directory could not be found: ${name}`, 'NotFoundError');
}

interface DirNode {
  name: string;
  dirs: Map<string, DirNode>;
  files: Map<string, File>;
  /** NFC-exact name -> key, then case-folded name -> key. First one wins. */
  index: Map<string, string>;
  fold: Map<string, string>;
}

const newDir = (name: string): DirNode => ({
  name,
  dirs: new Map(),
  files: new Map(),
  index: new Map(),
  fold: new Map(),
});

function register(dir: DirNode, name: string) {
  const key = nfc(name);
  if (!dir.index.has(key)) dir.index.set(key, name);
  const f = fold(name);
  if (!dir.fold.has(f)) dir.fold.set(f, name);
}

/** Exact first, then case-insensitive, both NFC-normalised. */
function resolve(dir: DirNode, name: string): string | null {
  return dir.index.get(nfc(name)) ?? dir.fold.get(fold(name)) ?? null;
}

class VirtualFileHandle {
  readonly kind = 'file' as const;
  constructor(
    readonly name: string,
    private readonly file: File
  ) {}
  async getFile(): Promise<File> {
    return this.file;
  }
}

class VirtualDirectoryHandle {
  readonly kind = 'directory' as const;
  constructor(private readonly node: DirNode) {}

  get name(): string {
    return this.node.name;
  }

  async getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<VirtualDirectoryHandle> {
    if (options?.create) throw new DOMException('This folder is read-only.', 'NotAllowedError');
    const key = resolve(this.node, name);
    if (key === null) throw notFound(name);
    const child = this.node.dirs.get(key);
    if (!child) {
      throw new DOMException(`${name} is a file, not a folder.`, 'TypeMismatchError');
    }
    return new VirtualDirectoryHandle(child);
  }

  async getFileHandle(name: string, options?: { create?: boolean }): Promise<VirtualFileHandle> {
    if (options?.create) throw new DOMException('This folder is read-only.', 'NotAllowedError');
    const key = resolve(this.node, name);
    if (key === null) throw notFound(name);
    const file = this.node.files.get(key);
    if (!file) {
      throw new DOMException(`${name} is a folder, not a file.`, 'TypeMismatchError');
    }
    return new VirtualFileHandle(key, file);
  }

  async *entries(): AsyncGenerator<[string, VirtualDirectoryHandle | VirtualFileHandle]> {
    // The names as they are on the disk, not the normalised keys they are
    // looked up by. macOS writes decomposed names; anything that records a path
    // for another program (a rebuilt XML, say) has to carry the real one, or
    // that program will not find the file.
    for (const child of this.node.dirs.values()) yield [child.name, new VirtualDirectoryHandle(child)];
    for (const file of this.node.files.values()) yield [file.name, new VirtualFileHandle(file.name, file)];
  }

  async *values(): AsyncGenerator<VirtualDirectoryHandle | VirtualFileHandle> {
    for await (const [, handle] of this.entries()) yield handle;
  }

  async *keys(): AsyncGenerator<string> {
    for await (const [name] of this.entries()) yield name;
  }

  [Symbol.asyncIterator]() {
    return this.entries();
  }
}

/**
 * Build the tree in one pass over the list — a stick is 10,000+ files, so each
 * file costs a walk of its own depth and nothing more.
 *
 * `webkitRelativePath` starts with the picked folder's own name
 * (`MYUSB/PIONEER/rekordbox/export.pdb`). That first segment is the root, not a
 * child, so it is stripped and becomes the handle's `name`.
 */
export function createVirtualRoot(files: ArrayLike<File>): FileSystemDirectoryHandle {
  let rootName = '';
  const root = newDir('');
  const byName = new Map<string, File[]>();

  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
    const parts = rel.split('/').filter(Boolean);
    // A bare name has no folder in front of it; keep it directly under the root.
    if (parts.length > 1) {
      if (!rootName) rootName = parts[0];
      parts.shift();
    }
    const leaf = parts.pop();
    if (!leaf) continue;

    const filename = fold(leaf);
    const matches = byName.get(filename);
    if (matches) matches.push(file);
    else byName.set(filename, [file]);

    let dir = root;
    for (const part of parts) {
      const key = nfc(part);
      let next = dir.dirs.get(key);
      if (!next) {
        // Keyed by the NFC form so macOS-written (NFD) and typed names meet.
        next = newDir(part);
        dir.dirs.set(key, next);
        register(dir, key);
      }
      dir = next;
    }
    const leafKey = nfc(leaf);
    if (!dir.files.has(leafKey)) {
      dir.files.set(leafKey, file);
      register(dir, leafKey);
    }
  }

  root.name = rootName || 'USB';
  const handle = new VirtualDirectoryHandle(root) as unknown as FileSystemDirectoryHandle;
  pickedFiles.set(handle, byName);
  return handle;
}
