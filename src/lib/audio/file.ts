/** Resolve exported audio from either the USB root or its Contents folder. */
export async function fileAtPath(
  root: FileSystemDirectoryHandle,
  filePath: string
): Promise<File | null> {
  const parts = filePath.replace(/\\/g, '/').split('/').filter(Boolean);
  const read = async (path: string[]) => {
    const name = path[path.length - 1];
    if (!name) return null;
    try {
      let dir = root;
      for (const part of path.slice(0, -1)) {
        dir = await dir.getDirectoryHandle(part, { create: false });
      }
      return await (await dir.getFileHandle(name, { create: false })).getFile();
    } catch {
      return null;
    }
  };
  const file = await read(parts);
  if (file) return file;
  // A selected Contents folder already represents the first path segment.
  // Keep the rest of the path intact to avoid confusing duplicate filenames.
  if (parts[0]?.toLowerCase() === 'contents' && root.name.toLowerCase() === 'contents') {
    return read(parts.slice(1));
  }
  return null;
}
