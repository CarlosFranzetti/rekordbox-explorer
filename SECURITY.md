# Security

## Threat model

This app has no server, no accounts and no secrets. Two things matter:

1. **`export.pdb` is untrusted input.** It is a binary file the app did not write, and a
   malformed or hostile one must not crash, hang, or exfiltrate anything. The same applies
   to every other binary the drive hands us: `exportExt.pdb`, OneLibrary, an Engine DJ
   database, the rekordbox analysis files (`ANLZ*.DAT/.EXT/.2EX`), the tags inside audio files,
   and any file a person picks by hand.
2. **Writes are destructive by nature.** The worst realistic outcome is a lost library, not
   a compromised machine — so the safety work lives in `src/lib/usb/`, not here.

> **Which branch this describes.** `main` is the viewer, which also makes and restores
> backups of `export.pdb` on the drive; `for-later` adds the playlist editor. Sections below that cover writing, exporting or the device registry
> apply to **`for-later` only** and are labelled. Everything unlabelled is true of both.

## Parser hardening

The two branches run different parsers, and their limits genuinely differ — `for-later`'s
rewrite tightened several of them. Do not assume a number here without checking the branch.

| Risk | Mitigation |
|---|---|
| Unbounded allocation | 500 MB file cap; page size must be 512 B–1 MB. Table cap is **1000 on `main`**, 64 on `for-later`; `for-later` also requires the page size to divide the file. |
| Runaway chain walks | Visited-page cap — 10,000 on `main`, 200k pages on `for-later` |
| Out-of-bounds reads | Every row read is bounds-checked against its page end, not the buffer |
| Infinite loops | Visited-page set on every chain walk; row-group counts derived, not trusted |
| One bad row killing a library | Per-row `try/catch`; rows the presence bitmap marks absent are skipped |
| Prototype pollution | No `JSON.parse` of binary content; parsed data only ever lands in typed `Map`s and fixed-shape objects |

## Audio decoder hardening

The AIFF and WAV decoders read files the app did not write, on the same terms as the
database parser:

| Risk | Mitigation |
|---|---|
| A chunk header declaring more data than the file holds | Sample counts clamp to `bytes.length`, never to the declared length. A truncated file decodes what survived instead of reading past the end. |
| A header with zero channels or an absurd bit depth | Rejected with a message, before any allocation is sized from it |
| Runaway allocation | Output buffers are sized from the *clamped* frame count, so a forged header cannot ask for gigabytes |
| Chunk-walk loops | The walk advances by the declared size plus its pad byte and is bounded by the buffer; it cannot revisit |
| Leaked object URLs | `createObjectURL` for native playback is revoked when the track changes or the player closes |

Both are covered by tests for the truncated and malformed cases specifically, not just
the happy path.

## Recovery readers (`main`)

The recovery code reads files that are, by definition, damaged — and, if it comes from a picked
file or a shared stick, possibly hostile. Each reader is written never to throw out and to cost a
bounded amount:

| Reader | Bound |
|---|---|
| `pdb-salvage.ts` | Never throws (the caller treats a throw as "ordinary reading stands"); candidate page sizes are fixed; a test feeds 50 MB of noise and requires it to finish quickly |
| `anlz/` | Never throws; an overlong or bad section ends parsing with a warning and keeps what came before |
| `tags/` | Never throws (trouble goes in `warnings`); reads headers only; every length is checked against the bytes present; each walk has a count bound, each tag a 1 MB cap, each file an 8 MB read budget |
| `engine-blobs.ts` | Throws only `BlobError`, which callers catch; inflated size is checked against the stated length and an 8 MB cap; slot counts are capped. A bad blob costs one track its cues |
| `from-files.ts` | Maps picked files to fixed drive paths; recognises by name then by magic bytes; nothing is executed or fetched |
| `attach-analysis.ts` · `anlz-files.ts` | Nothing throws out and on any error the library returns as it went in; the walk is capped (200,000 analysis folders, depth 16) and a `.DAT`/`.EXT` over 4 MB is skipped; four reads at a time |
| `rebuild.ts` | A file that throws on read is listed and skipped; the scan stops on an abort; a `.DAT`/`.EXT` far larger than a real one is skipped |

Text from tags and cue comments goes into the recovery XML through the same escaper as everything
else in `xml.ts`, which also strips XML-illegal control characters. **Not claimed:** these readers
have had unit tests and synthetic hostile inputs, not an independent security review; the
2026-12-04 review (`memorystate.md` §1n) covered the older parsers.

