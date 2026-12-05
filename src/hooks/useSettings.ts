import { useEffect, useCallback, useSyncExternalStore } from 'react';
import type { ColorScheme } from '@/components/SettingsPanel';
import { DEFAULT_BACKUP_LIMIT, MAX_BACKUP_LIMIT, MIN_BACKUP_LIMIT } from '@/lib/usb/backup';

const STORAGE_KEY = 'rekordbox-viewer-settings';

export interface Settings {
  colorScheme: ColorScheme;
  fontSize: number;
  hiddenColumns: string[];
  /**
   * Take a backup on the drive when it is opened and its library has changed.
   * OFF by default: it is the one setting that makes this app write to a drive,
   * so it is something a person switches on, never something they discover.
   */
  autoBackup: boolean;
  /** How many backup sets to keep on a drive before the oldest is removed. */
  backupLimit: number;
  /** The person said "not now" to the first-run offer in the Backups window. */
  backupOfferDismissed: boolean;
  /**
   * Keep cue points and beat grids with each backup. OFF by default: it reads
   * every analysis file on the drive, which is slow on a big stick.
   */
  backupCues: boolean;
}

const DEFAULT_SETTINGS: Settings = {
  colorScheme: 'dark',
  fontSize: 14,
  hiddenColumns: [],
  autoBackup: false,
  backupLimit: DEFAULT_BACKUP_LIMIT,
  backupOfferDismissed: false,
  backupCues: false,
};

function sanitize(raw: Partial<Settings>): Settings {
  const merged = { ...DEFAULT_SETTINGS, ...raw };
  const limit = Number(merged.backupLimit);
  return {
    ...merged,
    autoBackup: merged.autoBackup === true,
    backupOfferDismissed: merged.backupOfferDismissed === true,
    backupCues: merged.backupCues === true,
    backupLimit: Number.isFinite(limit)
      ? Math.min(Math.max(Math.round(limit), MIN_BACKUP_LIMIT), MAX_BACKUP_LIMIT)
      : DEFAULT_BACKUP_LIMIT,
  };
}

function load(): Settings {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored) return sanitize(JSON.parse(stored));
  } catch (e) {
    console.error('Failed to load settings:', e);
  }
  return DEFAULT_SETTINGS;
}

// One store for the whole page. The settings panel and the code that opens a
// folder live in different components and must see the same `autoBackup`.
let current: Settings = load();
const listeners = new Set<() => void>();

function update(change: (prev: Settings) => Settings) {
  current = sanitize(change(current));
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(current));
  } catch (e) {
    console.error('Failed to save settings:', e);
  }
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The current settings, for code outside React (the folder picker). */
export function getSettings(): Settings {
  return current;
}

/** Test seam: forget everything and start from what storage holds. */
export function resetSettingsForTests() {
  current = load();
  listeners.forEach((listener) => listener());
}

export function useSettings() {
  const settings = useSyncExternalStore(subscribe, getSettings, getSettings);

  // Apply color scheme to document
  useEffect(() => {
    const root = document.documentElement;
    root.classList.remove('theme-dark', 'theme-light', 'theme-arctic', 'theme-midnight');
    root.classList.add(`theme-${settings.colorScheme}`);
  }, [settings.colorScheme]);

  // Apply font size to document
  useEffect(() => {
    document.documentElement.style.setProperty('--table-font-size', `${settings.fontSize}px`);
  }, [settings.fontSize]);

  const setColorScheme = useCallback((colorScheme: ColorScheme) => {
    update((prev) => ({ ...prev, colorScheme }));
  }, []);

  const setFontSize = useCallback((fontSize: number) => {
    update((prev) => ({ ...prev, fontSize }));
  }, []);

  const toggleColumnVisibility = useCallback((columnKey: string) => {
    update((prev) => {
      const isHidden = prev.hiddenColumns.includes(columnKey);
      return {
        ...prev,
        hiddenColumns: isHidden
          ? prev.hiddenColumns.filter((key) => key !== columnKey)
          : [...prev.hiddenColumns, columnKey],
      };
    });
  }, []);

  const setAutoBackup = useCallback((autoBackup: boolean) => {
    update((prev) => ({ ...prev, autoBackup }));
  }, []);

  const setBackupCues = useCallback((backupCues: boolean) => {
    update((prev) => ({ ...prev, backupCues }));
  }, []);

  const setBackupLimit = useCallback((backupLimit: number) => {
    update((prev) => ({ ...prev, backupLimit }));
  }, []);

  const dismissBackupOffer = useCallback(() => {
    update((prev) => ({ ...prev, backupOfferDismissed: true }));
  }, []);

  return {
    colorScheme: settings.colorScheme,
    fontSize: settings.fontSize,
    hiddenColumns: settings.hiddenColumns,
    autoBackup: settings.autoBackup,
    backupLimit: settings.backupLimit,
    backupOfferDismissed: settings.backupOfferDismissed,
    backupCues: settings.backupCues,
    setColorScheme,
    setFontSize,
    toggleColumnVisibility,
    setAutoBackup,
    setBackupLimit,
    setBackupCues,
    dismissBackupOffer,
  };
}
