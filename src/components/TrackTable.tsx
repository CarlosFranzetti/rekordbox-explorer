import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUp, ArrowDown, GripVertical } from 'lucide-react';
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { formatDuration, formatBpm } from '@/lib/rekordbox-parser';
import type { Track, SortColumn, SortDirection } from '@/types/rekordbox';
import { useIsMobile } from '@/hooks/use-mobile';

/** Below this many rows the whole table is drawn, as it always was. */
const WINDOW_THRESHOLD = 300;
/** Rows kept drawn above and below the screen, so a fast scroll does not flash blank. */
const WINDOW_OVERSCAN = 30;

const COLUMN_WIDTHS_KEY = 'rekordbox-column-widths';
const COLUMN_ORDER_KEY = 'rekordbox-column-order';

interface TrackTableProps {
  /** Play a track. When absent the table is not clickable. */
  onPlay?: (track: Track) => void;
  /** The track currently loaded in the player, highlighted. */
  nowPlayingId?: number | null;
  tracks: Track[];
  sortColumn: SortColumn;
  sortDirection: SortDirection;
  onSort: (column: SortColumn) => void;
  hiddenColumns: string[];
}

interface ColumnConfig {
  key: SortColumn;
  label: string;
  defaultWidth: number;
  minWidth: number;
}

// Every width, phones included: Title, Artist, Album, Genre, Duration, BPM, Key, Year, Label
const DESKTOP_COLUMNS: ColumnConfig[] = [
  { key: 'title', label: 'Title', defaultWidth: 280, minWidth: 140 },
  { key: 'artist', label: 'Artist', defaultWidth: 200, minWidth: 120 },
  { key: 'album', label: 'Album', defaultWidth: 200, minWidth: 120 },
  { key: 'genre', label: 'Genre', defaultWidth: 140, minWidth: 100 },
  { key: 'duration', label: 'Duration', defaultWidth: 90, minWidth: 80 },
  { key: 'bpm', label: 'BPM', defaultWidth: 80, minWidth: 70 },
  { key: 'key', label: 'Key', defaultWidth: 70, minWidth: 60 },
  { key: 'year', label: 'Year', defaultWidth: 60, minWidth: 50 },
  { key: 'label', label: 'Label', defaultWidth: 150, minWidth: 100 },
];

function getStoredWidths(): Record<string, number> | null {
  try {
    const stored = localStorage.getItem(COLUMN_WIDTHS_KEY);
    if (stored) {
      return JSON.parse(stored);
    }
  } catch {
    // ignore parse errors
  }
  return null;
}

function getDefaultWidths(): Record<string, number> {
  return DESKTOP_COLUMNS.reduce(
    (acc, col) => ({ ...acc, [col.key]: col.defaultWidth }),
    {} as Record<string, number>
  );
}

// A column added after the order was saved is missing from it. Left that way it
// sorts to the far end and, being unknown to handleDrop, can never be dragged
// anywhere, so slot it in beside the column it follows by default.
function withNewColumns(order: string[]): string[] {
  const result = [...order];
  DESKTOP_COLUMNS.forEach((col, i) => {
    if (result.includes(col.key)) return;
    const prev = DESKTOP_COLUMNS[i - 1];
    result.splice(prev ? result.indexOf(prev.key) + 1 : 0, 0, col.key);
  });
  return result;
}

function getStoredColumnOrder(): string[] | null {
  try {
    const stored = localStorage.getItem(COLUMN_ORDER_KEY);
    if (stored) {
      return withNewColumns(JSON.parse(stored));
    }
  } catch {
    // ignore
  }
  return null;
}

interface ResizeHandleProps {
  onResizeStart: (e: React.MouseEvent) => void;
}

function ResizeHandle({ onResizeStart }: ResizeHandleProps) {
  return (
    <div
      onMouseDown={onResizeStart}
      className="absolute right-0 top-0 z-10 flex h-full w-2 cursor-col-resize items-center justify-center bg-transparent hover:bg-primary-foreground/10 active:bg-primary-foreground/15"
    >
      <GripVertical className="h-4 w-4 text-primary-foreground/50" />
    </div>
  );
}

