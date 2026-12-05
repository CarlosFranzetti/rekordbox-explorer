# Rekordbox Explorer — CLAUDE.md

Browser-based viewer for rekordbox USB exports. Parses the binary `export.pdb` directly
in the browser — no server, no uploads.

## ⚠️ Read `memorystate.md` first

`memorystate.md` is the curated decision record. `memory.md` is the fuller dump behind it —
the failed first attempts, the exact bytes of the drive that was recovered, and the
reasoning that is easy to "optimise" away because the code no longer shows it. Read that
one when something in this file or in `memorystate.md` looks arbitrary.

Two branches, and **which one you are on changes everything**:

| Branch | Contents | Deployed |
|---|---|---|
| **`main`** (this one) | The stable **viewer**, plus on-drive **backups and restore** (`src/lib/usb/`, §Backups below). `src/lib/rekordbox-parser.ts` + components. | ✅ Yes |
| **`for-later`** | The **editor** release: `lib/pdb/`, `lib/usb/` (incl. `commit.ts`), `lib/export/`, playlist editor, backups, device registry, recovery, the audition player, 276 tests. | ⏸️ Rolled back |

The editor was deployed and rolled back after production issues that were never
diagnosed. Do not re-land it without working through P0 in `roadmap.md`.

**Branch rule:** the playlist write path (PDB writer, `commit.ts`), editor, device registry →
**`for-later`**. Low-risk viewer work, docs, and the backup vault + restore → **`main`**.
`src/lib/usb/{fs,backup,recovery-note}.ts` were ported from `for-later` and hardened on `main`;
port fixes back, do not let them drift.

Deployment: pushes to `main` auto-promote to production again. Instant Rollback pinned
the alias for a long stretch after the rollback — builds went `READY` and changed nothing
for users — so if a change does not appear live, check that first. `memorystate.md` §1.

## Tech Stack

React 18 · Vite (SWC) · TypeScript · TailwindCSS 3 · shadcn/ui (Radix) · React Router 6 ·
jsPDF · react-qr-code · Vitest. **No backend.**

## Key Files (on `main`)

