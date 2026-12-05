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
  /**
   * Bring this track into view and focus its row. `n` changes on every
   * request, so asking for the same track twice works.
   */
  reveal?: { id: number; n: number } | null;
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
export const TrackTable = memo(function TrackTable({ tracks, sortColumn, sortDirection, onSort, hiddenColumns, onPlay, nowPlayingId, reveal }: TrackTableProps) {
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

  // ---- Keyboard ----------------------------------------------------------
  // One row is in the tab order (roving tabindex): the one last focused, else
  // the one playing, else the first. Tab enters the table once and leaves it
  // once, whatever the length. Arrow keys, Page Up/Down, Home and End move
  // focus; Enter plays (Space belongs to the player). Rows far from the screen are not drawn, so a
  // move first scrolls the target into the window, and the focus lands in an
  // effect once the row exists (`pendingFocus`).
  const [focusIdx, setFocusIdx] = useState<number | null>(null);
  const pendingFocus = useRef<number | null>(null);
  const atBottomRef = useRef(false);
  const viewportRef = useRef(viewport);
  viewportRef.current = viewport;
  const rowHeightRef = useRef(rowHeight);
  rowHeightRef.current = rowHeight;

  const playingIdx = useMemo(
    () => (nowPlayingId == null ? -1 : tracks.findIndex((t) => t.id === nowPlayingId)),
    [tracks, nowPlayingId]
  );

  /** Scroll so the row at `index` is on screen; returns the new scrollTop. */
  const scrollRowIntoView = useCallback((index: number): number | null => {
    const el = scrollRef.current;
    if (!el) return null;
    const rh = rowHeightRef.current;
    const height = el.clientHeight || viewportRef.current.height;
    // The header is sticky: rows scroll under it, so it is not room for a row.
    const headerH = el.querySelector<HTMLElement>('thead')?.offsetHeight || 40;
    const rowTop = headerH + index * rh;
    const rowBottom = rowTop + rh;
    const top = el.scrollTop || viewportRef.current.top;
    let next = top;
    if (rowTop < top + headerH) next = rowTop - headerH;
    else if (rowBottom > top + height) next = rowBottom - height;
    next = Math.max(0, next);
    if (next !== top) {
      el.scrollTop = next;
      setViewport((v) => (v.top === next && v.height === height ? v : { top: next, height }));
    }
    return next;
  }, []);

  const onResize = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    // The player bar appearing shrinks this box. A list that was scrolled to
    // its end must stay at its end, and the row being worked on must stay in
    // view, or the last song sits hidden until the next scroll.
    if (atBottomRef.current) {
      el.scrollTop = Math.max(0, el.scrollHeight - el.clientHeight);
    } else {
      const active = document.activeElement;
      if (active instanceof HTMLElement && el.contains(active) && active.dataset.index) {
        active.scrollIntoView({ block: 'nearest' });
      }
    }
  }, []);

  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    atBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 2;
    if (windowed) measure();
  }, [windowed, measure]);

  useEffect(() => {
    if (windowed) measure();
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      onResize();
      if (windowed) measure();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [windowed, measure, onResize, tracks]);

  // A new list (another playlist, a search) starts from its top.
  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
    atBottomRef.current = false;
    pendingFocus.current = null;
    setFocusIdx(null);
  }, [tracks]);

  // Focus a row that has just been scrolled into the window.
  useEffect(() => {
    const index = pendingFocus.current;
    if (index == null) return;
    if (index >= tracks.length) {
      pendingFocus.current = null;
      return;
    }
    const row = scrollRef.current?.querySelector<HTMLElement>(`tbody tr[data-index="${index}"]`);
    if (row) {
      pendingFocus.current = null;
      // The browser finishes the scroll exactly (row heights are measured, not
      // known), keeping the row clear of the sticky header via scroll-padding.
      row.focus();
    }
  });

  const moveFocus = useCallback(
    (index: number) => {
      pendingFocus.current = index;
      setFocusIdx(index);
      scrollRowIntoView(index);
    },
    [scrollRowIntoView]
  );

  // "Go to the track that is playing." The row may be thousands away and not
  // drawn; moveFocus scrolls there first and focuses it once it exists.
  const revealN = reveal?.n;
  useEffect(() => {
    if (!reveal) return;
    const index = tracks.findIndex((t) => t.id === reveal.id);
    if (index >= 0) moveFocus(index);
    // Only a new request should move the list, not a re-sort while one is pending.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revealN]);

  const handleRowFocus = useCallback((e: React.FocusEvent<HTMLTableSectionElement>) => {
    const row = (e.target as HTMLElement).closest<HTMLElement>('tr[data-index]');
    if (!row) return;
    const index = Number(row.dataset.index);
    setFocusIdx((current) => (current === index ? current : index));
  }, []);

  const handleRowKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTableSectionElement>) => {
      const row = e.target as HTMLElement;
      // Only the row itself: a key typed in something inside it is not ours.
      if (!row.dataset?.index || e.altKey || e.ctrlKey || e.metaKey) return;
      const index = Number(row.dataset.index);
      const count = tracks.length;
      const el = scrollRef.current;
      const height = (el?.clientHeight || viewportRef.current.height) - 40;
      const page = Math.max(1, Math.floor(height / rowHeightRef.current) - 1);
      let target: number | null = null;
      switch (e.key) {
        case 'ArrowDown': target = Math.min(count - 1, index + 1); break;
        case 'ArrowUp': target = Math.max(0, index - 1); break;
        case 'PageDown': target = Math.min(count - 1, index + page); break;
        case 'PageUp': target = Math.max(0, index - page); break;
        case 'Home': target = 0; break;
        case 'End': target = count - 1; break;
        // Enter only: Space is the app-wide play/pause, and the arrows left and
        // right seek. Handled keys are preventDefault'd, never stopPropagation'd.
        case 'Enter':
          e.preventDefault();
          if (onPlay && tracks[index]) onPlay(tracks[index]);
          return;
        default: return;
      }
      e.preventDefault();
      if (target !== index) moveFocus(target);
    },
    [tracks, onPlay, moveFocus]
  );

  const first = windowed ? Math.max(0, Math.floor(viewport.top / rowHeight) - WINDOW_OVERSCAN) : 0;
  const last = windowed
    ? Math.min(tracks.length, Math.ceil((viewport.top + viewport.height) / rowHeight) + WINDOW_OVERSCAN)
    : tracks.length;
  const visibleTracks = windowed ? tracks.slice(first, last) : tracks;

  // The row Tab lands on. If it has scrolled out of the drawn window, the first
  // row on screen stands in, so the table is never without a tab stop.
  const wanted = Math.min(tracks.length - 1, focusIdx ?? (playingIdx >= 0 ? playingIdx : 0));
  const tabStop =
    wanted >= first && wanted < last
      ? wanted
      : Math.min(last - 1, Math.max(first, Math.ceil(viewport.top / rowHeight)));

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
    <div ref={scrollRef} onScroll={handleScroll} className="h-full overflow-auto" style={{ scrollPaddingTop: 40 }}>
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
                // Keyboard: the header itself takes focus, Enter or Space sorts.
                // (Not a button inside it: that would fight drag-to-reorder.)
                tabIndex={0}
                aria-sort={sortColumn === col.key ? (sortDirection === 'asc' ? 'ascending' : 'descending') : 'none'}
                onKeyDown={(e) => {
                  if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
                  e.preventDefault();
                  onSort(col.key);
                }}
                className={`relative h-10 cursor-pointer select-none border-none bg-primary text-primary-foreground hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-foreground ${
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

        <TableBody onKeyDown={handleRowKeyDown} onFocus={handleRowFocus}>
          {first > 0 && (
            <tr aria-hidden="true" style={{ height: first * rowHeight }}>
              <td colSpan={activeColumns.length} />
            </tr>
          )}
          {visibleTracks.map((track, offset) => (
            <TableRow
              key={track.id || first + offset}
              data-row
              data-track-row
              data-index={first + offset}
              tabIndex={first + offset === tabStop ? 0 : -1}
              aria-rowindex={first + offset + 2}
              onDoubleClick={() => onPlay?.(track)}
              // Double-click on a pointer, single tap on touch: a single click
              // would fight text selection on desktop, and a double tap is not
              // a gesture phones offer.
              onClick={() => { if (isMobile) onPlay?.(track); }}
              aria-current={nowPlayingId === track.id ? 'true' : undefined}
              className={`border-border outline-none transition-colors hover:bg-row-hover focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring ${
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
