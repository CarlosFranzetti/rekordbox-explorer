# Roadmap

**Current release: b0.9** (beta 0.9, `0.9.0-beta`) on `main`, 2026-12-05. Version 1.0 is gated
on the hardware checks in [`docs/RELEASE-1.0.md`](docs/RELEASE-1.0.md), not on more features.

Every item says **which branch it belongs on**. Two branches are live:

| Branch | What it is | Deploys? |
|---|---|---|
| **`main`** | The stable **viewer**, plus the audition player, shortcut keys, recovery routes, and on-drive backups and restore. What production serves. | Production — builds and promotes automatically (the old Instant-Rollback pin is lifted; see `memorystate.md` §1) |
| **`for-later`** | The parked **editor** release: PDB writer, backups, commit pipeline, device registry, exports, parser rewrite, 276 tests. | Preview — auto-deploys to `rekordbox-explorer-git-for-later-carlosfranzettis-projects.vercel.app` |

Two other remote branches are dead weight: `claude/rekordbox-playlist-export-7wndye`
(stale, superseded by these two) and `zz-delete-probe` (created to diagnose the deletion
failure below). **Both need a human to delete them.** An agent in the cloud container
cannot: the git proxy returns `HTTP 403` on every ref deletion, proven not to be
branch-specific — pushing a brand-new branch succeeds and deleting that same branch seconds
later fails identically. The GitHub MCP server has `create_branch` and `list_branches` but
no delete-branch tool, and there is no `gh` CLI or direct API access. Re-tested 2026-09-10.

**Rule:** anything touching the playlist write path (PDB writer, `commit.ts`), the editor, or
the device registry goes on **`for-later`**. Low-risk viewer work, docs, and the backup vault
and restore (`src/lib/usb/{fs,backup,auto-backup,library-health,recovery-note}.ts`) go on
**`main`** — port their fixes back to `for-later` (P2). This line used to say backups belong on
`for-later`; they have been on `main` since 2026-12-04 (`CLAUDE.md` §Branch rule).

Full deployment topology, protection settings, and analytics state: `memorystate.md` §1b.

---

## Toward 1.0 → `main`

What stands between b0.9 and 1.0 is **verification by a person with hardware**, not code. Each
item has a ten-minute procedure and a pass condition in `docs/RELEASE-1.0.md`:

- [ ] A physical iPhone (phone-first opening screen, waiting panel, recover from picked files).
- [ ] A physically damaged stick through Search the drive.
- [ ] A recovered XML imported into rekordbox — playlists, cues, grids.
- [ ] Cue attachment from real `USBANLZ` files that contain cues; `engine-blobs.ts` on a real
      Engine library with cues.
- [ ] Audible output. Every playback check so far is "the engine reports playing".
- [ ] Shortcut keys on Safari, Firefox and a Mac keyboard (checked in headless Chromium only).
- [ ] Backups and restore on a real USB stick on Windows and macOS (see Backups below).

The editor on `for-later` is **not** part of 1.0. It stays parked until P0 is done.

## Done — the b0.9 record (`main`, 2026-12-04/05)

Shipped and checked against `src/`. Each was an open item on this roadmap; the detail lives in
`memorystate.md` and `CLAUDE.md`.

- **Shortcut keys** — `src/lib/shortcuts.ts` (one table drives the handler and the help sheet),
  `usePlayerShortcuts.ts`, `ShortcutsHelp.tsx`. Space/K play-pause; Ctrl/Cmd+←/→ or N/P track;
  ←/→ 5 s, Shift+←/→ or J/L 30 s, 0 to the start; Ctrl/Cmd+↑/↓ volume, M mute, Ctrl/Cmd+. stop;
  Ctrl/Cmd+F or / search; Ctrl/Cmd+L or G go to the playing track; ? the sheet. Ignored while
  typing, during IME composition, and under a modal. Chosen as the keys Apple Music, iTunes,
  QuickTime, Plex and Winamp (Winamp unverified) share, with YouTube breaking ties. Ctrl/Cmd+F
  replaces the browser's find on purpose (the list draws only visible rows). G, N and P are the
  fallbacks where a browser keeps Ctrl/Cmd+L or Cmd+←/→. Headless Chromium only. (Was P9.)
- **Volume control** — gain node for decoded audio, `audio.volume` for native; slider and mute in
  `PlayerBar`, hidden on narrow screens; remembered under `rekordbox-volume`. (Was two P9 items.)