| File | Purpose |
|---|---|
| `src/pages/Index.tsx` | Switches between LandingScreen and LibraryView |
| `src/components/LandingScreen.tsx` | File/folder selection |
| `src/components/LibraryView.tsx` | Sidebar + track table |
| `src/components/PlaylistSidebar.tsx` | Playlist tree, settings, theme/font |
| `src/components/TrackTable.tsx` | Resizable, sortable, drag-and-drop columns |
| `src/components/PlayerBar.tsx` | Audition transport and volume (volume hidden below `sm`), floating at the bottom |
| `src/components/AppErrorBoundary.tsx` | Crash screen. The static boot screen in `index.html` covers what it cannot. |
| `src/components/RelocateXmlDialog.tsx` · `src/lib/xml-relocate.ts` | Re-root track locations in a rekordbox XML |
| `src/lib/virtual-fs.ts` | Read-only directory handle over a directory input — Firefox, Safari |
| `src/lib/audio/folder-tracks.ts` | Turns a folder's audio files into playable tracks — browse and play without rekordbox |
| `scripts/serve-production.cjs` | Serves `dist/` with the production headers. Check the player against this, never `vite preview`. |
| `src/lib/audio/loose.ts` | Audio picked file by file, matched to tracks by name — phones |
| `src/lib/rekordbox-parser.ts` | Binary `.pdb` parser — the core engine |
| `src/lib/pdf-export.ts` | PDF generation |
| `src/lib/audio/formats.ts` | Runtime codec probe — native, decode, or unsupported |
| `src/lib/audio/pcm-stream.ts` | Finds the samples from the header alone and decodes any slice of them — what lets a large AIFF start at once |
| `src/lib/audio/aiff.ts` · `wav.ts` | Hand-written PCM decoders for what Chrome refuses, built on `pcm-stream.ts` |
| `src/lib/recovery/` | Damaged-drive recovery — read-only, XML out. `index.ts` (`attemptRecovery`), `assess.ts`, `engine.ts` + `engine-blobs.ts`, `pdb-salvage.ts`, `from-files.ts`, `rebuild.ts`, `xml.ts` |
| `src/lib/library-damage.ts` | After a load, says what is wrong with a library that opened empty or short (built on `assessPdb`) |
| `src/lib/device.ts` | `picksAreCopied()` — a phone copies every picked file first; decides what the opening screen offers first |
| `src/lib/recovery/attach-analysis.ts` · `anlz-files.ts` | Attach `USBANLZ` cues and grids to a recovered library; the shared walk/read/match code Rebuild also uses |
| `src/lib/anlz/` | Reader for `PIONEER/USBANLZ` analysis files: beat grid, cues, loops, phrases. Never throws. |
| `src/lib/tags/` | Audio tag reader (MP3, AIFF, WAV, FLAC, M4A, Ogg). Reads headers only; reports `bytesRead`. |
| `src/components/RecoveryDialog.tsx` · `RecoverFromFilesDialog.tsx` · `RebuildFromDriveDialog.tsx` · `RecoveryReportView.tsx` | The three recovery windows and their shared report |
| `src/test/fixtures/real/` | A **real** rekordbox export (pyrekordbox, MIT). Read by `src/lib/real-export.test.ts`. See Fixtures below. |
| `src/lib/usb/fs.ts` · `backup.ts` · `auto-backup.ts` · `recovery-note.ts` | On-drive backup vaults, restore, the "back up when opened?" decision, the note at the drive root |
| `src/components/backup/BackupsDialog.tsx` | The Backups window — also reachable from the error screen when the library will not open |
| `src/lib/usb/analysis.ts` | Optional cue archive in a backup: `analysis.zip` (ANLZ `.DAT` whole, `.EXT` cut to `PCO2`, 128 MB cap). Its header comment is the spec. |
| `src/hooks/useMediaSession.ts` | Media keys, headset and lock screen via the Media Session API. Feature-tested; not verified on real hardware. |
| `src/lib/zip.ts` | Stored-only ZIP writer for "Download as .zip" |
| `src/test/fixtures/memory-fs.ts` | In-memory File System Access API with fault injection (full drive, unplugged, corrupt writes) |
| `src/hooks/useRekordbox.ts` | Loading, File System Access API, state |
| `src/hooks/useAudition.ts` | Playback state, two engines, the play queue, volume (gain node for decoded audio, `audio.volume` for native; key `rekordbox-volume`) |
| `src/lib/shortcuts.ts` · `src/hooks/usePlayerShortcuts.ts` · `src/components/ShortcutsHelp.tsx` | Shortcut keys: the one table, the single window listener, the `?` sheet. See §Shortcut keys |
| `src/lib/usb/library-health.ts` | The one judge of a library (`judgeLibrary`, `doubtAbout`, `compareForRestore`, `snapshotVerdict`). See §Backups |
| `src/components/ui/modal.tsx` | Shared dialog shell: `role="dialog"`/`aria-modal`, focus trap, Escape, `inert` background, focus back to the opener |
| `src/hooks/useSettings.ts` | localStorage preferences |
| `src/types/rekordbox.ts` | Track, Playlist, RekordboxDatabase |

## Dev Commands

```bash
npm run dev      # localhost:8080
npm run build
npm run preview
npm test
```

`preview.html` is a dev-only harness that renders the real `TrackTable` and `PlayerBar`
against fixture tracks, so the player can be looked at without a USB attached. Vite only
builds `index.html`, so it never ships.

## Important notes

- **File System Access API** for folders (Chrome/Edge/Opera). Firefox and desktop Safari
  get the whole drive through a directory input wrapped by `virtual-fs.ts`. iOS gets
  `export.pdb` on its own, plus audio added by hand. Those three are read-only, so backups
  are unavailable there; `canWriteToDirectory()` feature-tests the handle (never the user
  agent) and the Backups window says why and names Chrome or Edge on a computer.
- **Themes** are CSS variables in `src/index.css`: `dark`, `midnight`, `light` (sepia),
  `arctic`. Primary is `hsl(200 100% 50%)` = `#00AAFF`.
- **Icons** in `public/` are the hard-drive-in-a-circle mark, all local. The originals
  were hotlinked from a third-party bucket — never reintroduce a remote icon URL.
- **Binary parser** reads Pioneer's `.pdb` as an `ArrayBuffer`. When touching it, prefer
  *degrade gracefully* over *throw* — over-strict validation is a prime suspect for the
  rollback. See `database.md` §1 and `memorystate.md` §2.
- **No `console.log` in shipping paths.**

## If you are working on the write path (`for-later`)

Six invariants, each enforced by a test. Do not break them:

1. A write only ever **appends**; the only bytes patched in the original region are the
   file header's `sequence`/`next_unused_page`, playlist table pointers, and one
   chain-graft `next_page`.
