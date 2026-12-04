# Roadmap

Every item says **which branch it belongs on**. Two branches are live:

| Branch | What it is | Deploys? |
|---|---|---|
| **`main`** | The stable **viewer** + current icon set. What production serves. | Production — builds and promotes automatically (the old Instant-Rollback pin is lifted; see `memorystate.md` §1) |
| **`for-later`** | The parked **editor** release: PDB writer, backups, commit pipeline, device registry, exports, parser rewrite, 276 tests. | Preview — auto-deploys to `rekordbox-explorer-git-for-later-carlosfranzettis-projects.vercel.app` |

Two other remote branches are dead weight: `claude/rekordbox-playlist-export-7wndye`
(stale, superseded by these two) and `zz-delete-probe` (created to diagnose the deletion
failure below). **Both need a human to delete them.** An agent in the cloud container
cannot: the git proxy returns `HTTP 403` on every ref deletion, proven not to be
branch-specific — pushing a brand-new branch succeeds and deleting that same branch seconds
later fails identically. The GitHub MCP server has `create_branch` and `list_branches` but
no delete-branch tool, and there is no `gh` CLI or direct API access. Re-tested 2026-09-10.

**Rule:** anything touching the write path, the editor, backups, or the device registry
goes on **`for-later`**. Only low-risk viewer work and docs go on **`main`**.

Full deployment topology, protection settings, and analytics state: `memorystate.md` §1b.

---

## P0 — Unblock the rollback → `for-later`

Nothing re-lands until these are done.

- [ ] **Capture the actual production error.** Console output or a repro. Everything below
      item 2 is educated guessing without it. → *needs the user*
- [x] **Add a React error boundary** around the app. Done on both branches 2026-12-01
      (`AppErrorBoundary`, plus a static boot screen in `index.html` for failures before
      React mounts). On `for-later` the `reassurance` prop does *not* say the drive is
      untouched, because the editor can write; it says what protects an interrupted save.
      This is what makes the first item above obtainable: a crash now shows its error.
- [ ] **Relax `readFileHeader`'s page-alignment throw** to a warning. It currently rejects
      any `export.pdb` whose size isn't an exact multiple of the page size; the old parser
      never required that. `src/lib/pdb/structure.ts` → `for-later`
- [ ] **Make `walkTablePages` skip a wrong-typed page instead of ending the walk.**
      `structure.ts:212` currently `return`s, discarding every remaining page in the chain;
      the old parser skipped the page and kept going. Today this silently truncates a
      library with no error shown — promoted after the 2026-08-14 review, which found it
      fits the un-captured symptom better than the alignment throw does.
      `src/lib/pdb/structure.ts` → `for-later`
- [ ] **Soften the table-count cap** (64 vs the old 1000). Low real-world risk — the format
      has ~20 known table types — but prefer "skip and carry on" over "throw". → `for-later`
- [ ] **Harden IndexedDB**: don't cache a rejected `dbPromise`, handle `onblocked`, and add
      a timeout so a blocked open can't hang. `src/lib/device-registry.ts` → `for-later`
- [ ] **Test against a real `export.pdb`.** Every existing test uses fixtures we generated,
      which are page-aligned by construction — structurally blind to P0 item 3.
      → *needs the user*
- [ ] Re-land as a fresh PR from `for-later`, promote, and watch it.

## Backups and restore on `main` — shipped 2026-12-04

Ported from `for-later` and hardened: two vaults, every copy verified, rotation, a restore that
snapshots first and rolls back on a failed read-back, a Backups window (sidebar footer and error
screen), "Download as .zip", an `autoBackup` setting (OFF by default) that snapshots on open only
when the library changed, and truthful drive-write messaging everywhere. See `memorystate.md` §1l.

- [x] Browser-checked in Chromium against an OPFS drive: back up, unchanged reopen, restore,
      corrupt-backup refusal.
