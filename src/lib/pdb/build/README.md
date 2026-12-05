# Whole-file `export.pdb` builder (experimental)

> **No file from this builder has been tested on a CDJ, an XDJ, or in rekordbox.** Everything
> below is checked against one real export and against our own readers, nothing else. It must
> only ever ship behind an explicit "experimental" confirmation that says so in plain words, and
> it must never replace a DJ's existing `export.pdb` without the backup rules in `CLAUDE.md`.

`buildExportPdb(library, template)` makes a complete `export.pdb` in memory from a recovered
library, so a DJ with a damaged stick need not import XML into rekordbox. Pure: no UI, no drive.
`template` is the bytes of a known-good export; the tests use `src/test/fixtures/real/export.pdb`
(pyrekordbox test data, MIT — see `docs/THIRD-PARTY.md`). It is **not** bundled as an app asset;
a caller must pass one, and if it ever is bundled its licence note must go with it.

The result is `{ bytes?, report }`. `report.ok` is false, with `reasons` and no bytes, whenever
the built file fails `verifyBuiltPdb`, a row cannot fit a page, or the template does not walk
cleanly. `repairs` says what was changed in the input (ids reassigned, entries to missing tracks
dropped, loops cut, unnamed playlists named "Untitled", broken characters replaced, tracks without
a path left out). It never throws; malformed input returns a report.

Only `export.pdb` is built. `exportExt.pdb` and OneLibrary (`exportLibrary.db`) are not.

## Built vs copied

| Table (type) | | Source of each fact |
|---|---|---|
| tracks (0), genres (1), artists (2), albums (3), labels (4), keys (5), colours (6), playlist tree (7), playlist entries (8), artwork (13) | **built** | Row layouts: Deep Symmetry / rekordbox export analysis and rekordcrate, every field checked on the fixture except albums and artwork, which it has none of. Padding, constants and page fields: the fixture. |
| columns (16), 17, 18, history (19) | **copied** byte for byte | Template. Only `page_index`/`next_page` in the page header and in the index page body are rewritten. In the fixture none of these rows looks like a track reference: 16 is the column list, 17 and 18 are 8-byte rows of small constants (menu definitions), 19 holds a date and the string "1000". A template whose 17–19 did name tracks would be copied anyway — a known gap. |
| history playlists (11), history entries (12) | **empty-but-present** | Their rows name track ids, which a rebuild renumbers or loses. They are always written in the empty shape (index page, blank empty-candidate page) the fixture itself has for both — the fixture's are empty too, so nothing is lost there. A template with rows in them gets a note in the report. |
| 9, 10, 14, 15 | copied if the template has rows, otherwise the same empty shape | Undocumented; empty in the fixture. |

`colours` is built, but always the eight fixed rows the fixture has (Pink … Purple).

## Facts and where they came from

- **Pages:** 4096 bytes; rows from 0x28 upward padded to 4; row index from the page end in 0x24-byte
  groups of 16 with present and transaction flags (both set, as on every fixture page written
  once). Flags `0x24`; `num_row_offsets = num_rows = n`; `free = 4096 − 0x28 − used − (2n + 4·groups)`
  (only slots in use count — fixture, every page); `transaction_row_count = n`, index 0. At most
  255 rows per page, where the 8-bit (rekordcrate) and 13/11-bit (Deep Symmetry) readings of 0x18
  agree.
- **Index pages:** byte-identical to the fixture's empty-table index page (test). Header `next_page`
  is the first data page, or the empty candidate. The body `next_page` is the first data page or
  `0x03ffffff`. No entries: the fixture gives `16 × (type + 1)` only to tables with deleted rows.
- **Layout:** in the template's table order, each table's index page, then its data pages; an empty
  table's empty candidate is the next page, a blank page (fixture: genres 3 → 4). Empty candidates of
  tables with data come after everything (fixture: 47–52 in a 45-page file), so the file is exactly
  `max(last_page) + 1` pages. The last data page's `next_page` is the empty candidate (fixture).
  `next_unused_page` is one past all of it.
- **Sequences:** built index pages 1, built data pages 2, 3, … ; copied pages keep theirs; file
  sequence = highest page sequence + 1 (fixture 60 over 59; baken's notes: lower is refused).
- **Track rows:** subtype `0x24`, bitmask `0x000c0700`, `u5 = 0x29`, `u7 = 3`, all from the fixture;
  `0x18..0x1b` copied from the template's first track; `0x14` written 0 (see KNOWN-DIFFERENCES D1);
  string slots 2 and 3 `"1"`, slot 7 `"ON"`, filename = last path segment, every other unknown slot
  empty; each row ends 0x34 bytes past its last string, rounded to 4 (five fixture rows agree).
  `analyze_path` is the library's when known, otherwise empty — no path is invented. `file_type`
  from the extension (mp3 1 and wav 0x0b from the fixture; others from baken's notes).
  The parser's placeholder "Unknown Artist" is written as no artist (id 0), which is how the
  fixture stores such tracks and how they read back.
- **Strings:** short ASCII up to 126 bytes, long ASCII (`0x40`) above, UTF-16LE (`0x90`) for
  anything non-ASCII — `devicesql.ts`. Every string in the fixture's built tables is short ASCII
  and is encoded to the same bytes (oracle test).
- **Ids:** track and playlist ids kept when unique and non-zero, otherwise the next free number.
  Artists, albums (by name and album artist), genres, labels, keys: numbered 1, 2, … in order of
  first use; an empty name is id 0.

## Verified without hardware

- `assessPdb` ok; the app parser reads back exactly the tracks, the playlist tree and every
  playlist's ordered entries; every string slot the library supplied reads back unchanged.
- A structural walk in `verify.ts`, separate from the builder: chains, page types and indices,
  index page first, row flags against counts and offsets, free/used sums, no shared pages, blank
  empty candidates, page count, sequences. It also passes the real fixture.
- `oracle.test.ts`: rebuilding the real export differs only as `KNOWN-DIFFERENCES.md` lists.
- Property tests: 0, 1 and 5,000 tracks with accented, CJK, emoji, long and empty strings; folders
  5 deep; empty playlists and folders; duplicate names; paths at the short/long boundary and long
  UTF-16; duplicate ids, missing tracks, loops, garbage input, damaged template.

## Not verified — the three biggest doubts

1. **Non-ASCII strings.** A CDJ-2000NXS2 is reported (baken #116) to freeze on an artist list
   whose non-English strings were "not encoded the way rekordbox does"; the fix is not described.
   The fixture has no non-ASCII text, so this builder's UTF-16 form is untested against rekordbox.
2. **Track row fields nobody has named:** `0x14` written 0, string slots 2/3 "1", sample rate,
   depth and file size 0 when the library does not know them. A player may rely on any of them.
3. **Layout choices the fixture cannot settle:** index pages with no entries, the empty-candidate
   placement, the 255-row cap, the artist-row padding rule (one sample), and album and artwork
   rows (no sample at all).