2. No write without a **verified backup** in at least one vault.
3. A failed write **rolls back** automatically.
4. A restore is itself **snapshotted first**.
5. A damaged backup **never overwrites** a good library.
6. Malformed input never hangs or throws out of the parser.

Only playlist tables (types 7 and 8) are ever written.

## Backups (`src/lib/usb/`, `main`)

The only things this build writes to a drive, and only when automatic backups are on or a
button in Backups is pressed: `RBXPLORER_BACKUPS/` and `PIONEER/rekordbox/RBXPLORER_SAFETY/`
(every snapshot twice), `WHATTODOIFTHISWENTTOSHIT.txt` at the root, and — on a confirmed
Restore — the library files of the chosen snapshot in `PIONEER/rekordbox/`, from the allow-list
`export.pdb`, `exportExt.pdb`, `exportLibrary.db`, `exportLibrary.db-wal`, `exportLibrary.db-shm`
(`DATABASE_FILES` in `backup.ts`; a stale live `-wal`/`-shm` is also *removed*, see below) — and, only when
**Save the rescue to this drive** (or **Save to a drive** for a rescue zip) is pressed, a rescue package
`RBXPLORER_BACKUPS/RESCUE_<timestamp>/` (`library.xml`, `WHAT-TO-DO.txt`, `report.txt`, `rescue.json`;
`recovery/rescue-package.ts`), after a verified `createBackup` ("Before rescue"); every file read back and
SHA-256 compared, an unverified folder removed. `RESCUE_` folders are skipped by vault listing, never
rotated or restored. If you add a write anywhere else,
you must update `App.tsx`, `index.html`, README, PRIVACY, SECURITY and the recovery note, or
the app is lying to a DJ. Each rule below has a test in `backup.test.ts` / `auto-backup.test.ts` /
`library-safety.test.ts`:

- **A checksum proves a copy equals its source, not that the source was any good** (a zero-byte
  file copies perfectly). `library-health.ts` is the one place that judges a library
  (`judgeLibrary`, `doubtAbout`, `compareForRestore`); every snapshot records its verdict in
  `backup.json` as `health` (optional, additive; old snapshots get one computed from their files
  by `snapshotVerdict`). Do not judge a library anywhere else.
- **The doubt rule applies to EVERY snapshot, whoever asked** — manual, automatic, pre-restore.
  Doubtful = `export.pdb` or `exportExt.pdb` empty or not `ok` per `assessPdb`, `exportLibrary.db`
  empty, no `export.pdb` and no OneLibrary, no tracks, or under half the track count of the last
  *sound* snapshot. OneLibrary is encrypted: "not empty" is all that can be said, and it is never
  called checked. `createBackup` itself enforces it, so no caller can forget: a doubtful library
  is still copied (evidence), **nothing is rotated out**, the UI says what looks wrong and that
  every older backup was kept; at `MAX_BACKUP_LIMIT` a manual/automatic one is refused
  (`BackupRefusedError`) instead of deleting. The pre-restore snapshot is exempt from the refusal
  (it must always be made) but never rotates either, and a restore that left a doubtful library
  on the drive, or replaced one, does not rotate.

- **The cue archive (`analysis.zip`, setting `backupCues`, default OFF) is not part of the library.**
  It is recorded in `backup.json` as `analysis` and **never in `files`**, so Restore can never write
  it, and Restore does not put cues back. A failed archive **never fails** the library backup (the
  reason is recorded and shown). The archive **never overrules the drive's analysis**: recovery reads
  it only when the drive's own `USBANLZ` gave no cues or grids, and says the backup's date. Automatic
  backups include it only when a snapshot is taken anyway. Same two vault folders, no new write location.
- **Every copy is re-read and SHA-256 verified** before it counts; an unverified or partial
  snapshot is removed again. The manifest is a convenience — listing scans directories.
- **Rotation deletes only after a new snapshot verifies**, never the one just made, never the
  backup being restored or the pre-restore snapshot. Deletion happens only inside the two vaults
  (snapshot names that are paths are refused) — the exceptions are the half-written library
  file a failed restore had itself just created, and a live `exportLibrary.db-wal`/`-shm` the
  restored snapshot does not have (below).
