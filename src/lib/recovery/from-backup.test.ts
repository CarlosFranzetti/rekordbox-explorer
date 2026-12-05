import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { attemptRecovery } from './index';
import { createBackup } from '@/lib/usb/backup';
import { MemoryFileSystem } from '@/test/fixtures/memory-fs';

/**
 * A verified backup on the same drive is a complete library. Recovery used to
 * report failure while one sat in the next folder.
 */

const real = new Uint8Array(readFileSync(resolve(__dirname, '../../test/fixtures/real/export.pdb')));
const DB = 'PIONEER/rekordbox/export.pdb';

describe('recovery from a backup this app made', () => {
  it('finds the backup when the live library has been wiped, and says how to put it back', async () => {
    const fs = new MemoryFileSystem();
    fs.seed(DB, real);
    const made = await createBackup(fs.root, { reason: 'manual', trackCount: 6, playlistCount: 2 });
    expect(made.verifiedVaults.length).toBeGreaterThan(0);

    // The drive is pulled mid-write: the live file is left as blank pages.
    fs.seed(DB, new Uint8Array(real.length));

    const report = await attemptRecovery(fs.root);
    expect(report.recovered).toBe(true);
    expect(report.best?.kind).toBe('backup');
    expect(report.best?.trackCount).toBe(6);
    expect(report.best?.playlistCount).toBe(2);
    expect(report.xml).toContain('Demo Track 1');
    expect(report.advice[0]).toMatch(/open Backups and restore/i);
  });

  it('does not offer a backup that was taken of an already-empty library', async () => {
    const fs = new MemoryFileSystem();
    fs.seed(DB, new Uint8Array(real.length));
    await createBackup(fs.root, { reason: 'manual' });
    const report = await attemptRecovery(fs.root);
    expect(report.sources.some((s) => s.kind === 'backup')).toBe(false);
  });

  it('carries on when there are no backups at all', async () => {
    const fs = new MemoryFileSystem();
    fs.seed(DB, real);
    const report = await attemptRecovery(fs.root);
    expect(report.best?.kind).toBe('legacy');
  });
});
