import { useState, useCallback, useRef } from 'react';
import type { USBStatus, FileEntry, Playlist, Track, SortColumn, SortDirection, DriveReport } from '@/types/rekordbox';
import { 
  findRekordboxDatabase, 
  fullScanForDatabase, 
  parseRekordboxDatabase,
  parseRekordboxDatabaseFromFile,
  listDirectory 
} from '@/lib/rekordbox-parser';
import { useToast } from '@/hooks/use-toast';
import { identifyFile } from '@/lib/file-sniff';
import { checkDrive, describeCompatibility, comparePlaylists } from '@/lib/library-check';
import { readOneLibraryFromDrive } from '@/lib/onelibrary/load';
import { createVirtualRoot, isDirectoryInputSupported, looksLikeDirectoryPick } from '@/lib/virtual-fs';
import { addLooseFiles, type LooseAudio } from '@/lib/audio/loose';
import { picksAreCopied } from '@/lib/device';
import { describeLibraryDamage, describeUnreadableLibrary } from '@/lib/library-damage';
import { getSettings } from '@/hooks/useSettings';
import { canWriteToDirectory, supportsWriteAccess } from '@/lib/usb/fs';
import { runAutoBackup } from '@/lib/usb/auto-backup';
import { rememberDevice } from '@/lib/device-registry';
import type { RekordboxDatabase } from '@/types/rekordbox';

function countPlaylists(playlists: Playlist[]): number {
  let n = 0;
  for (const p of playlists) n += (p.isFolder ? 0 : 1) + countPlaylists(p.children);
  return n;
}

// Check if File System Access API is supported
export function isFileSystemAccessSupported(): boolean {
  return 'showDirectoryPicker' in window;
}

