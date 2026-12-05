import { useState } from 'react';
import { ChevronRight, ChevronDown, Folder, FolderOpen, Music, ListMusic, Files, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import { cn } from '@/lib/utils';
import type { Playlist, ViewMode, LibraryPresence } from '@/types/rekordbox';
import { SettingsPanel, type ColorScheme } from './SettingsPanel';
import { RecoveryDialog } from './RecoveryDialog';
import { RebuildFromDriveDialog } from './RebuildFromDriveDialog';
import { BackupsDialog } from './backup/BackupsDialog';
import { Monitor, HelpCircle, HardDrive } from 'lucide-react';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';

interface PlaylistSidebarProps {
  playlists: Playlist[];
  libraries?: LibraryPresence;
  selectedPlaylist: Playlist | null;
  onSelectPlaylist: (playlist: Playlist | null) => void;
  viewMode: ViewMode;
  onViewModeChange: (mode: ViewMode) => void;
  trackCount: number;
  onReset: () => void;
  rootHandle?: FileSystemDirectoryHandle | null;
  colorScheme: ColorScheme;
  onColorSchemeChange: (scheme: ColorScheme) => void;
  fontSize: number;
  onFontSizeChange: (size: number) => void;
  hiddenColumns: string[];
  onToggleColumn: (key: string) => void;
  autoBackup?: boolean;
  onAutoBackupChange?: (on: boolean) => void;
  /** Read the drive again after a restore replaced its library files. */
  onReloadLibrary?: () => void;
}

interface PlaylistItemProps {
  playlist: Playlist;
  depth: number;
  selectedId: number | null;
  onSelect: (playlist: Playlist) => void;
}

function PlaylistItem({ playlist, depth, selectedId, onSelect }: PlaylistItemProps) {
  const [expanded, setExpanded] = useState(false);
  const isSelected = selectedId === playlist.id;
  const hasChildren = playlist.children.length > 0;

  return (
    <div>
      <button
        onClick={() => {
          if (playlist.isFolder && hasChildren) {
            setExpanded(!expanded);
          }
          onSelect(playlist);
        }}
        className={cn(
          "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm transition-colors",
          "hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
          isSelected && "bg-sidebar-accent text-sidebar-accent-foreground"
        )}
        style={{ paddingLeft: `${depth * 12 + 8}px` }}
      >
        {playlist.isFolder && hasChildren ? (
          expanded ? (
            <ChevronDown className="h-4 w-4 flex-shrink-0 text-muted-foreground" />
          ) : (
            <ChevronRight className="h-4 w-4 flex-shrink-0 text-muted-foreground" />
          )
        ) : (
          <span className="w-4" />
        )}
        
        {playlist.isFolder ? (
          expanded ? (
            <FolderOpen className="h-4 w-4 flex-shrink-0 text-primary" />
          ) : (
            <Folder className="h-4 w-4 flex-shrink-0 text-primary" />
          )
        ) : (
          <ListMusic className="h-4 w-4 flex-shrink-0 text-muted-foreground" />
        )}
        
        <span className="truncate">{playlist.name}</span>
        
        {!playlist.isFolder && playlist.trackIds.length > 0 && (
          <span className="ml-auto text-xs text-muted-foreground">
            {playlist.trackIds.length}
          </span>
        )}
      </button>
      
      {expanded && hasChildren && (
        <div>
          {playlist.children.map(child => (
            <PlaylistItem
              key={child.id}
              playlist={child}
              depth={depth + 1}
              selectedId={selectedId}
              onSelect={onSelect}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function countPlaylists(playlists: Playlist[]): number {
  let n = 0;
  for (const p of playlists) n += (p.isFolder ? 0 : 1) + countPlaylists(p.children);
  return n;
}

function CompatibilityIndicator({ libraries }: { libraries?: LibraryPresence }) {
  if (!libraries) return null;

  let label = "Unknown";
  let description = "Unable to determine compatibility.";
  let icon = <HelpCircle className="h-4 w-4 text-muted-foreground" />;

  if (libraries.hasLegacy && libraries.hasPlus) {
    label = "Universal";
    description = "Compatible with all Rekordbox devices (CDJ-2000/NXS/3000/Opus)";
    icon = <Monitor className="h-4 w-4 text-green-500" />;
  } else if (libraries.hasLegacy) {
    label = "Standard";
    description = "Compatible with CDJ-2000, 900, NXS, XDJ series. Not optimized for Opus-Quad.";
    icon = <Monitor className="h-4 w-4 text-blue-500" />;
  } else if (libraries.hasPlus) {
    label = "Modern";
    description = "Compatible with CDJ-3000 and Opus-Quad only. Not readable by older CDJs.";
    icon = <Monitor className="h-4 w-4 text-orange-500" />;
  }

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button className="flex items-center gap-2 px-2 py-1 text-xs cursor-pointer hover:bg-sidebar-accent rounded-md transition-colors outline-none">
          {icon}
          <span className="font-medium text-muted-foreground">{label}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent side="right" className="w-64">
        <div className="space-y-2">
          <h4 className="font-medium leading-none">Compatibility</h4>
          <p className="text-sm text-muted-foreground">{description}</p>
        </div>
      </PopoverContent>
    </Popover>
  );
}

export function PlaylistSidebar({
  playlists,
  libraries,
  selectedPlaylist,
  onSelectPlaylist,
  viewMode,
  onViewModeChange,
  trackCount,
  onReset,
  rootHandle,
  colorScheme,
  onColorSchemeChange,
  fontSize,
  onFontSizeChange,
  hiddenColumns,
  onToggleColumn,
  autoBackup,
  onAutoBackupChange,
  onReloadLibrary
}: PlaylistSidebarProps) {
  return (
    <div className="flex h-full w-full min-w-0 flex-col border-r border-sidebar-border bg-sidebar">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-sidebar-border p-3">
        <h2 className="font-semibold text-sidebar-foreground">Library</h2>
        <Button
          variant="ghost"
          size="icon"
          onClick={onReset}
          className="h-8 w-8 text-sidebar-foreground hover:bg-sidebar-accent"
          title="Change USB"
        >
          <RotateCcw className="h-4 w-4" />
        </Button>
      </div>

      {/* Navigation */}
      <ScrollArea className="flex-1">
        <div className="p-2">
          {/* All Tracks */}
          <button
            onClick={() => {
              onViewModeChange('library');
              onSelectPlaylist(null);
            }}
            className={cn(
              "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm transition-colors",
              "hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
              viewMode === 'library' && !selectedPlaylist && "bg-sidebar-accent text-sidebar-accent-foreground"
            )}
          >
            <Music className="h-4 w-4 text-primary" />
            <span>All Tracks</span>
            <span className="ml-auto text-xs text-muted-foreground">{trackCount}</span>
          </button>

          {/* Browse Files */}
          <button
            onClick={() => onViewModeChange('files')}
            className={cn(
              "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm transition-colors",
              "hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
              viewMode === 'files' && "bg-sidebar-accent text-sidebar-accent-foreground"
            )}
          >
            <Files className="h-4 w-4 text-muted-foreground" />
            <span>Browse Files</span>
          </button>

          {/* Playlists Section */}
          {playlists.length > 0 && (
            <div className="mt-4">
              <p className="mb-2 px-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">
                Playlists
              </p>
              {playlists.map(playlist => (
                <PlaylistItem
                  key={playlist.id}
                  playlist={playlist}
                  depth={0}
                  selectedId={selectedPlaylist?.id ?? null}
                  onSelect={(p) => {
                    onViewModeChange('library');
                    onSelectPlaylist(p);
                  }}
                />
              ))}
            </div>
          )}
        </div>
      </ScrollArea>

      {/* Settings button in bottom left */}
      <div className="border-t border-sidebar-border p-2 flex items-center gap-2">
        <SettingsPanel
          colorScheme={colorScheme}
          onColorSchemeChange={onColorSchemeChange}
          fontSize={fontSize}
          onFontSizeChange={onFontSizeChange}
          hiddenColumns={hiddenColumns}
          onToggleColumn={onToggleColumn}
          autoBackup={autoBackup}
          onAutoBackupChange={onAutoBackupChange}
          rootHandle={rootHandle ?? null}
        />
        <BackupsDialog
          root={rootHandle ?? null}
          trackCount={trackCount}
          playlistCount={countPlaylists(playlists)}
          onRestored={onReloadLibrary}
        />
        <RecoveryDialog root={rootHandle ?? null} />
        <RebuildFromDriveDialog root={rootHandle ?? null} />
        <CompatibilityIndicator libraries={libraries} />
      </div>
    </div>
  );
}