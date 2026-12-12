import { parseRekordboxDatabaseFromFile } from '../../src/lib/rekordbox-parser';

// Only export.pdb enters WebKit. The native player owns the audio URL.
const PAGE = 256 * 1024;
let chunks: Uint8Array<ArrayBuffer>[] = [];
export function append(base64: string) {
  const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
  if (bytes.length > PAGE) throw new Error('Invalid database chunk');
  chunks.push(bytes);
}

export async function library() {
  const file = new File(chunks, 'export.pdb');
  chunks = [];
  const { tracks, playlists } = await parseRekordboxDatabaseFromFile(file);
  const lists: { id: number; name: string; trackIds: number[] }[] = [];
  const pending = playlists.map(p => ({ p, prefix: '' })).reverse();
  while (pending.length) {
    const { p, prefix } = pending.pop()!;
    const name = prefix + p.name;
    if (!p.isFolder) lists.push({ id: p.id, name, trackIds: p.trackIds });
    for (const child of [...p.children].reverse()) pending.push({ p: child, prefix: name + ' / ' });
  }
  return JSON.stringify({ tracks: tracks.map(({ id, title, artist, filePath }) => ({ id, title, artist, filePath })), playlists: lists });
}
