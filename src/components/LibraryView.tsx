import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pencil } from 'lucide-react';
import { PlaylistSidebar } from './PlaylistSidebar';
import { DriveCompatibilityBanner } from './DriveCompatibilityBanner';
import { TrackTable } from './TrackTable';
import { PlayerBar } from './PlayerBar';
import { AUDIO_ACCEPT, addLooseFiles, type LooseAudio } from '@/lib/audio/loose';
import { tracksFromFolder } from '@/lib/audio/folder-tracks';
import { createVirtualRoot, isDirectoryInputSupported, looksLikeDirectoryPick } from '@/lib/virtual-fs';
import { toast } from '@/hooks/use-toast';
import { useAudition } from '@/hooks/useAudition';
import { FileBrowser } from './FileBrowser';
import { SearchBar } from './SearchBar';
import { ExportMenu } from './ExportMenu';
import { PlaylistEditor } from './playlist/PlaylistEditor';
import { BackupsDialog } from './backup/BackupsDialog';
import { DevicesDialog } from './devices/DevicesDialog';
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { useIsMobile } from '@/hooks/use-mobile';
import { useSettings } from '@/hooks/useSettings';
import { usePlaylistEditor } from '@/hooks/usePlaylistEditor';
import { supportsWriteAccess } from '@/lib/usb/fs';
import type {
  FileEntry,
  LibraryPresence,
  Playlist,
  RekordboxDatabase,
  SortColumn,
  SortDirection,
  Track,
  ViewMode,
  DriveReport,
} from '@/types/rekordbox';

interface LibraryViewProps {
  database: RekordboxDatabase;
  libraries?: LibraryPresence;
  drive?: DriveReport;
  rootHandle: FileSystemDirectoryHandle | null;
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
  onReload: () => void;
}