- **OneLibrary is a set.** `exportLibrary.db` + `-wal` + `-shm` are captured, verified and
  restored together: a committed WAL holds data the `.db` lacks. Restoring a snapshot that holds
  the `.db` writes its files and, if it had no `-wal`/`-shm`, removes the live ones (SQLite would
  replay them over the restored database) — before the `.db` is written, after the pre-restore
  snapshot captured them. A snapshot with no OneLibrary (every format-1 one) leaves a live
  OneLibrary untouched, and the confirm text says so. A drive with only OneLibrary is backed up.
- **`findLibrariesInVaults(root)` is read-only** (works on a `virtual-fs.ts` handle) and never
  throws; the orchestrator uses it to offer a verified copy when the library will not open.
- **Restore order:** verify the chosen snapshot, snapshot the current files (cancel if that
  fails), write, read back, and roll back from the pre-restore snapshot if any read-back fails.
  A damaged backup never overwrites a good library — checksum damage (aborts) **and** an empty or
  damaged *library* (`RestoreRefusedError` when, for any file the backup writes, its health is
  below the drive's; checked from the bytes, before the pre-restore snapshot, nothing changed).
  The only way past is `allowWorse`, which the UI reaches through a separate "Restore it anyway"
  step that restates the consequence. Healthy over damaged stays one confirm. Only the five allow-listed names can be
  restored; a manifest naming anything else is refused. Format version 2 added OneLibrary;
  version 1 still reads.
- **`writeFileBytes` aborts, never closes, a failed write** — closing would commit the half
  file over the original, which defeats `createWritable()`'s atomic swap.
- **Automatic backups (`autoBackup`, default OFF)** run after the library is on screen and can
  only produce a toast. A snapshot is skipped if *any* verified snapshot already equals the live
  hashes (not just the newest: a restored library equals an older one), so the history is never
  churned. On doubt (the rule above) the snapshot is still taken but **nothing is rotated out**,
  and at the 20-backup ceiling it is skipped instead.
- A missing folder and an unplugged drive are both `NotFoundError`; `isDriveReachable()` tells
  them apart before the UI says "no backups".

## Recovery (`src/lib/recovery/`)

**Do not repair a broken library. Find an intact one.** A stick carries several
databases written at different times; the one that was open when the drive was
pulled loses its unflushed pages, the others are fine. That is a search problem.

- **Unwritten is not corrupt.** A file that stops on a page boundary, or is full
  of all-zero pages, was never finished being written. There is nothing to
  repair, and saying "corrupt" sends a DJ hunting for a tool that cannot exist.
  `assess.ts` draws that line; keep it drawn.
- Read damaged SQLite with the **forgiving b-tree walker**, never a real SQLite
  engine — `sqlite3` rejects a truncated file outright, the walker reads what
  survived. That is what made the original recovery possible.
- Assess OneLibrary **after** decrypting; encryption hides blank pages.
- Recovery is **read-only**. It never writes to the drive. The one, explicit exception is the rescue
  package (`rescue-package.ts`), written only when a DJ presses **Save the rescue to this drive**;
  `rescueDrive` itself (`rescue.ts`) reads only.
- **Rescue this drive** (`rescue.ts`, `RescueDialog.tsx`) is the main path: `attemptRecovery`, then
  the rebuild when that gave no playlists or no tracks, each isolated, merged (richest library's
  playlists; music-only tracks added; cues and grids fill gaps, never overwrite), one verdict in
  everyday words, `details` for the trail. Drive writable → save to drive primary; otherwise the
  zip. `LIBRARY_WRITERS` is a seam for a future player-readable writer; register nothing without a CDJ.
- Output is **rekordbox XML only**. Never synthesise an `export.pdb` — see
  `xml.ts` for why, and do not "improve" this without a CDJ to test against.

### The routes, and what each is for

All read-only; all end in rekordbox XML. Each is described in `memorystate.md` §1u.

1. **Search the drive** — `attemptRecovery(root)`: legacy `export.pdb`, OneLibrary (decrypted
   first), Engine `m.db`, and this app's own backups (`kind: 'backup'`, via
   `findLibrariesInVaults`). Scored by playlists, then tracks. Then `attach-analysis.ts` adds cues
   and grids from `USBANLZ` to the winner (matched by audio path; never fails recovery).
2. **Page-scan salvage** — `pdb-salvage.ts`, called from `applySalvage`. `export.pdb` only
   (`exportExt.pdb` reuses page-type numbers). Used **only where it finds more**; it can
   resurrect deleted rows. HISTORY set lists (types 11 and 12, decimal) are added whenever found.