/**
 * Memoised, because the view above it re-renders many times a second while a
 * track plays — the position readout ticks on every animation frame — and this
 * table can hold twenty thousand rows. Nothing about a tick changes a row, so
 * with stable props the table is skipped entirely.
 */
export const TrackTable = memo(function TrackTable({ tracks, sortColumn, sortDirection, onSort, hiddenColumns, onPlay, nowPlayingId }: TrackTableProps) {
  const isMobile = useIsMobile();

  // Only the rows on screen are drawn. A 20,000-track library used to put
  // 20,000 rows in the document: four seconds to open, and every keystroke in
  // the search box redrew all of them. Rows are one line high and all the same,
  // so the rest are stood in for by two spacer rows of the right height and the
  // scrollbar behaves exactly as before. Small tables are left alone.
  const scrollRef = useRef<HTMLDivElement>(null);
  const [rowHeight, setRowHeight] = useState(37);
  const [viewport, setViewport] = useState({ top: 0, height: 900 });
  const windowed = tracks.length > WINDOW_THRESHOLD;

  const measure = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    // No layout (a test environment, or a hidden tab) reports zero; keep the
    // generous default rather than drawing nothing.
    const height = el.clientHeight || 900;
    setViewport((v) => (v.top === el.scrollTop && v.height === height ? v : { top: el.scrollTop, height }));
    const row = el.querySelector<HTMLElement>('tbody tr[data-row]');
    const measured = row?.getBoundingClientRect().height ?? 0;
    // The row height follows the font-size setting, so it is measured.
    if (measured > 8) setRowHeight((h) => (Math.abs(h - measured) < 0.5 ? h : measured));
  }, []);

  useEffect(() => {
    if (!windowed) return;
    measure();
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [windowed, measure, tracks]);

  // A new list (another playlist, a search) starts from its top.
  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [tracks]);

  const first = windowed ? Math.max(0, Math.floor(viewport.top / rowHeight) - WINDOW_OVERSCAN) : 0;
  const last = windowed
    ? Math.min(tracks.length, Math.ceil((viewport.top + viewport.height) / rowHeight) + WINDOW_OVERSCAN)
    : tracks.length;
  const visibleTracks = windowed ? tracks.slice(first, last) : tracks;

  // Load widths from localStorage on mount, fallback to defaults. The defaults
  // sit underneath so a column added after the widths were saved still has one.
  const [columnWidths, setColumnWidths] = useState<Record<string, number>>(
    () => ({ ...getDefaultWidths(), ...getStoredWidths() })
  );

  const [columnOrder, setColumnOrder] = useState<string[]>(
    () => getStoredColumnOrder() ?? DESKTOP_COLUMNS.map(c => c.key)
  );

  const activeColumns = useMemo(() => {
    // Deliberately not reduced on mobile. A phone shows the same columns as a
    // desktop and scrolls sideways to reach them — a DJ checking BPM or key on
    // their phone needs those columns to exist, and cutting the set down to
    // three left the table looking like a single stretched Title column.
    
    // Filter out hidden columns (but keep mandatory ones: title, artist, album)
    const visibleColumns = DESKTOP_COLUMNS.filter(col => {
      if (['title', 'artist', 'album'].includes(col.key)) return true;
      return !hiddenColumns.includes(col.key);
    });
    
    // Return columns sorted by columnOrder
    return [...visibleColumns].sort((a, b) => {
      const idxA = columnOrder.indexOf(a.key);
      const idxB = columnOrder.indexOf(b.key);
      // If a new column is added but not in order, put it at the end
      if (idxA === -1) return 1;
      if (idxB === -1) return -1;
      return idxA - idxB;
    });
  }, [columnOrder, hiddenColumns]);

  // Persist order
  useEffect(() => {
    try {
      localStorage.setItem(COLUMN_ORDER_KEY, JSON.stringify(columnOrder));
    } catch {
      // ignore
    }
  }, [columnOrder]);

  // Persist widths to localStorage whenever they change
  useEffect(() => {
    try {
      localStorage.setItem(COLUMN_WIDTHS_KEY, JSON.stringify(columnWidths));
    } catch {
      // ignore storage errors
    }
  }, [columnWidths]);

  const draggingRef = useRef<{ key: string; startX: number; startWidth: number } | null>(null);
  const [draggedColumn, setDraggedColumn] = useState<string | null>(null);

  const handleDragStart = (e: React.DragEvent, columnKey: string) => {
    setDraggedColumn(columnKey);
    e.dataTransfer.effectAllowed = 'move';
    // Set transparent image or default
  };

  const handleDragOver = (e: React.DragEvent, targetKey: string) => {
    e.preventDefault();
    if (!draggedColumn || draggedColumn === targetKey) return;
  };

  const handleDrop = (e: React.DragEvent, targetKey: string) => {
    e.preventDefault();
    if (!draggedColumn || draggedColumn === targetKey) return;

    const newOrder = [...columnOrder];
    const oldIndex = newOrder.indexOf(draggedColumn);
    const newIndex = newOrder.indexOf(targetKey);

    if (oldIndex !== -1 && newIndex !== -1) {
      newOrder.splice(oldIndex, 1);
      newOrder.splice(newIndex, 0, draggedColumn);
      setColumnOrder(newOrder);
    }
    setDraggedColumn(null);
  };

  const handleResizeStart = useCallback(
    (columnKey: string, e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();

      draggingRef.current = {
        key: columnKey,
        startX: e.clientX,
        startWidth: columnWidths[columnKey] ?? 100,
      };

      const onMouseMove = (moveEvent: MouseEvent) => {
        const current = draggingRef.current;
        if (!current) return;
        const col = DESKTOP_COLUMNS.find((c) => c.key === current.key);
        const delta = moveEvent.clientX - current.startX;
        const newWidth = Math.max(col?.minWidth ?? 60, current.startWidth + delta);
        setColumnWidths((prev) => ({ ...prev, [current.key]: newWidth }));
      };

      const onMouseUp = () => {
        draggingRef.current = null;
        document.removeEventListener('mousemove', onMouseMove);
        document.removeEventListener('mouseup', onMouseUp);
      };

      document.addEventListener('mousemove', onMouseMove);
      document.addEventListener('mouseup', onMouseUp);
    },
    [columnWidths]
  );

  if (tracks.length === 0) {
    return (
      <div className="flex h-full items-center justify-center text-muted-foreground">
        <p>No tracks found</p>
      </div>
    );
  }

  // Fixed widths on every screen size; the container scrolls horizontally to
  // reach the columns that do not fit.
  const totalWidth = activeColumns.reduce(
    (sum, c) => sum + (columnWidths[c.key] ?? c.defaultWidth),
    0
  );

  return (
    <div ref={scrollRef} onScroll={windowed ? measure : undefined} className="h-full overflow-auto">
      <table
        aria-rowcount={tracks.length + 1}
        className="w-full caption-bottom text-sm table-fixed"
        style={{ minWidth: totalWidth }}
      >
        {/* colgroup ensures header and body columns share widths */}
        <colgroup>
          {activeColumns.map((c) => (
            <col key={c.key} style={{ width: columnWidths[c.key] ?? c.defaultWidth }} />
          ))}
        </colgroup>

        <TableHeader className="sticky top-0 z-20 bg-primary">
          <TableRow className="border-none hover:bg-transparent">
            {activeColumns.map((col, idx) => (
              <TableHead
                key={col.key}
                draggable={!isMobile}
                onDragStart={(e) => !isMobile && handleDragStart(e, col.key)}
                onDragOver={(e) => !isMobile && handleDragOver(e, col.key)}
                onDrop={(e) => !isMobile && handleDrop(e, col.key)}
                className={`relative h-10 cursor-pointer select-none border-none bg-primary text-primary-foreground hover:bg-primary/90 ${
                  draggedColumn === col.key ? 'opacity-50' : ''
                }`}
                style={{ width: columnWidths[col.key] ?? col.defaultWidth }}
                onClick={() => onSort(col.key)}
              >
                <div className="flex items-center gap-1 pr-4">
                  <span
                    className={isMobile ? 'text-xs' : ''}
                    style={isMobile ? undefined : { fontSize: 'var(--table-font-size)' }}
                  >
                    {col.label}
                  </span>
                  {sortColumn === col.key &&
                    (sortDirection === 'asc' ? (
                      <ArrowUp className="h-3 w-3 shrink-0" />
                    ) : (
                      <ArrowDown className="h-3 w-3 shrink-0" />
                    ))}
                </div>

                {/* Resize handles only on desktop, not for last column */}
                {!isMobile && idx < activeColumns.length - 1 && (
                  <ResizeHandle onResizeStart={(e) => handleResizeStart(col.key, e)} />
                )}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>

        <TableBody>
          {first > 0 && (
            <tr aria-hidden="true" style={{ height: first * rowHeight }}>
              <td colSpan={activeColumns.length} />
            </tr>
          )}
          {visibleTracks.map((track, offset) => (
            <TableRow
              key={track.id || first + offset}
              data-row
              aria-rowindex={first + offset + 2}
              onDoubleClick={() => onPlay?.(track)}
              // Double-click on a pointer, single tap on touch: a single click
              // would fight text selection on desktop, and a double tap is not
              // a gesture phones offer.
              onClick={() => { if (isMobile) onPlay?.(track); }}
              aria-current={nowPlayingId === track.id ? 'true' : undefined}
              className={`border-border transition-colors hover:bg-row-hover ${
                onPlay ? 'cursor-pointer' : ''
              } ${nowPlayingId === track.id ? 'bg-primary/10 text-primary' : ''}`}
              style={isMobile ? undefined : { fontSize: 'var(--table-font-size)' }}
            >
              {activeColumns.map((col) => {
                const cellStyle = { width: columnWidths[col.key] ?? col.defaultWidth };
                const mobileClass = isMobile ? 'text-xs py-2 px-2' : '';

                switch (col.key) {
                  case 'title':
                    return (
                      <TableCell key="title" style={cellStyle} className={`truncate font-medium ${mobileClass}`}>
                        {track.title || 'Unknown'}
                      </TableCell>
                    );
                  case 'artist':
                    return (
                      <TableCell
                        key="artist"
                        style={cellStyle}
                        className={`truncate text-muted-foreground ${mobileClass}`}
                      >
                        {track.artist || 'Unknown'}
                      </TableCell>
                    );
                  case 'album':
                    return (
                      <TableCell
                        key="album"
                        style={cellStyle}
                        className={`truncate text-muted-foreground ${mobileClass}`}
                      >
                        {track.album || ''}
                      </TableCell>
                    );
                  case 'genre':
                    return (
                      <TableCell
                        key="genre"
                        style={cellStyle}
                        className={`truncate text-muted-foreground ${mobileClass}`}
                      >
                        {track.genre || ''}
                      </TableCell>
                    );
                  case 'label':
                    return (
                      <TableCell
                        key="label"
                        style={cellStyle}
                        className={`truncate text-muted-foreground ${mobileClass}`}
                      >
                        {track.label || ''}
                      </TableCell>
                    );
                  case 'year':
                    return (
                      <TableCell
                        key="year"
                        style={cellStyle}
                        className={`tabular-nums text-muted-foreground ${mobileClass}`}
                      >
                        {track.year || ''}
                      </TableCell>
                    );
                  case 'duration':
                    return (
                      <TableCell
                        key="duration"
                        style={cellStyle}
                        className={`tabular-nums text-muted-foreground ${mobileClass}`}
                      >
                        {formatDuration(track.duration)}
                      </TableCell>
                    );
                  case 'bpm':
                    return (
                      <TableCell
                        key="bpm"
                        style={cellStyle}
                        className={`tabular-nums text-muted-foreground ${mobileClass}`}
                      >
                        {formatBpm(track.bpm)}
                      </TableCell>
                    );
                  case 'key':
                    return (
                      <TableCell
                        key="key"
                        style={cellStyle}
                        className={`tabular-nums text-muted-foreground ${mobileClass}`}
                      >
                        {track.key || ''}
                      </TableCell>
                    );
                  default:
                    return null;
                }
              })}
            </TableRow>
          ))}
          {last < tracks.length && (
            <tr aria-hidden="true" style={{ height: (tracks.length - last) * rowHeight }}>
              <td colSpan={activeColumns.length} />
            </tr>
          )}
        </TableBody>
      </table>
    </div>
  );
});