- **Keyboard access** — `src/components/ui/modal.tsx` (focus trap, Escape, focus returns to the
  opener); track rows are focusable (`data-track-row`) with roving focus, Enter plays, PageUp/Down,
  Home/End; Space is left to the player. Double-click is no longer the only way to play. This is
  `main`'s own work, not a backport of `for-later`'s accessibility fixes (P2).
- **Backup safety** — `src/lib/usb/library-health.ts` is the one judge of a library; every
  snapshot records `health`; a doubtful library is copied but nothing is rotated out; at 20
  backups a doubtful manual/automatic backup is refused (`BackupRefusedError`); a restore that
  would leave a worse library is refused (`RestoreRefusedError`) unless the DJ takes the separate
  "Restore it anyway" step. `library-safety.test.ts`.
- **The 2026-12-05 recovery and phone work** — phone-first opening screen, damaged-library
  diagnosis, recover from picked files, page-scan salvage with HISTORY lists, cues and grids in the
  XML, Engine cues, `USBANLZ` attach, Rebuild from the music files, OneLibrary in backups, recovery
  from this app's own backups, the four-row opening screen, and an independent tester's findings.
  `memorystate.md` §1r–§1w; ticked in P2 and P8 below.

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
- [~] **Test against a real `export.pdb`.** *Partly done 2026-12-05, on `main`.* One real
      export (pyrekordbox's MIT demo data, six tracks) is now a fixture —
      `src/test/fixtures/real/`, read by `src/lib/real-export.test.ts` — and it immediately
      exposed a bug in `assessPdb` (`memorystate.md` §1v). **Still open:** it is small, it is
      not a large library, it is not a damaged one, and **`for-later`'s parser has never read
      it** — so the alignment and chain-walk suspects above are still untested against a real
      file. Run `for-later`'s `readFileHeader`/`walkTablePages` over it first; that is an
      afternoon, and it is the cheapest evidence on the whole P0 list. A *larger* real
      library, and a real damaged one, still need the user. → `for-later` (parser),
      *needs the user* (bigger files)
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
- [x] Back up `exportLibrary.db` (OneLibrary) too — done on `main` 2026-12-05
      (`exportLibrary.db` + `-wal`/`-shm` as a set; format version 2; `memorystate.md` §1r).
      Tested on stand-in bytes; **no real stick and no real OneLibrary WAL** — see the stick item above.
- [ ] A OneLibrary-only backup is restorable but is **not offered as a recovery source**:
      `attemptRecovery` reads only a snapshot's `export.pdb`. Decrypt and read the snapshot's
      `exportLibrary.db` too. → `main`
- [x] **Backup safety** — health verdicts, the doubt rule for every snapshot, refusal at the
      ceiling, restore refuses a worse library. Done on `main` 2026-12-05; see the b0.9 record above.
- [x] **Cue-point backup archive** — done on `main` (2026-12-05, b0.9), optional (`backupCues`, off):
      `analysis.zip` in both vaults, `.DAT` whole and `.EXT` cut to `PCO2`, 128 MB cap, in
      `backup.json` as `analysis` and not in `files`. Restore never writes cues back and recovery uses
      the archive only when the drive's analysis gave none. **Not verified** on a real stick or real
      analysis files with cues (synthetic only). To do: restoring cues onto the drive, if ever wanted.
- [ ] Port the `main` hardening back to `for-later` (`fs.ts` abort-not-close, `restoreBackup`
      rollback, `isDriveReachable`, and now the OneLibrary set, format version 2,
      `findLibrariesInVaults`, and `library-health.ts` with `BackupRefusedError` /
      `RestoreRefusedError`) before that branch's editor re-lands. → `for-later`
- [ ] **Owner question:** rename `WHATTODOIFTHISWENTTOSHIT.txt`? If it changes, `recovery-note.ts`,
      `CLAUDE.md`, README, PRIVACY and SECURITY change with it, and the old name must still be
      recognised on drives that already carry it. → *needs a decision*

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
| Try the phone flow on a **physical iPhone**: the phone-first opening screen, the waiting panel, recovery from picked files, and whether `picksAreCopied()` is true on real iOS and iPadOS. Verified only in an emulated profile and by tests. `memorystate.md` §1s. | *needs the user* |
| ~~**An iPhone looked hung when a stick was picked**~~ — done on `main` 2026-12-05. iOS copies every picked file before the page is told (webkit.org/b/228683); the opening screen now offers the library file and a few tracks first, says what is being waited for, and the library view no longer asks a phone to connect the USB folder. §1s. | done on `main` |
| ~~**A damaged `export.pdb` loaded as "Successfully loaded 0 tracks"**~~ — done on `main` 2026-12-05 (`library-damage.ts`); an intact OneLibrary is shown instead when the drive has one. §1t. | done on `main` |
| **Port the b0.9 player and backup work to `for-later`** — none of it is there: shortcut keys (`lib/shortcuts.ts`, `hooks/usePlayerShortcuts.ts`, `ShortcutsHelp.tsx`, the `LibraryView` wiring); volume and mute (`useAudition`, `PlayerBar`, the `rekordbox-volume` key); keyboard access (`ui/modal.tsx`, roving focus and `data-track-row` in `TrackTable`, `FileBrowser`, the tool dialogs, with `*.keyboard.test.tsx`) — reconcile with `for-later`'s own accessibility work rather than keeping two; backup safety (`usb/library-health.ts`, `BackupRefusedError`, `RestoreRefusedError`, the `health` field, the Restore-it-anyway step, `library-safety.test.ts`). | `for-later` |
| **Port the 2026-12-04/05 work to `for-later`.** `for-later` has **none** of it (checked against `origin/for-later` `d9ad833`). Must come over: `lib/device.ts` + the phone-first `LandingScreen`/`picking` state; `lib/library-damage.ts`; **the `assessPdb` fix in `recovery/assess.ts` — `for-later` still measures against `next_unused_page`** and will call healthy libraries truncated; `lib/anlz/`; `lib/tags/`; `recovery/{from-files,pdb-salvage,rebuild,rebuild-tags,engine-blobs}.ts` and the cue-aware `engine.ts`/`xml.ts`; `TrackCue`/`TrackTempo` in `types/rekordbox.ts`; `RecoverFromFilesDialog`, `RebuildFromDriveDialog`, `RecoveryReportView`; the `real/` fixture with its licence; the OneLibrary backup set (`usb/backup.ts` format 2, `auto-backup.ts`, `findLibrariesInVaults`) and `kind: 'backup'` in `recovery/index.ts`. Port the *tests* with each module — the real-export test is the one that matters. | `for-later` |
| ~~**Recovery from a legacy or OneLibrary source carried no cue points.**~~ Done on `main` 2026-12-05 (`bedeb85`): `attach-analysis.ts` reads `PIONEER/USBANLZ` and attaches cues and grids to the winning library, matching the analysis file's audio path to `Track.filePath`. **Still open:** it matches by path only, so a drive whose music was moved since analysis matches nothing; `export.pdb` rows carry an `analyze_path` naming the analysis folder, which `Track` and the parser do not read. Not run against a real drive with cues. | `main` |
| **Rebuild cannot run on a phone** — it needs the whole drive, which a phone copies first (§1s). Nothing offers cues to someone with only an iPhone. Whether any route can is open. | `main` |
| **Import a recovered XML into rekordbox and see what arrives** — playlists, `POSITION_MARK`, `TEMPO`. Nobody has. Until then every XML this app writes is "documented format", not "verified import". Also settles whether rekordbox reuses the drive's ANLZ files. | *needs the user* |
| **Hot cues above `Num="3"` and the `Red`/`Green`/`Blue` attributes are unconfirmed.** Export an XML from rekordbox with eight hot cues and coloured cues, and compare with `xml.ts`. | *needs the user* |
| **Engine blob decoders and ANLZ `PCOB`/`PCO2` have never read a real file with cues.** They follow the Mixxx wiki, libdjinterop and the crate-digger spec; the tests are built from the same descriptions. | *needs the user* |
| A **real damaged export** as a fixture (a copy of a real file with a table's pages truncated is a start, and `real-export.test.ts` already does that in memory) — and a larger real library. | *needs the user* |
| ~~Parser test coverage on `main`~~ — `rekordbox-parser.test.ts` exists (2026-12-04, §1n) and `real-export.test.ts` reads a real file (2026-12-05, §1v). | done on `main` |
| Upload `og-image.png` as GitHub social preview | *repo setting* |
| ~~**Promote the pinned Vercel deployment**~~ — the Instant-Rollback pin is lifted and pushes auto-promote again; production verified current 2026-09-01 | done |
| **Enable Web Analytics** — `<Analytics />` is mounted on both branches but the project has it off, so every beacon is dropped. Not doable from an agent container: `get_web_analytics` returns `404 Web Analytics not found` and the Vercel MCP surface has no toggle. One dashboard click, no redeploy needed. Until it is on, **no usage figure exists** — none may be written in any doc, release note or pitch. | *Vercel setting* |
| **Delete the two dead branches** — `claude/rekordbox-playlist-export-7wndye` and `zz-delete-probe`. Blocked by the proxy's `HTTP 403` on ref deletion; see the note at the top of this file. | *repo setting* |
| Deployment Protection — resolved, no action needed: production domain is public, all previews and branch aliases are SSO-gated and `noindex`. See `memorystate.md` §1b. | *Vercel setting* |
| Bundle: `main`'s main chunk is 509 KB (168 KB gzipped) now that jsPDF is lazy, `for-later`'s is ~560 KB — code-split the dialogs | both |
| Web Worker for parsing (large libraries block the main thread) | `for-later` |
| ~~Mobile layout is broken on `main`~~ — **not a bug.** The `Sheet` drawer on `for-later` was the regression and has been reverted: playlists and the full column set are visible on a phone, same layout as desktop. Pinned by `LibraryView.mobile.test.tsx`. | done 2026-08-27 |
| ~~**`main` never got the column half of that decision**~~ — it kept a `MOBILE_COLUMNS` array collapsing a phone to Title/Artist/Album, and had no pinning test. Caught 2026-10-26 by rendering at 390px; fixed and pinned the same day. | done 2026-10-26 |
| ~~**No musical Key column**~~ — done on `main` 2026-10-26: column after BPM, sorts numerically so Camelot runs 2A before 10A, hides/shows, and prints. **`for-later` still needs the table column, the sort case and the Settings toggle**; its exporters already carry key. | `for-later` |
| ~~Accessibility fixes (currently only on `for-later`)~~ — **`main` now has its own keyboard access** (b0.9 record above): modal focus trap, focusable rows, Enter plays. What remains is reconciling the two branches' versions during the port, and a screen-reader pass nobody has done. | `for-later` (reconcile) |
| **Truncated MP3 ends silently** (independent tester). A rescued file shorter than its header claims stops with no message; say the file is cut short. | `main` |
| **No "no music here" note in some folder cases** (independent tester). Picking a folder with no playable audio can leave an empty list with nothing said. | `main` |
| **Total playing time for the visible list** — left over from the old P9 shortcuts item. | `main` |
| ~~**Lazy-load `jspdf`** — eager top-level import, ~400 KB in the main chunk for a feature most sessions never use~~ — done 2026-10-26: main chunk 911 KB → 491 KB; jsPDF and autotable load on the first export | `main` |
| ~~Scaffold bloat on `main`: 42 dead modules, 35 unused packages, the scaffold's component-tagger plugin~~ — done 2026-08-14 | `main` |
| Correct the Rescue-tab promise in `recovery-note.ts:115` — the on-drive note describes a drive-scan feature the tab does not implement | `for-later` |
| ~~Dead `rating > 255` check on a `getUint8` — impossible condition posing as validation~~ — done 2026-10-26: removed, not replaced; reasoning in `memorystate.md` §2. `for-later` never had it. | done 2026-10-26 |
| ~~**Year and Label headers do not sort on `main`**~~ — fixed 2026-10-27. Both were clickable `SortColumn`s with no case in the comparator, so `comparison` stayed 0: the arrow moved and the rows did not. Five tests pin it on `main`. **`for-later` always sorted both correctly but still has no test for it** — the coverage did not port, because those tests mock `main`'s parser and use its render helper. | `for-later` |
| ~~**Recovered XML carried the wrong star rating**~~ — confirmed from the code and fixed 2026-10-27. `recovery/xml.ts` wrote `Track.rating` verbatim; `export.pdb` already stores 0/51/…/255 but OneLibrary **and Engine DJ** store a plain 0-5, so a five-star track recovered from Engine reached rekordbox as zero stars — and Engine is what recovered the drive this feature was built for. Normalised at the XML boundary; the two encodings only overlap at zero, so it needs no knowledge of the source. `xml.test.ts` is new: the emitter had no test at all. | done 2026-10-27 |
| ~~`tsconfig.*.tsbuildinfo` still tracked~~ — done 2026-08-14 | `main` |
| ~~`console.log` per album row in the parser~~ — done 2026-08-14 | `main` |
| ~~`package.json` still carried the original scaffold's name/version, no `license`/`repository`~~ — done 2026-08-14 | `main` |

## P3 — Read everything → `main` for what is read-only, `for-later` for the rest

- [~] **ANLZ reading** (`PIONEER/USBANLZ/**/*.DAT/.EXT/.2EX`) — **the reader exists on `main`**
      (`src/lib/anlz/`, 2026-12-05): beat grid, memory and hot cues, loops, phrases, the audio
      path; cues from `.EXT` replace `.DAT`. Today only recovery uses it: **Rebuild**, and attaching cues to a recovered library. **Not done:** show
      cue points or a beat grid *in the viewer* (a track's detail, the player); the waveform
      preview is kept as raw bytes and not drawn; `PCOB`/`PCO2` have never been read from a real
      file with cues. → `main`
- [x] ~~**Device Library Plus reading**~~ — done, and it needed no WASM. Moved to P7.
- [ ] **Artwork** from the `artwork` table (page type 13).
- [~] **History playlists** (types 11/12) — what you actually played, per gig. *Read by the
      recovery page scan only* (`pdb-salvage.ts`, as a `HISTORY` folder in a recovered XML),
      from synthetic pages; the real fixture's history pages hold no rows. The viewer's ordinary
      reader still ignores them, and nothing yet turns a gig into a tracklist (P11). → `main`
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

## P8 — Recover a damaged drive → **`main` has all of it; `for-later` has only the original 2026-08 version**

The 2026-12-05 routes below exist on `main` only; `for-later` has the original assessment,
Engine read and XML (and the `assessPdb` bug of `memorystate.md` §1v). Built against a real casualty and verified against it: 52 playlists, 721 tracks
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
- [x] Tests on synthetic fixtures reproducing the real failure shape (`assess.test.ts` and
      friends). **Their `next_unused_page` assumption was wrong** and was caught only by a real
      export (`memorystate.md` §1v, 2026-12-05) — the fixture builder in `assess.test.ts` now
      models a real table list.
- [ ] **Serato and Traktor as further sources.** Same premise as Engine: another
      library on the same stick that was not open when it died. (Serato's route is one of the
      researched routes below and needs the same decision.)
- [ ] **Carve unallocated space** for a previous `export.pdb`. exFAT does not zero
      freed blocks, so the old database often still exists. Needs raw block access,
      which a browser cannot do — a desktop-tier feature.
- [x] **Recover from individually picked database files** — works on a phone. `from-files.ts`,
      `RecoverFromFilesDialog`. `main`, 2026-12-05. Not tried on a physical phone.
- [x] **Page-scan salvage** of `export.pdb`, with HISTORY set lists. `pdb-salvage.ts`. Used only
      where it finds more; may resurrect deleted rows. `main`, 2026-12-05. History decoding is
      synthetic-only. `exportExt.pdb` is deliberately not salvaged (its page types collide).
- [x] **Cue points, loops and beat grids in the recovery XML**, from Engine DJ
      (`engine-blobs.ts`) or from `USBANLZ` (below). `main`, 2026-12-05. XML unverified in
      rekordbox; hot cues above `Num="3"` and colour attributes unconfirmed.
- [x] **Recover cues from `PIONEER/USBANLZ`** — done as **Rebuild from the music files**
      (`rebuild.ts`, `RebuildFromDriveDialog`, with the tag reader `src/lib/tags/`): a
      collection with cues and grids and **no playlists** (an optional folder-per-album list is
      not the DJ's playlists). Whole drive only. `main`, 2026-12-05.
- [x] **Recovery reads the app's own backups** (`kind: 'backup'`, `findLibrariesInVaults`) —
      `export.pdb` of the newest four verified snapshots. `main`, 2026-12-05.
- [x] Join cues to a recovered library by audio path — done for `USBANLZ` (`attach-analysis.ts`).
- [ ] Match tracks across *sources* by file path so a partial legacy library can be
      merged with a healthy Engine one rather than one replacing the other. Read
      `analyze_path` from the track rows to match analysis folders without relying on `PPTH`.
- [ ] A recovery source for a OneLibrary-only backup (see Backups above).
- [ ] Tell the user how long Rebuild will take before it starts, from the file count and the
      bytes it has read so far (`bytesRead` is already reported). Measured nowhere on a real
      stick.

### Researched routes awaiting the owner's choice — **needs a decision, not planned work**

Each was researched on 2026-12-05. None is built, none is scheduled, and none should be started
until the owner picks. All would stay read-only and end in rekordbox XML, like every route above.

| Route | What it would bring back | Status |
|---|---|---|
| **OneLibrary WAL replay** — apply a committed `exportLibrary.db-wal` to the decrypted `.db` in memory | Changes rekordbox committed to the WAL but never checkpointed into the database | *needs a decision* |
| **rekordbox 7.3+ `DeviceLibBackupPreMerge`** | The library files rekordbox keeps before it updates a connected device. Today recovery only *tells* the DJ about it: the advice text in `recovery/index.ts` places it in the computer's `Pioneer/rekordbox6` application-data folder, from which files can be picked. Where it can appear (stick or computer) should be settled before building | *needs a decision* |
| **Serato data inside the audio files** | Cue points stored in the music's own tags, independent of any database | *needs a decision* |
| **Engine rollback journal** | The pre-transaction pages of an Engine `m.db` cut off mid-write. Today a `-journal` is only noted, not applied | *needs a decision* |
| **Engine v1 / `hm.db`** | Older Engine libraries, and `hm.db` (Engine's history). Today only `Engine Library/Database2/m.db` is read; `from-files.ts` accepts a picked `hm.db` but nothing reads it | *needs a decision* |

## P9 — Audition player → **shipped on both branches; `main` is well ahead** (see the P2 port rows)

A transport pinned to the bottom, modelled on the RA-NYC PlayerBar. Double-click
a row on desktop, single tap on mobile, or Enter on a focused row (`main`). The queue is whatever
is on screen, so next/previous follow the current sort and filter.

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
      beatgrid for every track. **The ANLZ reader now exists** (`src/lib/anlz/`, `main`,
      2026-12-05) and returns the 400-column `PWAV` preview as raw bytes; nothing draws it. To do:
      find the analysis file for a track (Rebuild already matches path to folder), decode the
      preview, draw it in the scrubber. A phone copies the files it is given (§1s), so on an
      iPhone this only works if the analysis files are picked too.
- [ ] Cue-point markers on the scrubber, same source (`PCOB`/`PCO2` are read; see P3 for the
      real-file caveat).
- [x] ~~Remember volume across sessions.~~ Done on `main` (b0.9): localStorage `rekordbox-volume`.
- [x] **Media keys** — done on `main` (2026-12-05, b0.9): `useMediaSession` (metadata, play, pause,
      stop, next/previous, seek, position). **Not verified** with real keys or a lock screen, nor
      whether they reach Web Audio tracks (AIFF/WAV).
- [x] ~~**Volume / gain control.**~~ Done on `main` (b0.9): gain node for decoded audio,
      `audio.volume` for native, slider and mute in `PlayerBar` (hidden on a phone, which has
      hardware buttons), Ctrl/Cmd+↑/↓ and M.
- [ ] **Shuffle and repeat.** Neither exists. → `main`
- [ ] **Queue editing** — the queue is the list on screen; there is no "play next" or reorder. → `main`
- [x] **Works without the File System Access API** (`main`, 2026-12-01): a whole drive via
      a directory input in Firefox and Safari; on a phone, **Add audio** matches picked
      files to tracks by name. Never silent — the bar always says why there is no sound.
- [x] ~~Keyboard shortcuts (space, arrows)~~ — done on `main` (b0.9 record above). Headless
      Chromium only; Safari, Firefox and a Mac keyboard are on the 1.0 list. Total playing time
      for the visible list is still open (P2).
- [ ] Remember added audio between visits, so a phone user does not re-pick every time.
      Needs IndexedDB and a size cap; ask before building.

## P11 — What DJs ask for → `main`, all read-only

From forum research on 2026-12-04 (excerpts, not counts — treat the order as a rough
signal). Each of these reads the stick and writes nothing.

- [ ] **Pre-gig drive check.** One screen: tracks whose audio file is missing from the
      stick, duplicate entries, tracks with no analysis data, formats a given player
      refuses. The most common complaints are all variations of "it failed at the gig".
- [ ] **Gig history to tracklist.** The HISTORY playlists a player writes to the stick,
      as text ready to paste into Mixcloud or 1001Tracklists. The history tables are now *decoded*
      (`pdb-salvage.ts`, recovery only, synthetic pages); the viewer does not read them and
      nothing formats a tracklist.
- [ ] **Compare two sticks**, and save cue points to XML. *Saving cues to XML now exists for
      recovery only* (`xml.ts`); there is no "export this library's cues" from a healthy one.
      Restoring cues to a drive is a write and belongs on `for-later`.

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
- [ ] Tag the b0.9 release (`0.9.0-beta`) and cut a GitHub Release; tag 1.0 only once
      `docs/RELEASE-1.0.md` passes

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