3. **Individually picked files** — `from-files.ts` maps picked files to drive paths in a
   `virtual-fs.ts` root so route 1 runs unchanged. This is the only route that works on a phone.
4. **Rebuild from the music files** — `rebuild.ts` joins tags (`lib/tags/`) with `USBANLZ`
   (`lib/anlz/`). Cues and grids, **no playlists**. Needs the whole drive.
5. **Backups** — not recovery code, but `attemptRecovery` leads with it when a backup is best.

- **Measure a PDB against the last page a table uses, never `next_unused_page`.** The header
  field counts page numbers rekordbox has *reserved*; a healthy real export has 53 claimed and
  45 present. A healthy file is exactly `max(last_page) + 1` pages. All-zero pages are normal
  inside a healthy file; they matter only where a table's chain runs through one. This was wrong
  until 2026-12-05 and made healthy libraries read "truncated" — `memorystate.md` §1v.
- **Cue data in XML is unverified against rekordbox.** `Num` above 3 and `Red`/`Green`/`Blue` are
  unconfirmed (`xml.ts` says exactly what). Say "documented format", never "imports cleanly".
  `engine-blobs.ts` and the ANLZ `PCOB`/`PCO2` sections have never read a real file with cues.
- **Say whether cues came back.** Silence reads as "yes". `attemptRecovery` states it either way;
  keep that.
- **Rebuild must not claim playlists.** The folder-per-album option is the folder layout, not the DJ's.
- **A library that opens empty or short is an error or a warning, never "Loaded 0 tracks".**
  `describeLibraryDamage` is the gate; the parser stays forgiving, so this is where damage is said.

### Fixtures

- **`src/test/fixtures/real/` is a file rekordbox wrote. Do not edit it; copy the bytes and
  damage the copy.** `real-export.test.ts` shows how. Keep `LICENSE-pyrekordbox` beside it and
  `docs/THIRD-PARTY.md` current. It is six tracks — small, not damaged, not a large library.
- A fixture built by our own code agrees with our beliefs. When behaviour depends on a
  header field or layout, check it against `real/` before trusting a synthetic builder.

## Phones