export function useRekordbox() {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  // Audio handed over file by file, where no folder can be opened (iPhone).
  const [looseAudio, setLooseAudio] = useState<LooseAudio>(() => new Map());
  const [status, setStatus] = useState<USBStatus>({ type: 'idle' });
  const [rootHandle, setRootHandle] = useState<FileSystemDirectoryHandle | null>(null);
  const [currentDirectory, setCurrentDirectory] = useState<FileSystemDirectoryHandle | null>(null);
  const [directoryPath, setDirectoryPath] = useState<string[]>([]);
  const [fileEntries, setFileEntries] = useState<FileEntry[]>([]);
  const [selectedPlaylist, setSelectedPlaylist] = useState<Playlist | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [sortColumn, setSortColumn] = useState<SortColumn>('title');
  const [sortDirection, setSortDirection] = useState<SortDirection>('asc');
  const { toast } = useToast();

  // Runs after the library is on screen. It can only ever add a toast: a backup
  // that fails must not be able to take away a library that loaded.
  const autoBackupAfterLoad = useCallback(
    async (handle: FileSystemDirectoryHandle, database: RekordboxDatabase) => {
      try {
        const { autoBackup, backupLimit, backupCues } = getSettings();
        if (!autoBackup || !canWriteToDirectory(handle)) return;

        const outcome = await runAutoBackup({
          root: handle,
          trackCount: database.tracks.length,
          playlistCount: countPlaylists(database.playlists),
          limit: backupLimit,
          analysis: backupCues,
        });

        switch (outcome.kind) {
          case 'created':
            toast({
              title: 'Backup saved on the drive',
              description:
                (outcome.verifiedVaults.length === 2
                  ? 'Two verified copies of your library are now on the drive.'
                  : 'One verified copy is on the drive; the second location could not be written.') +
                (outcome.notRotatedBecause
                  ? ` Older backups were all kept, because ${outcome.notRotatedBecause}.`
                  : '') +
                ' Open Backups to see or restore them.',
            });
            break;
          case 'skipped':
            if (outcome.reason === 'no-write-access' || outcome.reason === 'no-database') break;
            toast({ title: 'Library loaded; no backup was made', description: outcome.message });
            break;
          case 'failed':
            toast({
              title: 'Library loaded, but the backup did not happen',
              description: `Your library is fine and the library files on the drive were not changed. ${outcome.message} Open Backups to try again.`,
              variant: 'destructive',
            });
            break;
          default:
            // Already backed up. Nothing to say.
            break;
        }
      } catch (error) {
        console.error('Automatic backup error:', error);
        toast({
          title: 'Library loaded, but the backup did not happen',
          description: 'Your library is fine and the library files on the drive were not changed. Open Backups to try again.',
          variant: 'destructive',
        });
      }
    },
    [toast]
  );

  // Everything after "which folder?" is the same whether the folder came from
  // the File System Access picker or from a directory input, so the picker is
  // passed in. Both hand back something with the same read-only interface.
  const openFolder = useCallback(async (pick: () => Promise<FileSystemDirectoryHandle>) => {
    try {
      setStatus({ type: 'loading' });

      const handle = await pick();
      setRootHandle(handle);
      setCurrentDirectory(handle);
      setDirectoryPath([handle.name]);
      
      // Try to find Rekordbox database (export.pdb preferred; exportExt.pdb fallback)
      const result = await findRekordboxDatabase(handle);

      if (result.found && result.handle) {
        try {
          // iOS/small screens: keep it lightweight (skip exportExt merge)
          const isSmallScreen = window.matchMedia('(max-width: 767px)').matches;

          const baseDb = await parseRekordboxDatabase(result.handle);

          // If we loaded export.pdb from the standard location, try to also load exportExt.pdb
          // to fill in fields like BPM/Genre when they are missing in the base DB.
          let mergedDb = baseDb;

          if (!isSmallScreen) {
            try {
              const pioneerDir = await handle.getDirectoryHandle('PIONEER', { create: false });
              const rekordboxDir = await pioneerDir.getDirectoryHandle('rekordbox', { create: false });

              // Try common filename variants
              const extNames = ['exportExt.pdb', 'exportext.pdb'];
              let extHandle: FileSystemFileHandle | null = null;
              for (const n of extNames) {
                try {
                  extHandle = await rekordboxDir.getFileHandle(n, { create: false });
                  break;
                } catch {
                  // continue
                }
              }

              if (extHandle) {
                const extDb = await parseRekordboxDatabase(extHandle);
                const extById = new Map(extDb.tracks.map((t) => [t.id, t] as const));

                mergedDb = {
                  ...baseDb,
                  tracks: baseDb.tracks.map((t) => {
                    const ext = extById.get(t.id);
                    if (!ext) return t;
                    return {
                      ...t,
                      bpm: t.bpm > 0 ? t.bpm : ext.bpm,
                      genre: t.genre ? t.genre : ext.genre,
                    };
                  }),
                };
              }
            } catch (e) {
              // Non-fatal; proceed with base DB
              console.warn('Optional exportExt.pdb merge failed:', e);
            }
          }

          // Which decks will this stick actually work in? Cheap — reads sizes
          // and names only — so it runs on every load, not on request.
          const check = await checkDrive(handle);
          const drive: DriveReport = { check, compatibility: describeCompatibility(check) };

          // If the drive carries both libraries, they can disagree, and the
          // player picks based on its own age. Compare them so the user finds
          // out here rather than in a booth.
          if (check.legacy && check.oneLibrary) {
            try {
              const oneDb = await readOneLibraryFromDrive(handle, check.oneLibrary.path);
              if (oneDb) drive.playlistComparison = comparePlaylists(mergedDb, oneDb);
            } catch {
              // An unreadable OneLibrary must not stop the legacy library from
              // loading — the compatibility report already flags its presence.
            }
          }

          // A damaged file parses without complaint and comes back empty or
          // short. Say so, instead of announcing a successful load of nothing.
          const damage = await describeLibraryDamage(await result.handle.getFile(), mergedDb.tracks.length).catch(() => null);
          if (damage?.empty) {
            // The newer library on the same stick may be intact. Show that
            // rather than a dead end.
            if (check.oneLibrary) {
              try {
                const oneDb = await readOneLibraryFromDrive(handle, check.oneLibrary.path);
                if (oneDb && oneDb.tracks.length > 0) {
                  setStatus({ type: 'valid', database: oneDb, libraries: { hasLegacy: true, hasPlus: true }, drive });
                  toast({
                    title: 'Showing the newer library on this drive',
                    description:
                      'export.pdb is damaged and no tracks could be read from it, so this is OneLibrary from the same drive. Older players read only export.pdb and will not see this stick until it is re-exported.',
                    variant: 'destructive',
                  });
                  return;
                }
              } catch {
                // Fall through to the plain statement of what is wrong.
              }
            }
            setStatus({ type: 'error', message: damage.message });
            toast({ title: 'This library is damaged', description: 'No tracks could be read from it. Your music files are not affected.', variant: 'destructive' });
            return;
          }

          setStatus({
            type: 'valid',
            database: mergedDb,
            libraries: {
              hasLegacy: check.legacy !== null,
              hasPlus: check.oneLibrary !== null,
            },
            drive,
          });

          if (damage) {
            toast({ title: 'This library is incomplete', description: damage.message, variant: 'destructive' });
          } else {
            toast({
              title: 'Library loaded',
              description: `${mergedDb.tracks.length} tracks.`,
              variant: 'default',
            });
          }

          // The device registry (editor build) is a convenience; it must never
          // break loading a drive.
          void rememberDevice({
            volumeName: handle.name,
            database: mergedDb,
            libraries: { hasLegacy: check.legacy !== null, hasPlus: check.oneLibrary !== null },
          }).catch(() => {});

          // After the library is showing, never before.
          void autoBackupAfterLoad(handle, mergedDb);
        } catch (parseError) {
          console.error('Parse error:', parseError);

          const errorMessage = parseError instanceof Error ? parseError.message : 'Unknown error';

          // Show error toast for user feedback
          toast({
            title: 'This library could not be read',
            description: errorMessage,
            variant: 'destructive',
          });

          setStatus({
            type: 'error',
            message: describeUnreadableLibrary(errorMessage),
          });
        }
      } else {
        // No legacy library. That is not automatically a dead end any more — a
        // OneLibrary-only drive is a normal modern export, and the old code
        // called it "partial" because it only looked for a DeviceLibraryPlus
        // folder that rekordbox never actually writes.
        const check = await checkDrive(handle);
        const drive: DriveReport = { check, compatibility: describeCompatibility(check) };

        if (check.oneLibrary) {
          try {
            const oneDb = await readOneLibraryFromDrive(handle, check.oneLibrary.path);
            if (oneDb) {
              setStatus({
                type: 'valid',
                database: oneDb,
                libraries: { hasLegacy: false, hasPlus: true },
                drive,
              });
              void rememberDevice({
                volumeName: handle.name,
                database: oneDb,
                libraries: { hasLegacy: false, hasPlus: true },
              }).catch(() => {});
              toast({
                title: 'OneLibrary loaded',
                description: `${oneDb.tracks.length} tracks. This drive will not show up on older CDJs.`,
              });
              return;
            }
          } catch (error) {
            const message = error instanceof Error ? error.message : 'Unknown error';
            setStatus({ type: 'error', message });
            toast({ title: 'Could not read OneLibrary', description: message, variant: 'destructive' });
            return;
          }
        }

        if (result.partialMatch || check.hasPioneerFolder) {
          setStatus({
            type: 'partial',
            message: drive.compatibility.headline,
            libraries: { hasLegacy: false, hasPlus: check.oneLibrary !== null },
            drive,
          });
        } else {
          setStatus({
            type: 'invalid',
            message: result.message || 'Non-Rekordbox USB detected.',
          });
        }
      }
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        setStatus({ type: 'idle' });
        return;
      }
      console.error('Folder selection error:', error);
      
      const errorMessage = error instanceof Error ? error.message : 'Failed to access the selected folder.';
      
      // Show error toast for user feedback
      toast({
        title: "Folder Selection Error",
        description: errorMessage,
        variant: "destructive",
      });
      
      setStatus({
        type: 'error',
        message: errorMessage
      });
    }
  }, [toast, autoBackupAfterLoad]);

  // Any folder at all, with no rekordbox library needed: straight to the file
  // browser, where audio files play. The same one hidden directory input serves
  // this and the library route, so a flag records which was asked for — set by
  // both callers, because a cancelled pick fires no event to clear it.
  const browseOnlyRef = useRef(false);

  // What the person has been asked to pick and has not yet handed over. Between
  // the tap and the browser's answer the page hears nothing at all — and on a
  // phone that gap is where every chosen file is copied, which can be minutes.
  // Showing what is being waited for turns "it hung" into something readable.
  const [picking, setPicking] = useState<null | 'library' | 'folder' | 'tracks'>(null);
  const stopWaiting = useCallback(() => setPicking(null), []);
  const browseFilesInputRef = useRef<HTMLInputElement>(null);

  const openFilesOnly = useCallback(async (handle: FileSystemDirectoryHandle) => {
    setRootHandle(handle);
    setCurrentDirectory(handle);
    setDirectoryPath([handle.name]);
    setSelectedPlaylist(null);
    setFileEntries(await listDirectory(handle));
    setStatus({
      type: 'valid',
      database: { tracks: [], playlists: [] },
      libraries: { hasLegacy: false, hasPlus: false },
      filesOnly: true,
    });
  }, []);

  const failToOpen = useCallback((error: unknown) => {
    if (error instanceof Error && error.name === 'AbortError') {
      setStatus({ type: 'idle' });
      return;
    }
    setStatus({
      type: 'error',
      message:
        'That folder could not be opened. Nothing in it was changed. Check the drive is still connected, then try again.',
    });
  }, []);

  const browseFolder = useCallback(async () => {
    if ('showDirectoryPicker' in window) {
      try {
        await openFilesOnly(await window.showDirectoryPicker({ mode: 'read' }));
      } catch (error) {
        failToOpen(error);
      }
      return;
    }
    // A phone copies everything it is handed, so there the unit is a few
    // tracks, not a folder. A whole folder is still on offer, by name.
    if (isDirectoryInputSupported() && folderInputRef.current && !picksAreCopied()) {
      browseOnlyRef.current = true;
      setPicking('folder');
      folderInputRef.current.click();
      return;
    }
    setPicking('tracks');
    browseFilesInputRef.current?.click();
  }, [openFilesOnly, failToOpen]);

  /** The deliberate version: a whole folder, even where that is slow. */
  const browseWholeFolder = useCallback(() => {
    if (!folderInputRef.current) return;
    browseOnlyRef.current = true;
    setPicking('folder');
    folderInputRef.current.click();
  }, []);

  const handleBrowseFilesInput = useCallback(async (event: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(event.target.files ?? []);
    event.target.value = '';
    setPicking(null);
    if (picked.length === 0) return;
    try {
      // Loose files simply become the contents of the root.
      await openFilesOnly(createVirtualRoot(picked));
    } catch (error) {
      failToOpen(error);
    }
  }, [openFilesOnly, failToOpen]);

  /** The folder already open turned out not to hold a library. Browse it anyway. */
  const browseCurrentFolder = useCallback(async () => {
    if (!rootHandle) return;
    try {
      await openFilesOnly(rootHandle);
    } catch (error) {
      failToOpen(error);
    }
  }, [rootHandle, openFilesOnly, failToOpen]);

  const selectFolder = useCallback(async () => {
    browseOnlyRef.current = false;
    if ('showDirectoryPicker' in window) {
      // Read-write only when automatic backups are on. The click that got us here
      // is the user gesture, so this is the one prompt there will be.
      const mode = getSettings().autoBackup && supportsWriteAccess() ? 'readwrite' : 'read';
      await openFolder(() => window.showDirectoryPicker({ mode }));
      return;
    }
    // Firefox and desktop Safari have no directory picker, but they do have
    // directory inputs, which is enough to read a whole stick.
    if (isDirectoryInputSupported() && folderInputRef.current) {
      setPicking('folder');
      folderInputRef.current.click();
      return;
    }
    setStatus({
      type: 'error',
      message:
        'This browser cannot open a folder. Pick the export.pdb file on its own instead — it is in PIONEER/rekordbox on the drive.',
    });
  }, [openFolder]);

  // Read the same drive again, e.g. after a restore replaced the library files.
  const reloadLibrary = useCallback(async () => {
    if (!rootHandle) return;
    setSelectedPlaylist(null);
    await openFolder(async () => rootHandle);
  }, [rootHandle, openFolder]);

  // A library the Rescue window brought back, shown in the viewer so the DJ can
  // look at it. Nothing is written: the drive is no different afterwards, and
  // the toast says so, so nobody mistakes this for a fixed stick. `root` is the
  // drive it came from (for playing the music), when there is one.
  const openRescuedLibrary = useCallback(
    (db: RekordboxDatabase, root: FileSystemDirectoryHandle | null) => {
      if (root) {
        setRootHandle(root);
        setCurrentDirectory(root);
        setDirectoryPath([root.name]);
      }
      setSelectedPlaylist(null);
      setSearchQuery('');
      setPicking(null);
      setStatus({ type: 'valid', database: db, libraries: { hasLegacy: false, hasPlus: false } });
      toast({
        title: 'This is the rescued library',
        description:
          'It is shown here only. The library on the drive has not changed; to put it back for the players, follow WHAT-TO-DO.txt in the rescue.',
      });
    },
    [toast]
  );

  const addAudioFiles = useCallback((files: ArrayLike<File>) => {
    setLooseAudio((current) => addLooseFiles(current, files));
  }, []);

  const loadFromFiles = useCallback(async (fileArray: File[]) => {
    if (fileArray.length === 0) return;
    const norm = (name: string) => name.toLowerCase();

    // On small screens (iOS/mobile), keep parsing lightweight.
    const isSmallScreen = window.matchMedia('(max-width: 767px)').matches;

    const pdbCandidates = fileArray.filter((f) => norm(f.name).endsWith('.pdb') || norm(f.name).includes('.pdb'));

    const exportFile =
      pdbCandidates.find((f) => norm(f.name) === 'export.pdb') ||
      pdbCandidates.find((f) => norm(f.name).includes('export') && !norm(f.name).includes('ext')) ||
      null;

    const exportExtFile =
      pdbCandidates.find((f) => norm(f.name) === 'exportext.pdb') ||
      pdbCandidates.find((f) => norm(f.name).includes('export') && norm(f.name).includes('ext')) ||
      null;

    const primaryFile = exportFile || exportExtFile || pdbCandidates[0] || (fileArray.length === 1 ? fileArray[0] : null);

    if (!primaryFile) {
      setStatus({
        type: 'error',
        message:
          'No export.pdb file found. Please select the Rekordbox database file (export.pdb) or a folder containing it.',
      });
      toast({
        title: 'Database Not Found',
        description: 'Please select export.pdb or exportExt.pdb (or a folder containing them).',
        variant: 'destructive',
      });
      return;
    }

    setStatus({ type: 'loading' });

    try {
      // Check what this actually is before parsing. Picking a song instead of
      // the database is the most common mistake on iOS, where there is no
      // folder picker, and the raw parser error for it is unreadable.
      const head = new Uint8Array(await primaryFile.slice(0, 256).arrayBuffer());
      const id = identifyFile(head, primaryFile.name);
      if (!id.parseable) {
        setStatus({ type: 'error', message: id.message });
        toast({ title: 'Wrong file', description: id.message, variant: 'destructive' });
        return;
      }

      const baseDb = await parseRekordboxDatabaseFromFile(primaryFile);

      // Desktop/large screens: if both are available, merge exportExt into export (for BPM/Genre completeness).
      let mergedDb = baseDb;

      if (!isSmallScreen && exportFile && exportExtFile) {
        // The extension file only fills gaps. A broken or empty one must not
        // cost the library that loaded perfectly well without it.
        try {
          const extDb = await parseRekordboxDatabaseFromFile(exportExtFile);
          const extById = new Map(extDb.tracks.map((t) => [t.id, t] as const));

          mergedDb = {
            ...baseDb,
            tracks: baseDb.tracks.map((t) => {
              const ext = extById.get(t.id);
              if (!ext) return t;
              return {
                ...t,
                bpm: t.bpm > 0 ? t.bpm : ext.bpm,
                genre: t.genre ? t.genre : ext.genre,
              };
            }),
          };
        } catch {
          mergedDb = baseDb;
        }
      }

      // A damaged file parses without complaint and comes back empty or short.
      // Say so, instead of announcing a successful load of nothing.
      const damage = await describeLibraryDamage(primaryFile, mergedDb.tracks.length);
      if (damage?.empty) {
        setStatus({ type: 'error', message: damage.message });
        toast({ title: 'This library is damaged', description: 'No tracks could be read from it. Your music files are not affected.', variant: 'destructive' });
        return;
      }

      // Anything else picked alongside the database is taken to be audio, so
      // "select everything in the folder" on a phone gives a working player.
      const others = fileArray.filter((f) => f !== exportFile && f !== exportExtFile && f !== primaryFile);
      if (others.length > 0) addAudioFiles(others);

      setStatus({ 
        type: 'valid', 
        database: mergedDb,
        libraries: { hasLegacy: true, hasPlus: false } 
      });

      if (damage) {
        toast({ title: 'This library is incomplete', description: damage.message, variant: 'destructive' });
      } else {
        toast({
          title: 'Library loaded',
          description: `${mergedDb.tracks.length} tracks.`,
          variant: 'default',
        });
      }
    } catch (parseError) {
      console.error('Parse error:', parseError);
      const errorMessage = parseError instanceof Error ? parseError.message : 'Unknown error';

      toast({
        title: 'This library could not be read',
        description: errorMessage,
        variant: 'destructive',
      });

      setStatus({
        type: 'error',
        message: describeUnreadableLibrary(errorMessage),
      });
    }
  }, [toast, addAudioFiles]);

  const handleFileInput = useCallback(async (event: React.ChangeEvent<HTMLInputElement>) => {
    // Copy before clearing: resetting the input empties the live FileList.
    const picked = Array.from(event.target.files ?? []);
    event.target.value = '';
    setPicking(null);
    await loadFromFiles(picked);
  }, [loadFromFiles]);

  const handleFolderInput = useCallback(async (event: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(event.target.files ?? []);
    event.target.value = '';
    setPicking(null);
    if (picked.length === 0) return;
    if (browseOnlyRef.current) {
      browseOnlyRef.current = false;
      // Loose files (a phone that cannot pick a folder) simply become the
      // contents of the root, so they can be browsed and played the same way.
      try {
        await openFilesOnly(createVirtualRoot(picked));
      } catch (error) {
        failToOpen(error);
      }
      return;
    }
    // A browser that ignores `webkitdirectory` answers with plain files. Those
    // carry no folder structure, so they go down the single-file route.
    if (!looksLikeDirectoryPick(picked)) {
      await loadFromFiles(picked);
      return;
    }
    await openFolder(async () => createVirtualRoot(picked));
  }, [loadFromFiles, openFolder, openFilesOnly, failToOpen]);

  const triggerFileInput = useCallback(() => {
    setPicking('library');
    fileInputRef.current?.click();
  }, []);

  const performFullScan = useCallback(async () => {
    if (!rootHandle) return;
    
    setStatus({ type: 'loading' });
    
    try {
      const result = await fullScanForDatabase(rootHandle);
      
      if (result.found && result.handle) {
        const database = await parseRekordboxDatabase(result.handle);
        setStatus({ 
          type: 'valid', 
          database,
          libraries: { hasLegacy: true, hasPlus: false }
        });
        
        // Show success toast
        toast({
          title: "Database Found",
          description: `Found and loaded ${database.tracks.length} tracks from Rekordbox database.`,
          variant: "default",
        });
      } else {
        setStatus({
          type: 'invalid',
          message: 'No export.pdb file found after full scan.'
        });
        
        // Show info toast
        toast({
          title: "Database Not Found",
          description: "No export.pdb file found after full scan.",
          variant: "destructive",
        });
      }
    } catch (error) {
      console.error('Full scan error:', error);
      
      const errorMessage = error instanceof Error ? error.message : 'Full scan failed.';
      
      // Show error toast
      toast({
        title: "Full Scan Error",
        description: errorMessage,
        variant: "destructive",
      });
      
      setStatus({
        type: 'error',
        message: errorMessage
      });
    }
  }, [rootHandle, toast]);

  const navigateToDirectory = useCallback(async (dirHandle: FileSystemDirectoryHandle, dirName: string) => {
    try {
      const entries = await listDirectory(dirHandle);
      setCurrentDirectory(dirHandle);
      setDirectoryPath(prev => [...prev, dirName]);
      setFileEntries(entries);
    } catch (error) {
      console.error('Navigation error:', error);
    }
  }, []);

  const navigateUp = useCallback(async () => {
    if (!rootHandle || directoryPath.length <= 1) return;
    
    try {
      // Navigate from root to parent of current
      let handle = rootHandle;
      const newPath = directoryPath.slice(0, -1);
      
      for (let i = 1; i < newPath.length; i++) {
        handle = await handle.getDirectoryHandle(newPath[i]);
      }
      
      const entries = await listDirectory(handle);
      setCurrentDirectory(handle);
      setDirectoryPath(newPath);
      setFileEntries(entries);
    } catch (error) {
      console.error('Navigate up error:', error);
    }
  }, [rootHandle, directoryPath]);

  const loadFileEntries = useCallback(async () => {
    if (!currentDirectory) return;
    
    try {
      const entries = await listDirectory(currentDirectory);
      setFileEntries(entries);
    } catch (error) {
      console.error('Load entries error:', error);
    }
  }, [currentDirectory]);

  const reset = useCallback(() => {
    setStatus({ type: 'idle' });
    setRootHandle(null);
    setCurrentDirectory(null);
    setDirectoryPath([]);
    setFileEntries([]);
    setSelectedPlaylist(null);
    setSearchQuery('');
    setLooseAudio(new Map());
    setPicking(null);
  }, []);

  const getFilteredTracks = useCallback((): Track[] => {
    if (status.type !== 'valid') return [];
    
    let tracks = status.database.tracks;
    
    // Filter by selected playlist
    if (selectedPlaylist && !selectedPlaylist.isFolder) {
      const trackIdSet = new Set(selectedPlaylist.trackIds);
      tracks = tracks.filter(t => trackIdSet.has(t.id));
    }
    
    // Filter by search query
    if (searchQuery.trim()) {
      const query = searchQuery.toLowerCase();
      tracks = tracks.filter(t => 
        t.title.toLowerCase().includes(query) ||
        t.artist.toLowerCase().includes(query) ||
        t.album.toLowerCase().includes(query) ||
        t.genre.toLowerCase().includes(query)
      );
    }
    
    // Sort tracks
    tracks = [...tracks].sort((a, b) => {
      let comparison = 0;
      
      switch (sortColumn) {
        case 'title':
          comparison = a.title.localeCompare(b.title);
          break;
        case 'artist':
          comparison = a.artist.localeCompare(b.artist);
          break;
        case 'album':
          comparison = a.album.localeCompare(b.album);
          break;
        case 'genre':
          comparison = a.genre.localeCompare(b.genre);
          break;
        case 'duration':
          comparison = a.duration - b.duration;
          break;
        case 'bpm':
          comparison = a.bpm - b.bpm;
          break;
        case 'key':
          // Numeric, so Camelot keys run 2A, 10A rather than 10A, 2A.
          comparison = a.key.localeCompare(b.key, undefined, { numeric: true });
          break;
        // Both of these are optional on Track, and a missing one sorts first
        // ascending — the same place an unanalysed BPM or an empty key lands.
        case 'year':
          comparison = (a.year ?? 0) - (b.year ?? 0);
          break;
        case 'label':
          comparison = (a.label ?? '').localeCompare(b.label ?? '');
          break;
      }
      
      return sortDirection === 'asc' ? comparison : -comparison;
    });
    
    return tracks;
  }, [status, selectedPlaylist, searchQuery, sortColumn, sortDirection]);

  const handleSort = useCallback((column: SortColumn) => {
    if (column === sortColumn) {
      setSortDirection(prev => prev === 'asc' ? 'desc' : 'asc');
    } else {
      setSortColumn(column);
      setSortDirection('asc');
    }
  }, [sortColumn]);

  return {
    status,
    rootHandle,
    currentDirectory,
    directoryPath,
    fileEntries,
    selectedPlaylist,
    searchQuery,
    sortColumn,
    sortDirection,
    selectFolder,
    performFullScan,
    navigateToDirectory,
    navigateUp,
    loadFileEntries,
    reset,
    setSelectedPlaylist,
    setSearchQuery,
    getFilteredTracks,
    handleSort,
    fileInputRef,
    handleFileInput,
    triggerFileInput,
    folderInputRef,
    handleFolderInput,
    browseFolder,
    browseWholeFolder,
    picking,
    stopWaiting,
    browseCurrentFolder,
    browseFilesInputRef,
    handleBrowseFilesInput,
    looseAudio,
    addAudioFiles,
    reloadLibrary,
    openRescuedLibrary
  };
}