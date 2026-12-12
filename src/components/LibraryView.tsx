import { useCallback, useDeferredValue, useState, useEffect, useMemo, useRef } from 'react';
import { Pencil } from 'lucide-react';
import { PlaylistSidebar } from './PlaylistSidebar';
import { TrackTable } from './TrackTable';
import { PlayerBar } from './PlayerBar';
import { useAudition } from '@/hooks/useAudition';
import { FileBrowser } from './FileBrowser';
import { tracksFromFolder } from '@/lib/audio/folder-tracks';
import { picksAreCopied } from '@/lib/device';
import { useMediaSession } from '@/hooks/useMediaSession';
import { usePlayerShortcuts } from '@/hooks/usePlayerShortcuts';
import { ShortcutsHelp } from './ShortcutsHelp';
import { SearchBar } from './SearchBar';
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { useSettings } from '@/hooks/useSettings';
import { useToast } from '@/hooks/use-toast';
import { usePlaylistEditor } from '@/hooks/usePlaylistEditor';
import { supportsWriteAccess } from '@/lib/usb/fs';
import { ExportMenu } from './ExportMenu';
import { PlaylistEditor } from './playlist/PlaylistEditor';
import { DevicesDialog } from './devices/DevicesDialog';
import { DriveCompatibilityBanner } from './DriveCompatibilityBanner';
import { createVirtualRoot, isDirectoryInputSupported, looksLikeDirectoryPick } from '@/lib/virtual-fs';
import { AUDIO_ACCEPT, findLoose, type LooseAudio } from '@/lib/audio/loose';
import type { RekordboxDatabase, Playlist, Track, ViewMode, SortColumn, SortDirection, FileEntry, LibraryPresence, DriveReport } from '@/types/rekordbox';

interface LibraryViewProps {
  database: RekordboxDatabase;
  libraries?: LibraryPresence;
  drive?: DriveReport;
  /** A plain folder with no rekordbox library: open on the file browser. */
  filesOnly?: boolean;
  rootHandle?: FileSystemDirectoryHandle | null;
  /** Audio picked file by file, for browsers that cannot open the drive. */
  looseAudio?: LooseAudio;
  onAddAudio?: (files: File[]) => void;
  selectedPlaylist: Playlist | null;
  onSelectPlaylist: (playlist: Playlist | null) => void;
  searchQuery: string;
  onSearchChange: (query: string) => void;
  sortColumn: SortColumn;
  sortDirection: SortDirection;
  onSort: (column: SortColumn) => void;
  filteredTracks: Track[];
  fileEntries: FileEntry[];
  directoryPath: string[];
  onNavigateToDirectory: (handle: FileSystemDirectoryHandle, name: string) => void;
  onNavigateUp: () => void;
  onLoadFileEntries: () => void;
  onReset: () => void;
  /** Read the drive again, e.g. after a restore or a playlist write replaced its library files. */
  onReloadLibrary?: () => void;
}

