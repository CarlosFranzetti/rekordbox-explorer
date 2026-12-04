import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act } from 'react';
import { getSettings, resetSettingsForTests, useSettings } from './useSettings';
import { cleanup, render } from '@/test/render';
import { DEFAULT_BACKUP_LIMIT, MAX_BACKUP_LIMIT, MIN_BACKUP_LIMIT } from '@/lib/usb/backup';

let hook: ReturnType<typeof useSettings>;
function Probe() {
  hook = useSettings();
  return null;
}

beforeEach(() => {
  localStorage.clear();
  resetSettingsForTests();
});
afterEach(cleanup);

describe('backup settings', () => {
  it('automatic backup is OFF until someone switches it on', () => {
    render(<Probe />);
    expect(hook.autoBackup).toBe(false);
    expect(hook.backupLimit).toBe(DEFAULT_BACKUP_LIMIT);
  });

  it('is persisted, and shared with code outside React', () => {
    render(<Probe />);
    act(() => hook.setAutoBackup(true));

    expect(getSettings().autoBackup).toBe(true);
    expect(JSON.parse(localStorage.getItem('rekordbox-viewer-settings')!).autoBackup).toBe(true);

    resetSettingsForTests(); // as after a reload: re-read from storage
    expect(getSettings().autoBackup).toBe(true);
  });

  it('turns a damaged stored value back into the safe default', () => {
    localStorage.setItem(
      'rekordbox-viewer-settings',
      JSON.stringify({ autoBackup: 'yes please', backupLimit: 'lots' })
    );
    resetSettingsForTests();
    expect(getSettings().autoBackup).toBe(false);
    expect(getSettings().backupLimit).toBe(DEFAULT_BACKUP_LIMIT);
  });

  it('keeps the limit inside what the vault accepts', () => {
    render(<Probe />);
    act(() => hook.setBackupLimit(0));
    expect(hook.backupLimit).toBe(MIN_BACKUP_LIMIT);
    act(() => hook.setBackupLimit(500));
    expect(hook.backupLimit).toBe(MAX_BACKUP_LIMIT);
  });
});