An iPhone copies every picked file **before the page is told** (WebKit's picker "always produces
copies", webkit.org/b/228683). A whole drive is therefore minutes of nothing. Do not offer a phone
the whole drive first, ask it to "connect the USB folder", or promise to read "only the current
track" — a web page cannot. `picksAreCopied()` is an inference (no folder picker + coarse pointer);
it changes order and wording only, never what is reachable. Not verified on a physical iPhone.
While a picker is open the screen must say what it is waiting for and offer a way out (`picking`
in `useRekordbox`, `cancel` events in `LandingScreen`).

## Before you push

- **`npm run build` must print Vite's "built" line.** It runs `tsc -b` over all of `src`,
  *tests included*; a type error in a test file passes `npm test` and fails the build, and
  production silently stays on the previous build.
- **Every agent on its own port** for browser checks (third argument to
  `scripts/serve-production.cjs`). Two agents sharing one tested each other's build.
- **After every push, verify the live asset hash** — fetch the live page, read the hashed entry
  script name, compare with your local `dist/`. `READY` is not proof the alias moved.
- Push work-in-progress to a `wip/` branch early; a worktree is not a backup.
- **Port to `for-later`.** It has none of the 2026-12-04/05 recovery work, and its `assessPdb`
  still uses `next_unused_page`. The list is in `roadmap.md` P2; do not let it drift further.

## Audition player (`src/lib/audio/`, `useAudition`, `PlayerBar`)

**Probe the browser, never hardcode a format list.** Which formats fail varies by
browser *and* by build: Chrome ships AAC, a Chromium compiled without proprietary
codecs does not, and both return the same empty string from `canPlayType`. A
hardcoded list is wrong on somebody's machine and the failure mode is silence.
`formats.ts` resolves each file to `native`, `decode` or `unsupported`.

- **Decoded audio is streamed, never read whole.** About a second is read and started,
  then 15–20 seconds are kept scheduled ahead. Start times come from frame counts, not
  the clock. Do not go back to `file.arrayBuffer()` on the whole file: on a USB stick that
  is seconds of silence and three times the file in memory. `memorystate.md` §1q.
- **Chrome cannot play AIFF at all** — not via `<audio>`, not via `decodeAudioData` —
  and Chrome is the only browser with the File System Access API this app needs. Most
  of a vinyl-leaning library is AIFF, so `aiff.ts` decodes it directly. Do not delete
  it as redundant; nothing else can play those tracks.
- **8-bit AIFF is signed; 8-bit WAV is unsigned.** Getting this backwards produces a
  loud DC offset rather than an obvious bug. Both directions are pinned by tests.
- Decoders **clamp to the bytes actually present**, never to the length a chunk header
  claims. A rescued file declares its original size; trusting that reads past the end.
- A format nothing can decode (ALAC) is **named in the message**, with the reassurance
  that the track still plays on a CDJ. Never fail silently.
- **`play()` selects the track before anything can fail.** It once returned early when
  there was no drive handle, the bar renders nothing without a track, and so a tap on a
  phone did nothing at all. Pinned by `PlayerBar.test.tsx`.
- Loose files match tracks by name, **NFC-normalised and case-folded**. Drop either and an
  accented title silently never plays.
- **Check the player under the production CSP** (`scripts/serve-production.cjs`). The preview
  server sends none; native playback was once blocked in production while every local
  check passed.
- **Check the player on a phone profile, not just in tests.** And run headless browser
  checks with `LANG=C.UTF-8`, or non-ASCII filenames fail for reasons unrelated to the app.
- The bar publishes `--player-h`, measured to the bottom of the viewport, and the track
  table reserves that much padding. It is measured rather than a constant because the
  bar grows when an error line appears.
- **Leave the padding around the seek row alone.** The handle is 18px with a 3px ring,
  so its hit area nearly fills its row; without the gap, a thumb aiming for the
  scrubber lands on the play button.

## Shortcut keys (`src/lib/shortcuts.ts`)

Keys come from what Apple Music, iTunes, QuickTime, Plex and Winamp share, with web players
(YouTube) breaking ties. Do not break these:

- **One table.** `SHORTCUTS` drives the handler and the `?` sheet. Add a key there, never in a
  component's own `onKeyDown` for a window-wide action.
- **Bare Up/Down and Space are never bound on a row.** Up/Down belong to the list (volume is
  Ctrl/Cmd+Up/Down); Space is the player's play/pause, Enter plays a row.
- **Ignore while typing, composing, or a modal is open** (`shouldIgnore`, `isComposing`,
  `aria-modal` dialog present, `defaultPrevented`). A range input keeps its arrows; a focused
  button keeps Space.
- **Never take a browser-owned key** (Ctrl/Cmd+W, T, N, R, function keys, any Alt combination).
  The one exception is **Ctrl/Cmd+F**: the table draws only visible rows, so the browser's find
  cannot see the library. Every modified key has a plain-letter fallback (G, N, P) because a
  browser may keep Ctrl/Cmd+L and Cmd+Left/Right.
- **Declare before use.** A `useCallback` dependency that names a `const` declared later in the
  hook throws at render; lint's missing-dependency warning invites exactly that. Move the
  declaration up.
- **Keep `docs/SHORTCUTS.md` in step** with the table.
- Not verified: Safari, Firefox, a Mac keyboard. Media keys are unverified on real hardware; no shuffle or repeat.

## XML relocation (`src/lib/xml-relocate.ts`)

**Edit the text, never parse and re-serialise.** A DOM round trip reorders attributes and
normalises quoting and line endings across a DJ's entire library. Only the bytes of a
matching `Location` prefix may change; read with `readXmlExactly`, never `File.text()`,
which drops the byte order mark.

## Crash handling

`AppErrorBoundary` is on both branches and takes its reassurance as a prop. **Neither branch
may say the drive is only read** — `main` writes backups and restores, `for-later` also
writes playlists — so each says what protects an interrupted write instead (`DRIVE_PROTECTION`
in `src/App.tsx`). The boot screen in `index.html` may say nothing was written, because it
only shows before any code has run. Errors before React mounts are covered by the
static boot screen inside `#root` in `index.html`; do not move it out of `#root`, React
replacing it is the whole mechanism.

## Large libraries

`TrackTable` is memoised and draws only the rows near the screen. Keep its props stable —
an inline callback or a freshly built array on each render brings back a full redraw sixty
times a second while a track plays. `memorystate.md` §1o has the numbers.

## Writing for users

Error messages are read by a DJ ten minutes before doors. Say what happened, what state
the drive is in, and what to do. Never make someone guess whether their library survived.

## Donation Links

PayPal `https://paypal.me/losfiesta` · Cash App `https://cash.app/$hypedrum`
