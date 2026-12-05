export const APP_NAME = 'Rekordbox Explorer';
export const APP_VERSION = '0.3.0';
export const APP_URL = 'https://rekordbox-explorer.vercel.app';

/**
 * Bumped when the on-USB backup vault layout changes.
 * 1: export.pdb / exportExt.pdb. 2: a snapshot may also hold OneLibrary
 * (exportLibrary.db and its -wal / -shm). Every older version still reads.
 */
export const BACKUP_FORMAT_VERSION = 2;