export function LibraryView({
  database,
  libraries,
  drive,
  filesOnly,
  rootHandle,
  looseAudio,
  onAddAudio,
  selectedPlaylist,
  onSelectPlaylist,
  searchQuery,
  onSearchChange,
  sortColumn,
  sortDirection,
  onSort,
  filteredTracks,
  fileEntries,
  directoryPath,
  onNavigateToDirectory,
  onNavigateUp,
  onLoadFileEntries,
  onReset,
  onReloadLibrary
}: LibraryViewProps) {
  const [viewMode, setViewMode] = useState<ViewMode>(filesOnly ? 'files' : 'library');
  const settings = useSettings();
  const { hiddenColumns } = settings;
  const { toast } = useToast();

  // The playlist editor (for-later only). It renders the draft, so the sidebar
  // shows unsaved work immediately; nothing reaches the drive until a commit.
  const [editorOpen, setEditorOpen] = useState(false);
  const [devicesOpen, setDevicesOpen] = useState(false);
  const editor = usePlaylistEditor(database);
  const canWrite = supportsWriteAccess() && rootHandle != null;
  const visiblePlaylists = editor.isDirty ? editor.playlists : database.playlists;

  // Load file entries when switching to files mode
  useEffect(() => {
    if (viewMode === 'files' && fileEntries.length === 0) {
      onLoadFileEntries();
    }
  }, [viewMode, fileEntries.length, onLoadFileEntries]);

  const currentPlaylistName = selectedPlaylist?.name || 'All Tracks';

  // The queue is whatever is on screen, so next/previous follow the sort and
  // filter the user is actually looking at.
  const [musicFolder, setMusicFolder] = useState<FileSystemDirectoryHandle | null>(null);
  // In the file browser the audio files of the folder on screen are the
  // queue, so next and previous walk the folder the way they walk a playlist.
  const fileTracks = useMemo(() => tracksFromFolder(fileEntries, directoryPath), [fileEntries, directoryPath]);
  const browsing = viewMode === 'files';
  const audition = useAudition(
    // Files are addressed from the folder that was opened, so the browser
    // always plays from it — a separately connected music folder is for
    // library tracks only.
    browsing ? rootHandle ?? null : musicFolder ?? rootHandle ?? null,
    browsing ? fileTracks : filteredTracks,
    looseAudio
  );
  const musicFolderInputRef = useRef<HTMLInputElement>(null);
  // A phone copies every track on the stick before anything plays, so there
  // "Add audio" (a few tracks) comes first. The whole folder stays on offer:
  // it is the only way to play straight through a library, and what is slow
  // is the person's to choose. A phone changes order and wording, never reach.
  const phone = picksAreCopied();
  const canConnectFolder = 'showDirectoryPicker' in window || isDirectoryInputSupported();
  const connectMusicFolder = async () => {
    if (!('showDirectoryPicker' in window)) {
      musicFolderInputRef.current?.click();
      return;
    }
    try {
      setMusicFolder(await window.showDirectoryPicker({ mode: 'read' }));
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') return;
      toast({
        title: 'Could not open music folder',
        description: 'Choose the USB drive or its Contents folder and allow read access.',
        variant: 'destructive',
      });
    }
  };
  // The table lags a keystroke behind on purpose: the search box stays
  // responsive and the rows are redrawn when React has a moment.
  const tableTracks = useDeferredValue(filteredTracks);
  // Stable, so the memoised table is not redrawn on every position tick.
  const play = audition.play;
  const playTrack = useCallback((track: Track) => void play(track), [play]);
  const audioInputRef = useRef<HTMLInputElement>(null);

  // Shortcut keys. See lib/shortcuts.ts for which keys and why those.
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [reveal, setReveal] = useState<{ id: number; n: number } | null>(null);
  const playingId = audition.track?.id ?? null;
  usePlayerShortcuts({
    toggle: () => void audition.toggle(),
    next: audition.next,
    previous: audition.previous,
    seekForward: () => audition.seek(Math.min(audition.duration || Infinity, audition.position + 5)),
    seekBack: () => audition.seek(Math.max(0, audition.position - 5)),
    seekForwardFar: () => audition.seek(Math.min(audition.duration || Infinity, audition.position + 30)),
    seekBackFar: () => audition.seek(Math.max(0, audition.position - 30)),
    restart: () => audition.seek(0),
    volumeUp: () => audition.setVolume((audition.muted ? 0 : audition.volume) + 0.1),
    volumeDown: () => audition.setVolume((audition.muted ? 0 : audition.volume) - 0.1),
    mute: audition.toggleMute,
    stop: audition.stop,
    search: () => {
      // The box only exists in the library view; go there first.
      setViewMode('library');
      requestAnimationFrame(() => {
        const box = document.querySelector<HTMLInputElement>('[data-library-search]');
        box?.focus();
        box?.select();
      });
    },
    reveal: () => {
      if (playingId == null) return;
      setViewMode('library');
      setReveal((r) => ({ id: playingId, n: (r?.n ?? 0) + 1 }));
    },
    help: () => setShowShortcuts(true),
  });
  // The same transport, for media keys, headsets and the lock screen.
  useMediaSession({
    track: audition.track,
    playing: audition.playing,
    position: audition.position,
    duration: audition.duration,
    hasNext: audition.hasNext,
    hasPrevious: audition.hasPrevious,
    onToggle: () => void audition.toggle(),
    onNext: audition.next,
    onPrevious: audition.previous,
    onSeek: audition.seek,
    onStop: audition.stop,
  });
  const [musicPromptDismissed, setMusicPromptDismissed] = useState(false);
  const needsMusicFolder = canConnectFolder && !rootHandle && !musicFolder &&
    !musicPromptDismissed && database.tracks.some((track) => !findLoose(looseAudio, track.filePath));

  return (
    <div className="h-screen bg-background">
      <ResizablePanelGroup direction="horizontal" className="h-full">
        <ResizablePanel defaultSize={24} minSize={16} maxSize={40} className="min-w-0">
          <PlaylistSidebar
            playlists={visiblePlaylists}
            libraries={libraries}
            rootHandle={rootHandle}
            selectedPlaylist={selectedPlaylist}
            onSelectPlaylist={onSelectPlaylist}
            viewMode={viewMode}
            onViewModeChange={setViewMode}
            trackCount={database.tracks.length}
            onReset={onReset}
            settings={settings}
            onOpenDevices={() => setDevicesOpen(true)}
            onReloadLibrary={onReloadLibrary}
          />
        </ResizablePanel>

        <ResizableHandle withHandle />

        <ResizablePanel defaultSize={76} minSize={60} className="min-w-0">
          <div className="flex h-full flex-col overflow-hidden">
            {drive && <DriveCompatibilityBanner drive={drive} />}
            {needsMusicFolder && (
              <section
                aria-label="Connect your USB for playback"
                className="flex flex-wrap items-center gap-3 border-b border-primary/30 bg-primary/10 px-4 py-3"
              >
                <div className="min-w-0 flex-1 basis-48">
                  <h2 className="text-sm font-semibold">Library loaded. Connect your music.</h2>
                  <p className="text-xs text-muted-foreground">
                    Choose the USB drive or its Contents folder once to play your tracks.
                  </p>
                </div>
                <Button onClick={() => void connectMusicFolder()}>Choose USB folder</Button>
                <Button variant="ghost" onClick={() => setMusicPromptDismissed(true)}>Not now</Button>
              </section>
            )}
            <header className="flex items-center justify-between border-b border-border bg-card px-4 py-3">
              <div className="flex min-w-0 items-center gap-4">
                <h1 className="truncate text-lg font-semibold text-foreground">
                  {viewMode === 'files' ? 'File Browser' : currentPlaylistName}
                </h1>
                {viewMode === 'library' && (
                  <span className="shrink-0 text-sm text-muted-foreground">
                    {filteredTracks.length} track{filteredTracks.length !== 1 ? 's' : ''}
                  </span>
                )}
                {editor.isDirty && (
                  <Badge variant="secondary" className="shrink-0">
                    {editor.changes.length} unsaved
                  </Badge>
                )}
              </div>

              {viewMode === 'library' && (
                <div className="flex items-center gap-2">
                  <div className="w-72 max-w-[35vw]">
                    <SearchBar value={searchQuery} onChange={onSearchChange} />
                  </div>
                  {!filesOnly && (
                    <Button
                      variant={editor.isDirty ? 'default' : 'outline'}
                      size="sm"
                      className="h-9 gap-1.5"
                      onClick={() => setEditorOpen(true)}
                      aria-label="Edit playlists"
                    >
                      <Pencil className="h-4 w-4" />
                      <span className="hidden sm:inline">Edit</span>
                    </Button>
                  )}
                  <ExportMenu
                    tracks={filteredTracks}
                    playlists={visiblePlaylists}
                    playlistName={currentPlaylistName}
                    columns={settings.exportColumns}
                    pdfPageSize={settings.pdfPageSize}
                    pdfOrientation={settings.pdfOrientation}
                    pdfIncludeNumbers={settings.pdfIncludeNumbers}
                    pdfIncludeFooter={settings.pdfIncludeFooter}
                  />
                </div>
              )}
            </header>

            <main className="flex-1 overflow-hidden" style={{ paddingBottom: 'var(--player-h, 0px)' }}>
              {viewMode === 'library' && filesOnly ? (
                <div className="flex h-full items-center justify-center p-6 text-center text-sm text-muted-foreground">
                  <p>
                    This folder has no rekordbox library, so there are no playlists to show.
                    <br />
                    <button className="mt-2 text-primary underline-offset-2 hover:underline" onClick={() => setViewMode('files')}>
                      Browse and play its files
                    </button>
                  </p>
                </div>
              ) : viewMode === 'library' ? (
                <TrackTable
                  onPlay={playTrack}
                  nowPlayingId={audition.track?.id ?? null}
                  tracks={tableTracks}
                  reveal={reveal}
                  sortColumn={sortColumn}
                  sortDirection={sortDirection}
                  onSort={onSort}
                  hiddenColumns={hiddenColumns}
                />
              ) : (
                <FileBrowser
                  onPlay={(name) => {
                    const track = fileTracks.find((t) => t.title === name);
                    if (track) void audition.play(track);
                  }}
                  nowPlaying={
                    audition.track && fileTracks.some((t) => t.id === audition.track!.id && t.filePath === audition.track!.filePath)
                      ? audition.track.title
                      : null
                  }
                  entries={fileEntries}
                  path={directoryPath}
                  onNavigate={onNavigateToDirectory}
                  onNavigateUp={onNavigateUp}
                />
              )}
            </main>
          </div>
        </ResizablePanel>
      </ResizablePanelGroup>

      <input
        ref={musicFolderInputRef}
        type="file"
        {...{ webkitdirectory: '', directory: '' }}
        multiple
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = '';
          if (!files.length) return;
          if (looksLikeDirectoryPick(files)) setMusicFolder(createVirtualRoot(files));
          else onAddAudio?.(files);
        }}
      />

      {onAddAudio && (
        <input
          ref={audioInputRef}
          type="file"
          multiple
          accept={AUDIO_ACCEPT}
          className="hidden"
          onChange={(e) => {
            // Copy before clearing: resetting the input empties the live list.
            const picked = Array.from(e.target.files ?? []);
            e.target.value = '';
            if (picked.length > 0) onAddAudio(picked);
          }}
        />
      )}

      {showShortcuts && <ShortcutsHelp onClose={() => setShowShortcuts(false)} />}

      <PlaylistEditor
        open={editorOpen}
        onOpenChange={setEditorOpen}
        editor={editor}
        tracks={database.tracks}
        root={rootHandle ?? null}
        canWrite={canWrite}
        backupLimit={settings.backupLimit}
        onCommitted={() => {
          setEditorOpen(false);
          onReloadLibrary?.();
        }}
      />

      <DevicesDialog open={devicesOpen} onOpenChange={setDevicesOpen} />

      <PlayerBar
        {...audition}
        onConnectFolder={canConnectFolder ? () => void connectMusicFolder() : undefined}
        preferFiles={phone}
        onAddAudio={onAddAudio ? () => audioInputRef.current?.click() : undefined}
        onToggle={() => void audition.toggle()}
        onSeek={audition.seek}
        onNext={audition.next}
        onPrevious={audition.previous}
        onClose={audition.stop}
        volume={audition.volume}
        muted={audition.muted}
        onVolume={audition.setVolume}
        onMute={audition.toggleMute}
      />
    </div>
  );
}
