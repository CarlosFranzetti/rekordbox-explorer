import { Folder, File, ArrowUp, Music, Volume2 } from 'lucide-react';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Button } from '@/components/ui/button';
import { formatFileSize } from '@/lib/rekordbox-parser';
import { isAudioFileName } from '@/lib/audio/folder-tracks';
import type { FileEntry } from '@/types/rekordbox';

interface FileBrowserProps {
  onPlay?: (name: string) => void;
  nowPlaying?: string | null;
  entries: FileEntry[];
  path: string[];
  onNavigate: (handle: FileSystemDirectoryHandle, name: string) => void;
  onNavigateUp: () => void;
}

export function FileBrowser({ entries, path, onNavigate, onNavigateUp, onPlay, nowPlaying }: FileBrowserProps) {
  const canGoUp = path.length > 1;

  return (
    <div className="flex h-full flex-col">
      {/* Path bar */}
      <div className="flex items-center gap-2 border-b border-border bg-muted/30 px-4 py-2">
        <Button
          variant="ghost"
          size="icon"
          disabled={!canGoUp}
          onClick={onNavigateUp}
          className="h-10 w-10"
          aria-label="Go up one folder"
          title="Go up one folder"
        >
          <ArrowUp className="h-4 w-4" />
        </Button>
        <div className="flex items-center gap-1 text-sm">
          {path.map((segment, index) => (
            <span key={index} className="flex items-center gap-1">
              {index > 0 && <span className="text-muted-foreground">/</span>}
              <span className={index === path.length - 1 ? 'text-foreground' : 'text-muted-foreground'}>
                {segment}
              </span>
            </span>
          ))}
        </div>
      </div>

      {/* File list */}
      <ScrollArea className="flex-1">
        <Table>
          <TableHeader className="sticky top-0 bg-background">
            <TableRow className="border-border hover:bg-transparent">
              <TableHead className="min-w-[300px]">Name</TableHead>
              <TableHead className="w-24 text-right">Size</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {entries.length === 0 ? (
              <TableRow>
                <TableCell colSpan={2} className="py-8 text-center text-muted-foreground">
                  Empty folder
                </TableCell>
              </TableRow>
            ) : (
              entries.map((entry, index) => {
                const playable = !!onPlay && !entry.isDirectory && isAudioFileName(entry.name);
                const actionable = entry.isDirectory || playable;
                const open = () => {
                  if (entry.isDirectory) onNavigate(entry.handle as FileSystemDirectoryHandle, entry.name);
                  else if (playable) onPlay(entry.name);
                };
                return (
                  <TableRow
                    key={index}
                    // Folders are activatable, so they must be reachable and
                    // operable from the keyboard, not just by mouse.
                    role={actionable ? 'button' : undefined}
                    tabIndex={actionable ? 0 : undefined}
                    aria-label={entry.isDirectory ? `Open folder ${entry.name}` : playable ? `Play ${entry.name}` : undefined}
                    className={`border-border transition-colors hover:bg-row-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${
                      actionable ? 'cursor-pointer' : ''
                    }`}
                    onClick={open}
                    onKeyDown={(event) => {
                      if (!actionable) return;
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        open();
                      }
                    }}
                  >
                    <TableCell>
                      <div className="flex items-center gap-2">
                        {entry.isDirectory ? (
                          <Folder className="h-4 w-4 text-primary" />
                        ) : nowPlaying === entry.name ? (
                          <Volume2 className="h-4 w-4 text-primary" aria-label="Playing" />
                        ) : playable ? (
                          <Music className="h-4 w-4 text-primary/70" />
                        ) : (
                          <File className="h-4 w-4 text-muted-foreground" />
                        )}
                        <span className={entry.isDirectory ? 'font-medium' : ''}>
                          {entry.name}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell className="text-right tabular-nums text-muted-foreground">
                      {entry.isDirectory ? '--' : formatFileSize(entry.size || 0)}
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </ScrollArea>
    </div>
  );
}