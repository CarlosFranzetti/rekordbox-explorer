import { useCallback, useEffect, useRef, useState } from 'react';
import { Folder, File, ArrowUp, Music, Volume2 } from 'lucide-react';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Button } from '@/components/ui/button';
import { formatFileSize } from '@/lib/rekordbox-parser';
import { isAudioFileName } from '@/lib/audio/folder-tracks';
import type { FileEntry } from '@/types/rekordbox';

interface FileBrowserProps {
  entries: FileEntry[];
  path: string[];
  onNavigate: (handle: FileSystemDirectoryHandle, name: string) => void;
  onNavigateUp: () => void;
  /** Play an audio file in the folder on screen, by name. */
  onPlay?: (name: string) => void;
  /** Name of the file playing now, if it is in this folder. */
  nowPlaying?: string | null;
}

/**
 * After entering a folder, a click this soon is the second half of a
 * double-click, and the row under the pointer is no longer the one that was
 * meant. Only pointer clicks (detail > 0) are held back; keys are not.
 */
const AFTER_NAVIGATE_MS = 400;

export function FileBrowser({ entries, path, onNavigate, onNavigateUp, onPlay, nowPlaying }: FileBrowserProps) {
  const canGoUp = path.length > 1;
  const navigatedAt = useRef(-Infinity);
  const bodyRef = useRef<HTMLTableSectionElement>(null);
  // Roving tabindex: one row in the tab order, arrows move between rows.
  const [focusIdx, setFocusIdx] = useState(0);
  const focusFirstAfterNav = useRef(false);

  useEffect(() => {
    setFocusIdx(0);
    if (focusFirstAfterNav.current) {
      focusFirstAfterNav.current = false;
      bodyRef.current?.querySelector<HTMLElement>('tr[data-index="0"]')?.focus();
    }
  }, [entries]);

  const open = useCallback(
    (entry: FileEntry, viaKeyboard: boolean) => {
      if (entry.isDirectory) {
        navigatedAt.current = performance.now();
        if (viaKeyboard) focusFirstAfterNav.current = true;
        onNavigate(entry.handle as FileSystemDirectoryHandle, entry.name);
      } else if (onPlay && isAudioFileName(entry.name)) {
        // One click, on a phone or a desktop: there is nothing else a click
        // on a song could mean here.
        onPlay(entry.name);
      }
    },
    [onNavigate, onPlay]
  );

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTableSectionElement>) => {
    const row = e.target as HTMLElement;
    if (!row.dataset?.index || e.altKey || e.ctrlKey || e.metaKey) return;
    const index = Number(row.dataset.index);
    const move = (to: number) => {
      e.preventDefault();
      const clamped = Math.max(0, Math.min(entries.length - 1, to));
      setFocusIdx(clamped);
      bodyRef.current?.querySelector<HTMLElement>(`tr[data-index="${clamped}"]`)?.focus();
    };
    switch (e.key) {
      case 'ArrowDown': return move(index + 1);
      case 'ArrowUp': return move(index - 1);
      case 'Home': return move(0);
      case 'End': return move(entries.length - 1);
      // Enter only: Space is the app-wide play/pause.
      case 'Enter':
        e.preventDefault();
        open(entries[index], true);
    }
  };

  // Files but nothing in this folder a person could play or open.
  const nothingPlayable =
    !!onPlay && entries.length > 0 && !entries.some((e) => e.isDirectory || isAudioFileName(e.name));

  return (
    <div className="flex h-full flex-col">
      {/* Path bar */}
      <div className="flex items-center gap-2 border-b border-border bg-muted/30 px-4 py-2">
        <Button
          variant="ghost"
          size="icon"
          disabled={!canGoUp}
          onClick={onNavigateUp}
          aria-label="Go up one folder"
          className="h-8 w-8"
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
          <TableBody ref={bodyRef} onKeyDown={handleKeyDown}>
            {entries.length === 0 ? (
              <TableRow>
                <TableCell colSpan={2} className="py-8 text-center text-muted-foreground">
                  This folder is empty.
                </TableCell>
              </TableRow>
            ) : (
              entries.map((entry, index) => (
                <TableRow
                  key={index}
                  data-index={index}
                  tabIndex={index === Math.min(focusIdx, entries.length - 1) ? 0 : -1}
                  onFocus={() => setFocusIdx(index)}
                  aria-current={nowPlaying === entry.name ? 'true' : undefined}
                  className="cursor-pointer border-border outline-none transition-colors hover:bg-row-hover focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                  onClick={(event) => {
                    // The second click of a double-click, or any pointer click
                    // right after entering a folder, lands on a different row.
                    if (event.detail >= 2) return;
                    if (event.detail > 0 && performance.now() - navigatedAt.current < AFTER_NAVIGATE_MS) return;
                    open(entry, false);
                  }}
                >
                  <TableCell>
                    <div className="flex items-center gap-2">
                      {entry.isDirectory ? (
                        <Folder className="h-4 w-4 text-primary" />
                      ) : nowPlaying === entry.name ? (
                        <Volume2 className="h-4 w-4 text-primary" aria-label="Playing" />
                      ) : onPlay && isAudioFileName(entry.name) ? (
                        <Music className="h-4 w-4 text-primary/70" />
                      ) : (
                        <File className="h-4 w-4 text-muted-foreground" />
                      )}
                      <span className={entry.isDirectory ? 'font-medium' : nowPlaying === entry.name ? 'font-medium text-primary' : ''}>
                        {entry.name}
                      </span>
                    </div>
                  </TableCell>
                  <TableCell className="text-right tabular-nums text-muted-foreground">
                    {entry.isDirectory ? '--' : formatFileSize(entry.size || 0)}
                  </TableCell>
                </TableRow>
              ))
            )}
            {nothingPlayable && (
              <TableRow className="border-border hover:bg-transparent">
                <TableCell colSpan={2} className="py-4 text-center text-sm text-muted-foreground">
                  No music files here that this browser can play.
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </ScrollArea>
    </div>
  );
}