## Output escaping — `for-later`

The CSV / M3U8 / filename escaping below lives in `src/lib/export/exporters.ts`, which is
on **`for-later` only**; `main` has no export pipeline. `main`'s one text output is the
recovery XML in `src/lib/recovery/xml.ts`, which does strip XML-illegal control characters.

Track metadata comes from a file we did not write, so every export path escapes it:

- **CSV** — cells starting `= + - @` get a leading apostrophe. Spreadsheets execute those
  as formulas otherwise. Covered by tests.
- **M3U8** — newlines stripped, so a crafted title cannot forge a playlist entry.
- **XML** — metacharacters escaped, XML-illegal control characters removed. Output is
  asserted to parse.
- **Filenames** — `safeFileName()` strips path separators and traversal.
- **Print window** — HTML built from escaped strings; no `dangerouslySetInnerHTML`
  anywhere in the codebase.

## Headers

`vercel.json` sets HSTS, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`,
`Permissions-Policy` and a CSP. `script-src` has **no** `'unsafe-inline'` — verified on
both branches. `main` lost that tightening for a while: it was removed deliberately, then
came back when `main` was reverted to the pre-rollback tree, and nothing caught it because
this file kept asserting the stricter version. Restored 2026-10-26. `main` has no inline
scripts at all, so the directive had nothing legitimate to permit.
`style-src 'unsafe-inline'` remains — Radix and inline `style` props need it, and a static
SPA cannot use per-request nonces.

## Secrets

There are none. No `.env` files exist or are tracked; `.gitignore` covers `.env`,
`.env.local`, `.env.*.local` and `*.tsbuildinfo`. If you fork this and add a key, it does
not belong in the client bundle.

## Permissions

**`main` opens drives `mode: 'read'` unless automatic backups are switched on**, in which case
the picker asks for `readwrite` once. Otherwise it asks only when a button in Backups, or **Save the
rescue to this drive** / **Save to a drive** in the Rescue window, is pressed.
`createWritable` is called in one file, `src/lib/usb/fs.ts`, and only by `src/lib/usb/backup.ts` and
`src/lib/recovery/rescue-package.ts`. The rescue package writes only a new folder
`RBXPLORER_BACKUPS/RESCUE_<timestamp>/` (`library.xml`, `WHAT-TO-DO.txt`, `report.txt`, `rescue.json`),
after a verified `createBackup` snapshot; every file is read back and SHA-256 compared, and a folder
that does not verify is removed (the only deletion it makes, inside the backup vault). `backup.ts`
it writes inside `RBXPLORER_BACKUPS/` and `PIONEER/rekordbox/RBXPLORER_SAFETY/` (library copies, and, if the setting is on, an `analysis.zip` per snapshot; a restore never writes it back), the recovery note
at the drive root, and — on a confirmed restore — the library files of the chosen backup in
`PIONEER/rekordbox/`: an explicit allow-list of `export.pdb`, `exportExt.pdb`, `exportLibrary.db`,
`exportLibrary.db-wal` and `exportLibrary.db-shm`. It deletes only inside the two backup folders
(plus, in a restore, a stale `exportLibrary.db-wal` / `-shm` the chosen backup does not have, only after
it was snapshotted; and, when a restore fails verification on a drive that had no such file before, the
file that restore had just created), and refuses snapshot names that are paths or manifests that name
any other file. Apart from `rescue-package.ts`, `src/lib/recovery/`, `src/lib/anlz/` and `src/lib/tags/` stay read-only: recovery,
Rebuild and the readers never open a file for writing, and the result is a download generated in the
browser. (Checked 2026-12-05: `createWritable` appears only in `usb/fs.ts`; `removeEntry` only in
`usb/fs.ts`, `usb/backup.ts` and the refusing `virtual-fs.ts`; the `removeEntry` helper is also called by
`recovery/rescue-package.ts` to remove its own unverified folder.)

On **`for-later`**, drives are still picked read-only and write permission is requested only
when the user first tries to save. Declining leaves the drive untouched.

## Reporting

Open a GitHub issue. If it involves data loss on **`for-later`**, include the drive's
`WHATTODOIFTHISWENTTOSHIT.txt` and the `backup.json` from the relevant snapshot — those
carry sizes and checksums and make the failure diagnosable. (`main` writes to a drive only for
backups, an explicit restore, and a rescue saved with its button; all are checksummed, and the
restore and the rescue snapshot first.)

Please do not include your actual `export.pdb`; it contains your file paths.
