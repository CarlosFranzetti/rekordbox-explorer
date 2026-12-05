import type { TagReader } from './rebuild';

/**
 * The one place the tag reader is chosen. `src/lib/tags/` (branch wip/audio-tags)
 * was not on main when this was written, so this returns "no tags" and every
 * track falls back to its file name and folders. When the real reader lands,
 * replace the body with:
 *
 *   export { readTags as defaultTagReader } from '@/lib/tags';
 */
export const defaultTagReader: TagReader = async () => ({ bytesRead: 0, warnings: ['Tag reader not installed.'] });
