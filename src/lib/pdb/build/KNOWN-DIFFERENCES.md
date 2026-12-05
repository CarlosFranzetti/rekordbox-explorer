# Rebuilding the real export: what still differs

`oracle.test.ts` parses `src/test/fixtures/real/export.pdb` (written by rekordbox) into the
app's model, rebuilds it with `buildExportPdb`, and compares the two table by table through a
reader written in the test. These are every difference left. The test fails on any other.

**Identical:** the columns table (16) and tables 17, 18 and 19, every page byte for byte apart
from the four page-number fields; every empty table's index page (1, 3, 9, 10, 11, 12, 13, 14,
15); every row of genres, artists, albums, labels, keys, colours, playlist tree and playlist
entries, field for field (bar D3 on the one artist row); and in track rows every id, number and
string except the ones below.

| # | Where | Original → rebuilt | Why |
|---|---|---|---|
| D1 | Track row `0x14` (Deep Symmetry `u2`, "may be another ID") | a different large number per track → `0` | Nothing says what it is or how it is made. It is not derivable from the library, and inventing a scheme is what the brief forbids. **Unverified whether a player reads it.** |
| D2 | Track strings 2 and 3 on the two MP3 tracks | `"2"` → `"1"` | Deep Symmetry: "an ASCII number … seems to increment when the track is re-exported". The WAV tracks have `"1"`. The app model has no such field; `"1"` (a first export) is written. |
| D3 | `index_shift` on track and artist rows | position on the original page × 0x20 → position on the new page × 0x20 | The rule is the same; the positions differ because the original pages still hold deleted rows (tracks at positions 0 and 6–10, the artist at 1) and a fresh page does not. |
| D4 | Data page flags of tables 0, 2, 7, 8 | `0x34` → `0x24` | `0x34` marks a page that has had rows deleted (all four have; every fixture page without deletions is `0x24`). A fresh page has none. |
| D5 | Index page of tables 0, 2, 7, 8: entry count at `0x26`/`0x38` and first entry | 1 entry (`16 × (type + 1)`) → none | The fixture gives an entry exactly to the tables with deleted rows, and none to tables written once (labels, keys, colours, columns, 17, 18). baken's field notes say the same. A fresh table has no deleted rows. |
| D6 | Length of the first track row (SIREN) | 0x180 → 0x150 | The reader measures a row up to the next allocated row. In the original, the next slot is a deleted row at 0x180; the row's own content plus rekordbox's 0x34-byte tail ends at 0x150, which is exactly the rebuilt length. Every other track row's length is identical. |

## Differences the comparison does not count (layout, not content)

- **Page numbers, `empty_candidate`, `next_unused_page`.** Laid out afresh (README §Layout).
  Copied pages get new `page_index`/`next_page` (header and index body); nothing else on them
  changes.
- **Page and file sequence numbers of built pages.** Built index pages carry 1 and built data
  pages 2, 3, … in file order; copied pages keep the template's (history's data page keeps 59),
  so the file sequence is 60, as in the original.
- **Row order within the playlist tree.** rekordbox leaves rows in edit order; the rebuild writes
  them parents first. The comparison is by id, and every field matches.
- **Deleted rows.** The original's pages still hold stale rows flagged absent; the rebuild has none.
- **The template's unknown header field at `0x10`** is copied (1).