export function LibraryView({
  database,
  libraries,
  drive,
  rootHandle,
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
  onReload,
}: LibraryViewProps) {
  const [viewMode, setViewMode] = useState<ViewMode>('library');
  const [editorOpen, setEditorOpen] = useState(false);
  const [backupsOpen, setBackupsOpen] = useState(false);
  const [devicesOpen, setDevicesOpen] = useState(false);

  const isMobile = useIsMobile();
  const settings = useSettings();
  const editor = usePlaylistEditor(database);
  const canWrite = supportsWriteAccess() && rootHandle !== null;

  useEffect(() => {
    if (viewMode === 'files' && fileEntries.length === 0) onLoadFileEntries();
  }, [viewMode, fileEntries.length, onLoadFileEntries]);

  // The editor renders the draft, so the sidebar shows unsaved work immediately.
  const visiblePlaylists = editor.isDirty ? editor.playlists : database.playlists;
  const currentPlaylistName = selectedPlaylist?.name || 'All Tracks';

  // The queue is whatever is on screen, so next/previous follow the sort and
  // filter the user is actually looking at.
  const [looseAudio, setLooseAudio] = useState<LooseAudio>(() => new Map());
  const onAddAudio = (files: File[]) => setLooseAudio(previous => addLooseFiles(previous, files));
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
  const audioInputRef = useRef<HTMLInputElement>(null);
  const [musicPromptDismissed, setMusicPromptDismissed] = useState(false);
  const needsMusicFolder = canConnectFolder && !rootHandle && !musicFolder &&
    !musicPromptDismissed && looseAudio.size === 0 && database.tracks.length > 0;
  const play = audition.play;
  const playTrack = useCallback((track: Track) => void play(track), [play]);


  const sidebar = (
    <PlaylistSidebar
      playlists={visiblePlaylists}
      libraries={libraries}
      selectedPlaylist={selectedPlaylist}
      onSelectPlaylist={(playlist) => {
        onSelectPlaylist(playlist);
      }}
      viewMode={viewMode}
      onViewModeChange={(mode) => {
        setViewMode(mode);
      }}
      trackCount={database.tracks.length}
      rootHandle={rootHandle}
      onReset={onReset}
      settings={settings}
      onOpenBackups={() => {
        setBackupsOpen(true);
      }}
      onOpenDevices={() => {
        setDevicesOpen(true);
      }}
    />
  );

  const content = (
    <div className="flex h-full min-w-0 flex-col overflow-hidden">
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
      <header className="flex shrink-0 flex-col gap-2 border-b border-border bg-card px-3 py-2 sm:px-4 sm:py-3">
        <div className="flex items-center gap-2">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <h1 className="truncate text-base font-semibold text-foreground sm:text-lg">
              {viewMode === 'files' ? 'File Browser' : currentPlaylistName}
            </h1>
            {viewMode === 'library' && (
              <span className="shrink-0 text-xs text-muted-foreground sm:text-sm">
                {filteredTracks.length}
              </span>
            )}
            {editor.isDirty && (
              <Badge variant="secondary" className="shrink-0">
                {editor.changes.length} unsaved
              </Badge>
            )}
          </div>

          {viewMode === 'library' && (
            <div className="flex shrink-0 items-center gap-1.5">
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
        </div>

        {viewMode === 'library' && (
          <div className={isMobile ? 'w-full' : 'w-72 max-w-[35vw] self-end'}>
            <SearchBar value={searchQuery} onChange={onSearchChange} />
          </div>
        )}
      </header>

      <main className="min-h-0 flex-1 overflow-hidden" style={{ paddingBottom: 'var(--player-h, 0px)' }}>
        {viewMode === 'library' ? (
          <TrackTable
            onPlay={playTrack}
            nowPlayingId={audition.track?.id ?? null}
            tracks={filteredTracks}
            sortColumn={sortColumn}
            sortDirection={sortDirection}
            onSort={onSort}
            hiddenColumns={settings.hiddenColumns}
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
  );

  return (
    <div className="h-[100dvh] bg-background">
      {/*
        One layout everywhere: playlists visible beside the tracks, on a phone as
        much as on a desktop. An earlier version put the sidebar behind a
        hamburger below 768px, which is the conventional mobile pattern but the
        wrong one here — the playlist tree *is* the app, and hiding it costs a
        tap on every navigation. The panel is resizable, so anyone who wants the
        table full-width can drag it there.
      */}
      <ResizablePanelGroup direction="horizontal" className="h-full">
        <ResizablePanel
          defaultSize={isMobile ? 40 : 24}
          minSize={isMobile ? 20 : 16}
          maxSize={isMobile ? 60 : 40}
          className="min-w-0"
        >
          {sidebar}
        </ResizablePanel>
        <ResizableHandle withHandle />
        <ResizablePanel defaultSize={isMobile ? 60 : 76} minSize={isMobile ? 40 : 45} className="min-w-0">
          {content}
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
          else onAddAudio(files);
        }}
      />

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

      <PlayerBar
        {...audition}
        onConnectFolder={canConnectFolder ? () => void connectMusicFolder() : undefined}
        onAddAudio={() => audioInputRef.current?.click()}
        onToggle={() => void audition.toggle()}
        onSeek={audition.seek}
        onNext={audition.next}
        onPrevious={audition.previous}
        onClose={audition.stop}
      />

      <PlaylistEditor
        open={editorOpen}
        onOpenChange={setEditorOpen}
        editor={editor}
        tracks={database.tracks}
        root={rootHandle}
        canWrite={canWrite}
        backupLimit={settings.backupLimit}
        onCommitted={() => {
          setEditorOpen(false);
          onReload();
        }}
      />

      <BackupsDialog
        open={backupsOpen}
        onOpenChange={setBackupsOpen}
        root={rootHandle}
        canWrite={canWrite}
        backupLimit={settings.backupLimit}
        trackCount={database.tracks.length}
        playlistCount={database.playlists.length}
        onRestored={onReload}
      />

      <DevicesDialog open={devicesOpen} onOpenChange={setDevicesOpen} />
    </div>
  );
}
