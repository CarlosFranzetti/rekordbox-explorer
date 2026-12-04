import { matchPickedTrack } from '../virtual-fs';

/** An audio lookup failed within the folder the browser actually granted. */
export class AudioFileAccessError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AudioFileAccessError';
  }
}

/** Resolve exported audio from either the USB root or its Contents folder. */
export async function fileAtPath(
  root: FileSystemDirectoryHandle,
  filePath: string
): Promise<File> {
  const parts = filePath.replace(/\\/g, '/').split('/').filter(Boolean);
  const fold = (name: string) => name.normalize('NFC').toLowerCase();
  // A selected Contents folder already represents the first path segment.
  const relative = fold(parts[0] ?? '') === 'contents' && fold(root.name) === 'contents'
    ? parts.slice(1)
    : parts;
  let step = '';
  let reading = false;
  const read = async (path: string[]): Promise<File> => {
    step = '';
    reading = false;
    const name = path[path.length - 1];
    if (!name) throw new DOMException('No audio path in the library.', 'NotFoundError');
    let dir = root;
    for (const part of path.slice(0, -1)) {
      step = step ? `${step}/${part}` : part;
      dir = await dir.getDirectoryHandle(part, { create: false });
    }
    step = step ? `${step}/${name}` : name;
    const handle = await dir.getFileHandle(name, { create: false });
    reading = true;
    return await handle.getFile();
  };
  try {
    // Preserve exact paths for a USB that happens to be named Contents.
    if (relative !== parts) {
      try {
        return await read(parts);
      } catch (error) {
        if (!(error instanceof Error || error instanceof DOMException) || error.name !== 'NotFoundError') throw error;
      }
    }
    return await read(relative);
  } catch (error) {
    const name = error instanceof Error || error instanceof DOMException ? error.name : '';
    if (name === 'NotFoundError' && !reading) {
      const picked = matchPickedTrack(root, parts);
      if (picked) return picked;
      throw new AudioFileAccessError(
        `Selected folder: “${root.name}”. Could not find “${step || filePath}” inside it. ` +
        'Choose the Contents folder from the same USB as this library.'
      );
    }
    if (name === 'NotAllowedError' || name === 'SecurityError') {
      throw new AudioFileAccessError(
        `Access to “${root.name}/${step}” was denied. Reconnect the USB and select its Contents folder again to allow access.`
      );
    }
    throw new AudioFileAccessError(
      `The browser could not read “${root.name}/${step}” (${name || 'unknown error'}). ` +
      'Check that the USB is connected and the file opens in the Files app, then reconnect the music folder.'
    );
  }
}
