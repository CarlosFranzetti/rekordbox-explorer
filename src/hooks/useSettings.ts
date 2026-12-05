import { useEffect, useCallback, useSyncExternalStore } from 'react';
import type { ColorScheme } from '@/components/SettingsPanel';
import { DEFAULT_BACKUP_LIMIT, MAX_BACKUP_LIMIT, MIN_BACKUP_LIMIT } from '@/lib/usb/backup';
import { DEFAULT_EXPORT_COLUMNS, type ExportColumn } from '@/lib/export/exporters';

const STORAGE_KEY = 'rekordbox-viewer-settings';

export const MIN_FONT_SIZE = 10;
export const MAX_FONT_SIZE = 28;

export const FONT_PRESETS = [
  { label: 'Compact', size: 11 },
  { label: 'Default', size: 14 },
  { label: 'Large', size: 18 },
  { label: 'Booth', size: 24 },
] as const;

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
  /** Columns written by the exporters (CSV, M3U, PDF...). */
  exportColumns: ExportColumn[];
  /** Paper size for PDF export. */
  pdfPageSize: 'a4' | 'letter';
  pdfOrientation: 'portrait' | 'landscape';
  pdfIncludeNumbers: boolean;
  pdfIncludeFooter: boolean;
}

const DEFAULT_SETTINGS: Settings = {
  colorScheme: 'dark',
  fontSize: 14,
  hiddenColumns: [],
  autoBackup: false,
  backupLimit: DEFAULT_BACKUP_LIMIT,
  backupOfferDismissed: false,
  backupCues: false,
  exportColumns: [...DEFAULT_EXPORT_COLUMNS],
  pdfPageSize: 'a4',
  pdfOrientation: 'portrait',
  pdfIncludeNumbers: true,
  pdfIncludeFooter: true,
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function sanitize(raw: Partial<Settings>): Settings {
  const merged = { ...DEFAULT_SETTINGS, ...raw };
  const limit = Number(merged.backupLimit);
  return {
    ...merged,
    fontSize: clamp(Number(merged.fontSize) || DEFAULT_SETTINGS.fontSize, MIN_FONT_SIZE, MAX_FONT_SIZE),
    hiddenColumns: Array.isArray(merged.hiddenColumns)
      ? merged.hiddenColumns.filter((c) => typeof c === 'string')
      : [],
    exportColumns:
      Array.isArray(merged.exportColumns) && merged.exportColumns.length > 0
        ? merged.exportColumns
        : [...DEFAULT_EXPORT_COLUMNS],
    pdfPageSize: merged.pdfPageSize === 'letter' ? 'letter' : 'a4',
    pdfOrientation: merged.pdfOrientation === 'landscape' ? 'landscape' : 'portrait',
    pdfIncludeNumbers: merged.pdfIncludeNumbers !== false,
    pdfIncludeFooter: merged.pdfIncludeFooter !== false,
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

  const adjustFontSize = useCallback((delta: number) => {
    update((prev) => ({ ...prev, fontSize: prev.fontSize + delta }));
  }, []);

  const toggleExportColumn = useCallback((columnKey: ExportColumn) => {
    update((prev) => {
      const next = prev.exportColumns.includes(columnKey)
        ? prev.exportColumns.filter((key) => key !== columnKey)
        : [...prev.exportColumns, columnKey];
      // Always leave something to export.
      return { ...prev, exportColumns: next.length > 0 ? next : prev.exportColumns };
    });
  }, []);

  const setPdfPageSize = useCallback((pdfPageSize: Settings['pdfPageSize']) => {
    update((prev) => ({ ...prev, pdfPageSize }));
  }, []);
  const setPdfOrientation = useCallback((pdfOrientation: Settings['pdfOrientation']) => {
    update((prev) => ({ ...prev, pdfOrientation }));
  }, []);
  const setPdfIncludeNumbers = useCallback((pdfIncludeNumbers: boolean) => {
    update((prev) => ({ ...prev, pdfIncludeNumbers }));
  }, []);
  const setPdfIncludeFooter = useCallback((pdfIncludeFooter: boolean) => {
    update((prev) => ({ ...prev, pdfIncludeFooter }));
  }, []);

  /** Back to the defaults for appearance and export. Backup choices are kept. */
  const resetSettings = useCallback(() => {
    update((prev) => ({
      ...DEFAULT_SETTINGS,
      autoBackup: prev.autoBackup,
      backupLimit: prev.backupLimit,
      backupOfferDismissed: prev.backupOfferDismissed,
      backupCues: prev.backupCues,
    }));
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
    exportColumns: settings.exportColumns,
    pdfPageSize: settings.pdfPageSize,
    pdfOrientation: settings.pdfOrientation,
    pdfIncludeNumbers: settings.pdfIncludeNumbers,
    pdfIncludeFooter: settings.pdfIncludeFooter,
    setColorScheme,
    setFontSize,
    adjustFontSize,
    toggleExportColumn,
    setPdfPageSize,
    setPdfOrientation,
    setPdfIncludeNumbers,
    setPdfIncludeFooter,
    resetSettings,
    toggleColumnVisibility,
    setAutoBackup,
    setBackupLimit,
    setBackupCues,
    dismissBackupOffer,
  };
}

export type SettingsApi = ReturnType<typeof useSettings>;