- [ ] **Try it on a real USB stick on Windows and macOS** — the browser check used the Origin
      Private File System, not a removable drive. FAT32/exFAT name-case and permission-prompt
      behaviour are untested.
- [ ] Back up `exportLibrary.db` (OneLibrary) too. Today only `export.pdb`/`exportExt.pdb` are covered.
- [ ] Port the `main` hardening back to `for-later` (`fs.ts` abort-not-close, `restoreBackup`
      rollback, `isDriveReachable`) before that branch's editor re-lands.

## P1 — Earn trust in the write path → `for-later`

- [ ] **Hardware matrix**: create a playlist, then load on CDJ-2000NXS2 · CDJ-3000 (fw
      ≤3.22) · XDJ-XZ · XDJ-1000MK2. Record in `docs/HARDWARE.md`.
- [ ] **Rekordbox round-trip**: device-written playlist appears in Export mode and imports.
- [ ] **Device Library Plus conversion**: rekordbox 6.6.11+ converts a device-written
      legacy library so it reaches an OPUS-QUAD.
- [ ] Drop the "beta" label on writing once all three pass.

## P2 — Ship-quality gaps → `main` (safe) and `for-later` (rest)

| Item | Branch |
|---|---|
| GitHub repo topics (`docs/TOPICS.md` has the command) | *repo setting* |
| ~~**Browse and play any folder, no rekordbox needed**~~ — done on `main` 2026-12-04. `memorystate.md` §1m. | done on `main` |
| ~~**Large libraries stall**~~ — done on `main` 2026-12-04: memoised, windowed table. 20k tracks open in 0.2 s, was 3.8 s. §1o. | done on `main` |
| ~~**Parser and SQLite hardening from the 2026-12-04 review**~~ — done on `main`. §1n. **`for-later` has a different PDB parser and needs the same review.** | `for-later` |
| **`react-router` advisories** — the fix is a major version. Only `/` and `*` are routed; consider removing the router instead of upgrading it. | `main` |
| **PDF export prints non-Latin text wrongly** — jsPDF's built-in fonts are WinAnsi only. Embed a Unicode font, loaded with the rest of the PDF code. | `main` |
| **Port the 2026-12-01 `main` work to `for-later`**: player outside Chrome (`virtual-fs.ts`, `audio/loose.ts`), XML relocation, the landing-screen feedback link. Crash + boot screens and the issue templates are already on both. `memorystate.md` §1h–1k. | `for-later` |
| ~~**Player silent outside desktop Chrome**~~ — fixed on `main` 2026-12-01. A tap on a phone did nothing at all. The bar now always appears and says why; audio can be added by hand; Firefox and Safari can open a whole drive. | done on `main` |
| ~~**Tracks dropped over one implausible field**~~ — fixed on `main` 2026-12-01. Bitrate over 10,000 kbps removed real 32-bit/192 kHz files from the library. The field is blanked, the track kept. **Audit `for-later`'s parser for the same.** | `for-later` |
| ~~**Re-root track locations in a rekordbox XML**~~ (issue #10) — done on `main` 2026-12-01. | done on `main` |
| Try the phone flow on a **physical iPhone**. Verified only in an emulated profile. | *needs the user* |
| Parser test coverage on `main`: there is no `rekordbox-parser.test.ts`, which is how §1k went unnoticed. Port the synthetic-database fixture from `for-later`. | `main` |
| Upload `og-image.png` as GitHub social preview | *repo setting* |
| ~~**Promote the pinned Vercel deployment**~~ — the Instant-Rollback pin is lifted and pushes auto-promote again; production verified current 2026-09-01 | done |
| **Enable Web Analytics** — `<Analytics />` is mounted on both branches but the project has it off, so every beacon is dropped. Not doable from an agent container: `get_web_analytics` returns `404 Web Analytics not found` and the Vercel MCP surface has no toggle. One dashboard click, no redeploy needed. | *Vercel setting* |
| **Delete the two dead branches** — `claude/rekordbox-playlist-export-7wndye` and `zz-delete-probe`. Blocked by the proxy's `HTTP 403` on ref deletion; see the note at the top of this file. | *repo setting* |
| Deployment Protection — resolved, no action needed: production domain is public, all previews and branch aliases are SSO-gated and `noindex`. See `memorystate.md` §1b. | *Vercel setting* |
| Bundle: `main`'s main chunk is 509 KB (168 KB gzipped) now that jsPDF is lazy, `for-later`'s is ~560 KB — code-split the dialogs | both |
| Web Worker for parsing (large libraries block the main thread) | `for-later` |
| ~~Mobile layout is broken on `main`~~ — **not a bug.** The `Sheet` drawer on `for-later` was the regression and has been reverted: playlists and the full column set are visible on a phone, same layout as desktop. Pinned by `LibraryView.mobile.test.tsx`. | done 2026-08-27 |
| ~~**`main` never got the column half of that decision**~~ — it kept a `MOBILE_COLUMNS` array collapsing a phone to Title/Artist/Album, and had no pinning test. Caught 2026-10-26 by rendering at 390px; fixed and pinned the same day. | done 2026-10-26 |
| ~~**No musical Key column**~~ — done on `main` 2026-10-26: column after BPM, sorts numerically so Camelot runs 2A before 10A, hides/shows, and prints. **`for-later` still needs the table column, the sort case and the Settings toggle**; its exporters already carry key. | `for-later` |
| Accessibility fixes (currently only on `for-later`) | consider backporting to `main` |
| ~~**Lazy-load `jspdf`** — eager top-level import, ~400 KB in the main chunk for a feature most sessions never use~~ — done 2026-10-26: main chunk 911 KB → 491 KB; jsPDF and autotable load on the first export | `main` |
| ~~Scaffold bloat on `main`: 42 dead modules, 35 unused packages, the scaffold's component-tagger plugin~~ — done 2026-08-14 | `main` |
| Correct the Rescue-tab promise in `recovery-note.ts:115` — the on-drive note describes a drive-scan feature the tab does not implement | `for-later` |
| ~~Dead `rating > 255` check on a `getUint8` — impossible condition posing as validation~~ — done 2026-10-26: removed, not replaced; reasoning in `memorystate.md` §2. `for-later` never had it. | done 2026-10-26 |
| ~~**Year and Label headers do not sort on `main`**~~ — fixed 2026-10-27. Both were clickable `SortColumn`s with no case in the comparator, so `comparison` stayed 0: the arrow moved and the rows did not. Five tests pin it on `main`. **`for-later` always sorted both correctly but still has no test for it** — the coverage did not port, because those tests mock `main`'s parser and use its render helper. | `for-later` |
| ~~**Recovered XML carried the wrong star rating**~~ — confirmed from the code and fixed 2026-10-27. `recovery/xml.ts` wrote `Track.rating` verbatim; `export.pdb` already stores 0/51/…/255 but OneLibrary **and Engine DJ** store a plain 0-5, so a five-star track recovered from Engine reached rekordbox as zero stars — and Engine is what recovered the drive this feature was built for. Normalised at the XML boundary; the two encodings only overlap at zero, so it needs no knowledge of the source. `xml.test.ts` is new: the emitter had no test at all. | done 2026-10-27 |
| ~~`tsconfig.*.tsbuildinfo` still tracked~~ — done 2026-08-14 | `main` |
| ~~`console.log` per album row in the parser~~ — done 2026-08-14 | `main` |
| ~~`package.json` still carried the original scaffold's name/version, no `license`/`repository`~~ — done 2026-08-14 | `main` |

## P3 — Read everything → `for-later`

- [ ] **ANLZ reading** (`PIONEER/USBANLZ/**/*.DAT/.EXT`) — waveform, beatgrid, hot cues,
      memory points. Read-only. Biggest single UX jump available.
- [x] ~~**Device Library Plus reading**~~ — done, and it needed no WASM. Moved to P7.
- [ ] **Artwork** from the `artwork` table (page type 13).
- [ ] **History playlists** (types 11/12) — what you actually played, per gig.
- [ ] **MyTag** from `exportExt.pdb` (types 3/4).

## P4 — The crate-digging tier → `for-later`

- [ ] **Compare two drives** side by side: what's on A and not B.
- [ ] **Sync a playlist** from one drive to another.
- [ ] **Smart playlists** — build from BPM / key / genre / rating filters, save to drive.
- [ ] **Harmonic suggestions** — Camelot-adjacent at a compatible tempo.
- [ ] **Drive health check** before a gig: orphaned entries, missing files, missing ANLZ,
      filesystem type, free space.
- [ ] **Set timeline** — durations totalled, so a printed setlist shows when you finish.

## P5 — Library manager → new branch off `for-later`

- [ ] **rekordbox XML import** (export already exists). Round-trips the sanctioned format.
- [ ] **Clone a drive**, verified file by file. Most-requested DJ utility.
- [ ] **Cross-drive dedupe** with actions, not just detection.
- [ ] **Backup vault on disk**, not just per-drive.
- [ ] PWA / offline install (manifest already shipped on `main`).

## P7a — Drive compatibility check → **shipped on both branches**

"Will this stick work in the booth?" — answered before you leave the house.

- [x] Detect the legacy library and OneLibrary, checking `PIONEER/rekordbox/exportLibrary.db`,
      `PIONEER/rekordbox/library/*.db` and `PIONEER/DeviceLibraryPlus/`. Detection is
      permissive on purpose: a false negative tells a DJ their stick is legacy-only when
      it is not, which is the exact failure this prevents.
- [x] Report support per player generation, not per file, with a fix for each problem
- [x] Compare playlists across both libraries when a drive carries both — a drive whose
      two libraries disagree shows different playlists in different booths
- [x] Warn on an unflushed `-wal`
- [x] 19 tests
- [ ] Compare **track membership**, not just playlist names and counts. The two databases
      use different id spaces, so this needs matching on file path.
- [ ] Check the audio files referenced actually exist on the drive

**Fixed a real bug doing this:** detection previously only looked for a
`PIONEER/DeviceLibraryPlus` folder, which rekordbox never writes. `hasPlus` was therefore
false on every real drive, and OneLibrary-only sticks were reported as "partial".

## P7 — OneLibrary → `for-later`

The format AlphaTheta shipped in October 2025 for CDJ-3000X, XDJ-AZ, OPUS-QUAD,
OMNIS-DUO and CDJ-3000 fw 3.15+. **Reading and playlist writing both work**, in the
browser, with no WASM and no server — see `database.md` §3 and §4.

- [x] SQLCipher 4 decrypt/encrypt via WebCrypto (`src/lib/onelibrary/sqlcipher.js`)
- [x] Read `content` / `playlist` / `playlist_content` into the app's model
- [x] Create, replace and delete playlists, verified in memory before any write
- [x] 18 tests against a real encrypted export
- [x] **Wire the reader into `useRekordbox`** — done and shipped on both branches.
      `useRekordbox` imports `readOneLibraryFromDrive` and loads a OneLibrary-only
      drive. Three docs went on claiming this was pending long after it landed.
- [ ] **Route OneLibrary writes through `commitPlaylists`** so they get the same
      backup gate, verify and rollback the PDB path has. The writer is ready and
      returns a verified image; only the pipeline wiring is missing.
- [ ] **Surface the WAL warning in the UI.** `loadOneLibrary` returns one; nothing
      displays it yet. A silently-truncated library is the worst failure mode here.
- [ ] Decide the precedence rule when a drive carries both libraries. AlphaTheta
      says the player prefers OneLibrary; the app should say which one it is showing.
- [ ] ANLZ writing, without which cues do not exist on a written device.

## P8 — Recover a damaged drive → **shipped on both branches**

Built against a real casualty and verified against it: 52 playlists, 721 tracks
and 1,391 entries recovered from a drive whose rekordbox databases were 93-96%
unwritten — 96% for `export.pdb`, 93% for `exportLibrary.db`, 76% for the
smaller `exportExt.pdb`. Full write-up in `memorystate.md` §1f.

- [x] Health assessment for PDB and SQLite: header-vs-size truncation, all-zero
      page census, and the *unwritten vs damaged* distinction that decides the advice
- [x] Journal and `-wal` detection, including the zero-length case
- [x] OneLibrary decrypt, then assess the decrypted image
- [x] Engine DJ (`Engine Library/Database2/m.db`) as an alternate source
- [x] Score every library found, rebuild from the healthiest
- [x] rekordbox XML output — the safe restore path
- [x] "Attempt USB recovery" in the app, read-only, never writes
- [x] 14 tests on synthetic fixtures reproducing the real failure shape
- [ ] **Serato and Traktor as further sources.** Same premise as Engine: another
      library on the same stick that was not open when it died.
- [ ] **Carve unallocated space** for a previous `export.pdb`. exFAT does not zero
      freed blocks, so the old database often still exists. Needs raw block access,
      which a browser cannot do — a desktop-tier feature.
- [ ] Match tracks across sources by file path so a partial legacy library can be
      merged with a healthy Engine one rather than one replacing the other.
- [ ] Recover cues from `PIONEER/USBANLZ` — they survive independently of every
      database, one file per track, and are pure gold when a library dies.

## P9 — Audition player → **shipped on both branches**

A transport pinned to the bottom, modelled on the RA-NYC PlayerBar. Double-click
a row on desktop, single tap on mobile. The queue is whatever is on screen, so
next/previous follow the current sort and filter.

- [x] Two engines: `<audio>` for what the browser decodes, Web Audio for the rest
- [x] **Runtime capability probing** (`formats.ts`) rather than a hardcoded list.
      Which formats fail varies by browser *and* build — Chrome ships AAC, a
      Chromium without proprietary codecs does not, and both report the same
      empty string from `canPlayType`. A hardcoded list would be wrong on
      somebody's machine and the failure mode is silence.
- [x] **AIFF decoder** — Chrome cannot decode AIFF by either route, and Chrome is
      the only browser with the File System Access API this app needs.
- [x] **WAV decoder** for the variants browsers refuse: 24-bit, 32-bit float and
      `WAVE_FORMAT_EXTENSIBLE`. Also the fallback when native playback is
      advertised and then fails anyway.
- [x] Every rekordbox format plays or explains itself: MP3, WAV, AIFF and FLAC
      play; AAC plays wherever the browser has it. 29 decoder tests.
- [ ] **ALAC.** The one rekordbox format nothing can preview — no browser decodes
      it and a real decoder is a large piece of work. Currently reported by name
      with the reassurance that the track will still play on a CDJ.
- [x] Bar publishes `--player-h` so the table reserves space rather than hiding
      rows underneath it
- [x] **Layout, settled against screenshots** — contents capped at `max-w-3xl` so
      the seek control stops stretching past 2000px on a wide monitor; the bar
      floats as a bordered card clear of all four edges (12px + safe-area on a
      phone, 8px on desktop); a 7px track with an 18px ringed handle; and padding
      on both sides of the seek row, because the handle's hit area otherwise
      reaches the play button. Reasoning in `memorystate.md` §1g.
- [x] `preview.html` — renders the real table and player against fixture tracks,
      so layout can be checked without a USB. Dev-only; Vite never builds it.
- [ ] **Waveform from ANLZ.** `PIONEER/USBANLZ` already holds the waveform and
      beatgrid for every track; drawing it in the scrubber is the obvious next
      step and needs the ANLZ reader from P3.
- [ ] Cue-point markers on the scrubber, same source.
- [ ] Remember volume across sessions.
- [ ] Media Session API so the OS lock screen and headphone buttons work.
- [ ] **Volume / gain control.** There is none — playback is at system volume.
- [x] **Works without the File System Access API** (`main`, 2026-12-01): a whole drive via
      a directory input in Firefox and Safari; on a phone, **Add audio** matches picked
      files to tracks by name. Never silent — the bar always says why there is no sound.
- [ ] Keyboard shortcuts (space, arrows) and total playing time for the visible list.
- [ ] Remember added audio between visits, so a phone user does not re-pick every time.
      Needs IndexedDB and a size cap; ask before building.

## P11 — What DJs ask for → `main`, all read-only

From forum research on 2026-12-04 (excerpts, not counts — treat the order as a rough
signal). Each of these reads the stick and writes nothing.

- [ ] **Pre-gig drive check.** One screen: tracks whose audio file is missing from the
      stick, duplicate entries, tracks with no analysis data, formats a given player
      refuses. The most common complaints are all variations of "it failed at the gig".
- [ ] **Gig history to tracklist.** The HISTORY playlists a player writes to the stick,
      as text ready to paste into Mixcloud or 1001Tracklists. Needs the history tables.
- [ ] **Compare two sticks**, and save cue points to XML. Restoring cues is a write and
      belongs on `for-later`.

## P10 — Playlists from a phone → study in `docs/MOBILE-PLAYLISTS.md`

- [ ] **A. Build on the phone, apply on a computer.** A playlist builder that exports
      rekordbox XML or M3U8 and writes nothing. Safe, works on every phone, and tells us
      whether anyone wants the rest. Reuses `playlist-draft.ts` and the exporters from
      `for-later`. → `for-later`
- [ ] **B. Test Android Chrome** for `showDirectoryPicker` and `createWritable` on a real
      phone with a USB-C stick. If present, the existing write path runs unchanged.
      → *needs the user and a phone*
- [ ] **C. Native shell** (Capacitor + one plugin exposing a picked folder through the
      directory-handle interface). The only route to writing from an iPhone. **Not before
      P0 is cleared and the editor has re-landed on the web** — an app-store binary takes
      days to replace, and the last release's failure was never understood.

## P6 — Open-source hygiene → `main`

The repo is already open source — public, MIT, licence detected by GitHub. Nothing to
apply to. Full explanation and reasoning in `docs/OPEN-SOURCE.md`.

- [x] MIT `LICENSE` in the repo, detected by GitHub
- [x] `README` / `CONTRIBUTING` / `SECURITY` / `PRIVACY`
- [x] `package.json` carries `license`, `repository`, `homepage`, `bugs`
- [ ] Repo topics (`docs/TOPICS.md`) — *repo setting*
- [ ] Social preview image upload — *repo setting*
- [ ] `CODE_OF_CONDUCT.md` (GitHub generates the Contributor Covenant for you)
- [x] ~~Credit the reverse-engineering prior art in the README~~ — done; the README's
      Credits section names Deep Symmetry's crate-digger, @henrybetts and @flesniak
- [ ] Tag `v0.2.0` and cut a GitHub Release

---

## Beyond this repo

**rickordbox — desktop tier.** What a browser cannot do: read the rekordbox 6/7
`master.db`, copy audio, and — the real prize — **write ANLZ files**. See `database.md`.

**djOS — the umbrella.** Local-first DJ toolchain. Shared primitive: the device registry.

**RA-NYC — events tier.** Locally moderated by appointed ambassadors; suggests contacts,
events and submissions to DJs new in town. Long game: tour routing from events attended +
Discogs + what's actually on your drives.

---

## Deliberately not doing

| | Why |
|---|---|
| ~~Writing Device Library Plus~~ | **Reversed 2026-08-27.** The schema is now documented and both directions are implemented and tested — see P7. |
| Editing track metadata | Touches string tables every other row references |
| Cloud sync / accounts | The entire pitch is that nothing leaves your machine |
| Writing cues to OneLibrary's `cue` table | rekordbox leaves it empty and puts cues in ANLZ. Filling it produces a device with no cues on it. |
