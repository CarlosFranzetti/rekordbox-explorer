# Working session transcript — part 4 of 4

See [README](README.md) for what this is and what was removed.

## Owner — 2026-12-05 08:22 UTC

Actually push whatever is working and then continue with all the agents as before make sure to suggest more record methods and the main screen should have open usb  export pdb play music and then the tools continue all in paralele and let's get these features up and running

**Orchestrator:** Two test fixtures disagree with my narrowed rule; checking how they build their headers so the rule is right for both synthetic and real files, then pushing.

**Orchestrator:** Regression is green on the real export and all earlier flows. Pushing that now, then merging the OneLibrary backup work that just finished.

**Orchestrator:** Recovery now checks the app's own backups on the drive (566 tests pass). Adding a test for that, then deploying and relaunching the agents you asked for.

**Orchestrator:** A type error in my new test slipped into that push (the build step failed locally, so the live site is still on the previous good build). Fixing it right now.

> **Brief to an agent — Main screen: open, play, tools**
>
> You are a senior front-end engineer with a designer's eye, in a git worktree of `rekordbox-explorer` (React 18 + Vite + TypeScript + Tailwind 3 + Vitest; a browser-only tool for a DJ's rekordbox USB). Read CLAUDE.md first ("Writing for users", "Important notes"). Start with: `git fetch origin && git checkout -B wip/main-screen origin/main && npm install`.
> 
> THE OWNER'S INSTRUCTION, in their words: "the main screen should have open usb, export pdb, play music and then the tools." They had earlier chosen mockup direction B ("rows in a DJ's words") from <scratchpad>/mock/index.html (LOOK at mock/option-b.png and mock/all-phones.png with the Read tool for the visual language: rows with an icon, a short title, one description line and a chevron; quiet footer). Combine the two: B's look, the owner's order and grouping.
> 
> THE SCREEN (idle state), top to bottom:
> 1. Logo + "Rekordbox Explorer" + one short line.
> 2. Three primary rows:
>    - **Open USB** — the whole drive: library and music together. Calls `onSelectFolder`.
>    - **Open export.pdb** — the library file on its own. Calls `onSelectFile`. One line says where it is: PIONEER → rekordbox → export.pdb.
>    - **Play music** — no rekordbox needed. Calls `onBrowseFolder`.
> 3. A "Tools" group, visually quieter (smaller rows or a two-column grid on desktop), each with a one-line description:
>    - **Recover a damaged library** → `<RecoverFromFilesDialog />` (pick the small database files; works on a phone)
>    - **Point an XML at a new drive** → `<RelocateXmlDialog />`
>    - and, ONLY when a drive is open but its library is not usable (`rootHandle` set and status is error/partial/invalid): **Search this drive for another copy** → `<RecoveryDialog root={rootHandle} />`, **Rebuild from the music files** → `<RebuildFromDriveDialog root={rootHandle} />`, **Backups** → the existing `<BackupsDialog …>` exactly as it is wired today. In those states this group moves ABOVE the three primary rows, directly under the message, because that is what the person needs next.
> 4. Feedback link and `<DonateSection />`, quiet.
> 
> DEVICE RULES — these are hard-won fixes; read the current `src/components/LandingScreen.tsx` line by line first and keep every behaviour:
> - `picksAreCopied()` (`src/lib/device.ts`): on a phone every picked file is copied before the page can read it, so handing it a whole drive looks like a hang. On such a device the ORDER of the three rows changes so the safe one is first and visually primary: **Open export.pdb** first, **Play music** second (there `onBrowseFolder` picks a few tracks), and **Open USB** third, visibly marked "Slow on a phone — it copies every track first", still tappable (`onSelectFolder`); keep the "play a whole folder" link (`onBrowseWholeFolder`) as small text. On a computer the order is exactly the owner's: Open USB, Open export.pdb, Play music, with Open USB primary.
> - Where the browser has only a directory input (`!isFileSystemAccessSupported() && isDirectoryInputSupported()`, not a phone — Firefox, desktop Safari) the reassurance that the browser's word "upload" does not mean anything leaves the device must be visible with the Open USB row. Where no folder can be opened at all and it is not a phone, Open USB is not offered and Open export.pdb is primary, with the existing explanation.
> - The three hidden `<input type=file>` elements (library file with its `accept`; the multi-file audio input with `AUDIO_ACCEPT` and `data-browse-files`; the `webkitdirectory` input with the attribute spread exactly as now) and the `cancel`-event effect: unchanged in behaviour. Tests elsewhere find them by `input[webkitdirectory]`, `input[type=file]:not([webkitdirectory]):not([multiple])` and `[data-browse-files]`.
> - The waiting panel (`picking` / `onStopWaiting`) replaces the rows while the browser has been asked for files — keep its wording.
> - Status states `loading`, `partial` (with `CompatibilityInfo`, Full Scan, Choose Another), `invalid` ("Browse and play these files anyway" via `onBrowseCurrentFolder`), `error` (message + the right retry per device). Keep `CompatibilityInfo` and `PlayerRow` exported.
> 
> YOU OWN: `src/components/LandingScreen.tsx`, a new `src/components/LandingScreen.test.tsx`, new presentational components under `src/components/landing/`. The dialogs render their own trigger buttons today, which fights a row layout. You MAY make one small, backwards-compatible change to each of `RelocateXmlDialog.tsx`, `RecoverFromFilesDialog.tsx`, `RecoveryDialog.tsx`, `RebuildFromDriveDialog.tsx` and `BackupsDialog.tsx`: an optional `trigger?: (open: () => void) => ReactNode` render prop used in place of the built-in button when provided (default behaviour and every existing test unchanged). Do not change anything else in them. Do NOT edit `useRekordbox.ts`, `Index.tsx` (LandingScreen's props stay exactly as they are — you may ignore one, not add a required one), `LibraryView.tsx`, `PlaylistSidebar.tsx`, `src/lib/*`, `App.tsx`, `index.html`, or docs.
> An earlier engineer's unfinished, unreviewed attempt at direction B is one commit on `origin/wip/landing-b` (`src/components/landing/JobRow.tsx`, `DialogRow.tsx`, a rewritten LandingScreen and a test). Read it (`git diff origin/main...origin/wip/landing-b` — note main has moved since: LandingScreen on main gained a block mounting RecoveryDialog and RebuildFromDriveDialog) and reuse what is good; do not trust it.
> 
> QUALITY BAR: sentence case; no emoji, no exclamation marks, no "simply". Row = real `<button>` at least 56px tall, visible focus ring, hover state. Title 2–4 words; description one line of ≤ 70 characters saying what happens. Exactly one primary-blue row at a time. Use theme tokens (bg-background, bg-card, border-border, text-foreground, text-muted-foreground, text-primary, bg-primary…) so all four themes work — no hex colours; measure the contrast of the primary row's label in each theme (dark, midnight, light, arctic — see `src/index.css` and `src/hooks/useSettings.ts` for how a theme is applied) and if `text-primary-foreground` is below 4.5:1 on `bg-primary`, fix it inside your component and report the numbers. 320px and 390px: no horizontal scroll, and all three primary rows visible without scrolling on 390×844. 1280px: a centred column about 520–560px wide, tools in two columns if that reads better. Respect `prefers-reduced-motion`. Keyboard: everything reachable in visual order.
> 
> TESTS (`src/test/render.tsx`; no @testing-library on this branch): desktop — the three rows appear in the owner's order and call `onSelectFolder`, `onSelectFile`, `onBrowseFolder`; phone (mock `matchMedia('(pointer: coarse)')` true, no `showDirectoryPicker`) — order is export.pdb, Play music, Open USB, and the USB row carries the slow-on-a-phone note; waiting panel replaces the rows and its button calls `onStopWaiting`; `error` shows the message with the tools group above the primary rows and, with `rootHandle`, the three drive tools; `invalid` shows "Browse and play these files anyway"; the three hidden inputs are present by the selectors above; the "upload" reassurance in the directory-input-only case. Run `npx vitest run`, `npx tsc -p tsconfig.app.json --noEmit`, `npm run lint`, `npm run build` — all must pass, and `npm run build` MUST print "built" (a type error in a test file breaks the production build).
> 
> REAL-BROWSER CHECK (mandatory): serve with `node scripts/serve-production.cjs "$PWD/dist" "$PWD/vercel.json" 4633` (kill only the PID you start). Playwright: /opt/node-tools/node_modules/playwright. Always `LANG=C.UTF-8 LC_ALL=C.UTF-8`. NEVER take a `fullPage` screenshot in a mobile profile before interacting (it disturbs touch emulation). End-to-end scripts that drive the CURRENT screen by button names live in <scratchpad>/ : `phone.cjs`, `journey.cjs`, `browse.cjs`, `real.cjs`, `player-4391.cjs` (and test sticks FMT, PLAIN, REALSTICK, REALBAD beside them). Copy them to your own scratch dir, point them at 4633, update the button names to your new labels, and make ALL of them pass — they prove the phone flow, the damaged-library journey, folder browsing, the real rekordbox export and playback still work. Then screenshot at 320, 390 and 1280 in the default theme, 390 in the other three themes, plus the waiting panel, the `error` state with a drive open, and the phone layout. LOOK at every screenshot with the Read tool and fix what is wrong.
> 
> Commit EARLY and OFTEN and `git push -u origin wip/main-screen` after each meaningful step — sessions get cut off without warning and unpushed work is lost (it happened to the engineer before you). Push to no other branch. End every commit message with:
> 
> Final report (short, factual): pushed commit hash, test count, an old-label → new-label table, which end-to-end scripts pass (and the paths of your updated copies), contrast numbers per theme, screenshot paths, anything unverified.

> **Brief to an agent — Attach cues to every recovery**
>
> You are a senior engineer in a git worktree of `rekordbox-explorer` (React 18 + Vite + TypeScript + Vitest; a browser-only tool for a DJ's rekordbox USB). Read CLAUDE.md first — "Recovery" is binding (read-only; XML out; never throw on damaged input). Start with: `git fetch origin && git checkout -B wip/cues-everywhere origin/main && npm install`.
> 
> THE GAP: recovery finds a DJ's playlists from several sources — `export.pdb` (ordinary read or page scan), OneLibrary, an Engine DJ library, or a backup — and writes rekordbox XML. The XML writer can now emit cue points, hot cues, loops and beat grids (`Track.cues`, `Track.beatGrid` in `src/types/rekordbox.ts`; see `src/lib/recovery/xml.ts`). But `export.pdb` and OneLibrary carry NO cues: on a rekordbox stick those live in `PIONEER/USBANLZ/**/ANLZ0000.DAT` and `.EXT`. So every recovery from those sources comes back with all cue points missing, even though the cue files are sitting on the same stick. A real user's stick is in exactly this state: corrupt `export.pdb`, intact `USBANLZ`.
> 
> BUILD `src/lib/recovery/attach-analysis.ts` (new) + tests, and wire it in:
> 1. `attachAnalysis(root, db, { signal?, onProgress? }): Promise<{ db: RekordboxDatabase; report: AttachReport }>` — walk `PIONEER/USBANLZ/**` (the walking and ANLZ-pairing code already exists in `src/lib/recovery/rebuild.ts` for the "rebuild from files" feature: read it, and EXTRACT the shared pieces into a small module both use rather than copying them — keep `rebuild.ts`'s exports and tests passing), parse each `.DAT` + `.EXT` with `src/lib/anlz/` (`parseAnlz`, `mergeAnlz`), and match each analysis file to a track by its PPTH path against `Track.filePath`: both normalised to NFC, case-folded, forward slashes, one leading slash (reuse `normalisePath` from rebuild.ts). For each matched track that has no cues/grid of its own, fill `cues` and `beatGrid` (use the existing `cuesToTrackCues` / `gridToTempos` helpers). A track that ALREADY has cues from its source (Engine) keeps them — never merge two cue sets, never overwrite; count it. Return a NEW database object; do not mutate the input.
>    `AttachReport` = { analysisFiles, matched, tracksGivenCues, tracksGivenGrid, cuesAttached, keptOwnCues, unmatchedAnalysis, unmatchedTracks, failedReads, notes: string[] }.
>    Also: `export.pdb` track rows carry an `analyze_path` string (see Deep Symmetry https://djl-analysis.deepsymmetry.org/rekordbox-export-analysis/exports.html and `src/lib/rekordbox-parser.ts` — check whether the parser reads string index for analyze_path; if `Track` does not carry it, do NOT change the Track type or the parser — match by PPTH only, and say in your report that analyze_path matching was left out).
> 2. Wire into `src/lib/recovery/index.ts` → `attemptRecovery(root)`: after the best source is chosen and BEFORE the XML is written, if the drive has a `PIONEER/USBANLZ` folder, run `attachAnalysis` on the best source's library (and only that one — it can be thousands of small reads). It must never make recovery fail: wrap it, and on any error keep the library as it was and add a note. Extend `RecoveryReport` additively with `analysis?: AttachReport`. The summary sentence about cue points near the end of `attemptRecovery` (search for "Cue points came back") must now tell the truth for this case: e.g. "Cue points for 412 of 480 tracks were read from the analysis files on the drive and are in the file." Keep the existing sentences for the other cases.
>    `attemptRecovery` is also called with a virtual root built from a few picked files (`src/lib/recovery/from-files.ts`, used on phones) where there is no USBANLZ — that path must behave exactly as before.
> 3. `src/components/RecoveryReportView.tsx` (shared by both recovery dialogs): show the analysis result in one plain line when `report.analysis` exists, and while recovery runs on a big stick the user must not stare at nothing — check how `RecoveryDialog.tsx` shows the busy state and, if `attemptRecovery` has no progress callback, add an optional `onProgress` parameter (additive; default behaviour unchanged) and show "Reading cue points 1,204 of 3,180". Keep changes to the two dialog files minimal.
> 
> RULES: bounded concurrency (about 4 reads at a time); skip `.2EX`; skip any `.DAT`/`.EXT` over 4 MB; honour an AbortSignal; never throw out of `attachAnalysis`; no console.log; comments explain why. Do NOT touch `LandingScreen.tsx`, `src/lib/usb/*`, `src/lib/anlz/*`, `src/types/rekordbox.ts`, `xml.ts`, `engine.ts`, `pdb-salvage.ts`, docs — other engineers are editing those in parallel.
> 
> TESTS (`src/test/fixtures/memory-fs.ts` is the in-memory drive; the real rekordbox export in `src/test/fixtures/real/` has `export.pdb` whose six tracks have paths like `/Contents/Loopmasters/UnknownAlbum/Demo Track 1.mp3` — build synthetic ANLZ files whose PPTH matches those paths, using a small builder; look at how `src/lib/recovery/rebuild.test.ts` builds ANLZ bytes and reuse that helper if it is exported, else add a shared test helper under `src/test/fixtures/`): cues attached by path with NFD/upper-case PPTH; a track with its own cues keeps them; unmatched both ways; a failing read is counted, not fatal; abort; no USBANLZ → database returned unchanged, report zeros; end-to-end `attemptRecovery` on a memory drive with the real export.pdb + synthetic USBANLZ → the XML contains `POSITION_MARK` and `TEMPO` for the matched tracks and the summary says so; the from-files route unchanged. Run `npx vitest run`, `npx tsc -p tsconfig.app.json --noEmit`, `npm run lint`, and `npm run build` (it MUST print "built" — a type error in a test file breaks the production build).
> 
> REAL-BROWSER CHECK: a damaged copy of a real rekordbox stick is at <scratchpad>/REALBAD (real export.pdb with its table index destroyed, the real USBANLZ folder, three generated audio files) and a driver at .../scratchpad/real.cjs — copy both to your own scratch dir (do not modify the originals), serve your build with `node scripts/serve-production.cjs "$PWD/dist" "$PWD/vercel.json" 4655` (kill only your PID), `LANG=C.UTF-8 LC_ALL=C.UTF-8`, and confirm the recovery report now mentions analysis and the downloaded XML has `TEMPO` elements for the tracks whose real ANLZ files carry a beat grid (the real sample files contain grids but no cue points — say so; cue attachment is therefore proven only on synthetic files).
> 
> Commit EARLY and OFTEN and `git push -u origin wip/cues-everywhere` after each meaningful step — sessions get cut off without warning and unpushed work is lost. Push to no other branch. End every commit message with:
> 
> Final report (short, factual): pushed commit hash, test count, what was extracted and shared with rebuild.ts, the browser result, and anything unverified.

> **Brief to an agent — More recovery methods research**
>
> Research task. Do NOT edit, commit or push anything. Read the repository at /home/user/rekordbox-explorer only through `git -C /home/user/rekordbox-explorer show origin/main:<path>` (the working tree is being edited). Use the web. No personal names or emails in search queries. Every claim about a file format or a product needs a source URL or a repo file:line; label anything unconfirmed UNVERIFIED. Do not guess, do not pad, and do not repeat what is already built.
> 
> CONTEXT. "Rekordbox Explorer" is a free browser-only tool for a DJ's rekordbox USB stick. Its owner asked: "suggest more recovery methods." As of today the tool ALREADY has (read `CLAUDE.md`, `memorystate.md`, `src/lib/recovery/index.ts`, `pdb-salvage.ts`, `rebuild.ts`, `from-files.ts`, `src/lib/usb/backup.ts`, `src/lib/anlz/`, `src/lib/tags/`):
>  1. ordinary read of `export.pdb`; 2. page-scan salvage of a damaged `export.pdb` incl. the players' HISTORY set lists; 3. OneLibrary (`exportLibrary.db`, SQLCipher) read with a forgiving b-tree walker; 4. Engine DJ `m.db` incl. cue points; 5. recovery from individually picked database files (phones); 6. rebuild from `Contents/` audio tags + `USBANLZ` cue/grid files; 7. the tool's own on-drive backups (two vaults; export.pdb, exportExt.pdb, OneLibrary + WAL) and recovery reading those; 8. output: rekordbox XML with cues and grids; 9. re-rooting paths in an XML. Being built right now: attaching USBANLZ cues to every recovery route.
> 
> FIND WHAT IS STILL MISSING. Investigate each candidate below, and add your own. For each: is it real, what exactly would it bring back, what does it need, can a browser do it, and how much work is it?
>  A. **SQLite WAL / journal replay for OneLibrary and Engine.** The repo notes a fresh rekordbox export leaves most of OneLibrary in `exportLibrary.db-wal` (memorystate §1d). Does the tool replay the WAL today or only read the main file (check `src/lib/onelibrary/`)? WAL frame format (https://www.sqlite.org/fileformat2.html#walformat), checksums, salt, how to pick the last valid commit; for SQLCipher each page in the WAL is encrypted — same key/IV scheme? Rollback journals (`-journal`): can a hot journal restore the PRE-crash state of a database that was mid-write?
>  B. **Freelist and unallocated pages inside SQLite files** (deleted playlists still present in free pages; "sqlite deleted record recovery", e.g. undark, bring2lite, FQLite papers) — applicable to Engine `m.db` and decrypted OneLibrary?
>  C. **Engine DJ's other databases and backups**: `Engine Library/Database2/hm.db` (history), older `Engine Library/m.db` / `p.db` (Database v1 layout), `Engine Library/Database2/*.backup`? What does Engine DJ desktop / hardware write as backups? (Mixxx wiki "Engine Library Format", libdjinterop.)
>  D. **Serato, Traktor, VirtualDJ and Mixxx leftovers on the same stick**: `_Serato_/` (database V2, `Subcrates/*.crate`, and cue points/beatgrids in ID3 GEOB "Serato Markers2" / "Serato BeatGrid" tags INSIDE the audio files), Traktor `collection.nml` and its ID3 PRIV/TRAKTOR4 frames with cue points, VirtualDJ `database.xml`, `.m3u/.m3u8` playlists anywhere on the stick. Cue points stored inside the audio files themselves would survive any database loss — document the Serato and Traktor tag formats with sources (e.g. https://github.com/Holzhaus/serato-tags , Mixxx source). This could be significant: many DJs have used Serato on the same files.
>  E. **rekordbox's own tags inside audio files**: does rekordbox write anything into the files (e.g. comment/key/BPM tags when "write value to ID3 tag" is enabled; MyTag in comments)? Anything recoverable?
>  F. **`exportExt.pdb`** MyTags and **`PIONEER/rekordbox/share/`**, **`PIONEER/USBANLZ` structure as an index**: can playlists be inferred from ANLZ folder naming/order or the `.2EX`? What determines the `Pxxx/xxxxxxxx` folder names (a hash of the path? crate-digger/pyrekordbox source) — could a track list be rebuilt from them alone?
>  G. **The CDJ/XDJ/controller side**: do players write anything else to the stick — `PIONEER/MYSETTING*.DAT`, `DEVSETTING.DAT`, history in export.pdb, "playlist bank"/hot cue bank tables, tag list — and does rekordbox desktop offer "Devices → import playlist / update collection from device" needing a readable export.pdb?
>  H. **Filesystem-level recovery in a browser**: can a web page read a raw disk image file (a `.img`/`.dd` the user made) and (1) parse FAT32/exFAT to list deleted directory entries and cluster chains for a previous `export.pdb`, (2) carve PDB pages by signature from unallocated space, ordering them by their `page_index` and sequence fields? exFAT/FAT32 on-disk layout sources; how rekordbox writes export.pdb (rewrite in place, or write new + rename — which decides whether an old copy survives in free space). How would a non-technical DJ make an image on Windows/macOS (name specific free tools and exact steps, sourced)?
>  I. **Cloud and account-side copies**: rekordbox Cloud Library Sync, "Device Library Backup" (which plans, where stored), CloudDirectPlay, Dropbox/Google Drive version history of `master.db` backups; Engine DJ / SoundSwitch cloud; Beatport/Beatsource/Tidal "My Playlists" as partial reconstruction.
>  J. **From a recording or a set list**: 1001tracklists / Mixcloud / KUVO (rekordbox KUVO uploaded set lists from CDJs) history as a way to rebuild playlists by track name matched against `Contents/`.
>  K. **Fuzzy re-linking**: matching a recovered playlist's track names/paths to files that were renamed or moved (by duration + tags + audio fingerprint such as Chromaprint — feasible in a browser via WebAssembly?).
>  L. Anything commercial recovery firms or forensic tools do for USB sticks that a browser could imitate, and anything a DJ should do BEFORE disaster (e.g. export playlists as text/M3U alongside).
> 
> DELIVERABLE (under 1200 words): a ranked table — route · what it brings back that the tool cannot get today · what must exist · phone? · browser effort S/M/L with a one-line reason · confidence (confirmed by source / inferred). Then: (a) the FIVE you would build next, in order, each with the first concrete step; (b) which are dead ends and why, so nobody wastes time; (c) what the tool should start saving NOW so that future recoveries are complete (cheap, automatic); (d) a short honest paragraph for THIS user — corrupt export.pdb, intact Contents and USBANLZ, an Engine library on the stick, no computer collection — on the best order to try things with what exists today.

> **Brief to an agent — Independent tester, current build**
>
> You are an independent QA engineer. You did not write this code; your job is to find what is broken, not to confirm that it works. Do NOT edit, commit or push anything in /home/user/rekordbox-explorer. Work only in a NEW directory <scratchpad>/qa2/ (an earlier tester was cut off; ignore `qa/`).
> 
> THE PRODUCT: "Rekordbox Explorer", a browser-only tool for a DJ's rekordbox USB stick. Read CLAUDE.md and README.md via `git -C /home/user/rekordbox-explorer show origin/main:<path>`. The working tree there is mid-edit, so build your own clean copy of what is deployed: `git -C /home/user/rekordbox-explorer worktree add <qa2>/src origin/main --detach`, then in it `npm install && npm run build`, and serve with production security headers: `node scripts/serve-production.cjs "$PWD/dist" "$PWD/vercel.json" 4555 &` (port 4555 is yours; remember the PID and kill only that). Playwright is at /opt/node-tools/node_modules/playwright (symlink `playwright` and `playwright-core` into qa2/node_modules); `chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] })`; ALWAYS run node with `LANG=C.UTF-8 LC_ALL=C.UTF-8`. NEVER take a `fullPage` screenshot in a mobile device profile before interacting — it disturbs touch emulation.
> 
> TEST DATA on disk (read-only; copy what you need): <scratchpad>/ contains FMT (synthetic stick, 15 audio formats + library), PLAIN (music folder, no library), BIG (20,000-track library), REALSTICK (a REAL rekordbox export with matching audio), REALBAD (the same with its table index destroyed), and driver scripts showing how inputs are driven — formats.cjs, browse.cjs, transport.cjs, phone.cjs, journey.cjs, real.cjs, perf.cjs, bk2/check.cjs (backups through an OPFS directory). The app is exercised by deleting `window.showDirectoryPicker` in an init script so it uses `<input type=file webkitdirectory>`, which Playwright fills with `setInputFiles(directory)`. A fixture builder for your own libraries is in scratchpad/fx/ (make2.ts, make3.ts; run with `npx tsx` from your repo copy). ffmpeg: /usr/bin/ffmpeg.
> 
> HUNT FOR FAILURES on BOTH a desktop profile and `devices['iPhone 13']`. The owner's real complaints were: the player silently doing nothing, the page appearing to hang, a corrupt library, and misleading messages. Prioritise the newest, least-tested features:
> 1. Damaged libraries: zero-byte export.pdb; truncated at 1 KB, 25%, 50%, 90%; middle third overwritten with 0xFF; header zeroed; table pointers zeroed (REALBAD); a healthy REAL export must load with NO warning. For each: is the message true, does it say what to do, and does each offered tool (Recovery, Rebuild from files, Recover from database files, Backups) actually work from that screen? Does anything ever claim success with zero tracks?
> 2. "Recover playlists from the database files": pick nothing useful (a jpg, an mp3), pick only a damaged export.pdb, pick the same file twice, pick 30 files, a 50 MB junk file named m.db. Is the downloaded XML well-formed in every case where one is offered?
> 3. "Rebuild from files" on REALBAD and on a folder with no USBANLZ, with 2,000 files (generate tiny valid mp3s), with a file that vanishes mid-scan (hard — skip if impractical), pressing Stop mid-scan then starting again, closing the dialog mid-scan. Check the XML: every `Location` decodes to a real path, counts match the report, special characters (`&`, `#`, `%`, quotes, emoji, combining accents) survive.
> 4. Backups (bk2/check.cjs shows the OPFS technique): turn automatic backups on and reopen five times; restore then immediately restore the pre-restore snapshot; delete the newest; set keep-N to 3 with 6 present; open a drive with only OneLibrary; cancel the restore confirm.
> 5. The player: five tracks clicked within a second; play/pause ten times quickly; seek to the end, to 0, and repeatedly; let a track end then press play; next/previous at both ends; close mid-load; change playlist/sort/search while playing; a 0-byte audio file; an .mp3 that is really text; names with `#`, `%`, `?`, `&`, emoji, 200 characters; the same file name in two folders; the 20,000-track library — play from the last row.
> 6. Browse and play a folder: five levels deep, 3,000 files, no audio, going up from the root.
> 7. The phone opening screen: every button, cancelling each picker, the waiting panel and its exit.
> 8. Search with `( [ * \ +` and 500 characters; sort every column twice; hide/show and resize columns.
> 9. XML relocation tool: tiny valid XML, empty file, 5 MB of non-XML.
> 10. Keyboard only: can the opening screen, a dialog, and the player (incl. the seek slider) be operated without a mouse? Do icon-only buttons have accessible names? Horizontal scroll at 320px anywhere?
> 11. For the WHOLE run collect `pageerror`, `console.error`, unhandled promise rejections (listener via `addInitScript`) and Content-Security-Policy violations. Expected noise: only `/_vercel/insights/script.js` missing on the local server.
> 
> REPRODUCE each failure twice before reporting it, with a minimal repro.
> 
> DELIVERABLE: a report ranked most severe first, at most 20 items. Each: one-line title; severity (blocks a DJ / wrong or misleading / cosmetic); exact steps and inputs; what happened vs what should; evidence (console text, or a screenshot path under qa2/ that you LOOKED at with the Read tool, or measured values); your best guess at the cause with file:line on origin/main if you looked. Then: what you tested that worked, and what you did not reach. Say plainly what headless Chromium cannot tell us (a real iPhone, a real USB stick, audible sound). No style opinions as bugs. When finished, kill your server and run `git -C /home/user/rekordbox-explorer worktree remove --force <qa2>/src`.

> **Brief to an agent — Update all documentation**
>
> You are the technical writer for `rekordbox-explorer` (a browser-only tool for a DJ's rekordbox USB), working in a git worktree. Start with: `git fetch origin && git checkout -B wip/docs-dec5 origin/main`. You change DOCUMENTATION ONLY: `README.md`, `memorystate.md`, `memory.md`, `roadmap.md`, `trd.md`, `prd.md`, `database.md`, `CLAUDE.md`, `PRIVACY.md`, `SECURITY.md`, `CONTRIBUTING.md`, `docs/*`. Do NOT touch anything under `src/`, `scripts/`, `public/`, `index.html`, `package.json` or `.github/` — engineers are editing code in parallel.
> 
> Read first, fully: `CLAUDE.md`, `memorystate.md`, `README.md`, `roadmap.md`. They have a strong, plain house style — match it: say what happened, why, and what it cost; no marketing; decisions with reasons; honest about what was not verified. The docs are the project's memory for the next engineer or agent arriving cold.
> 
> WHAT HAPPENED ON 2026-12-05 and is NOT yet documented (verify every item against the code and `git log origin/main --since=2026-12-04` before writing it — do not write anything you cannot see in the repository; where the log and this list disagree, the repository wins):
> 1. **The iPhone "hang" was the phone copying the whole drive.** WebKit's document picker "always produces copies" (https://bugs.webkit.org/show_bug.cgi?id=228683), so picking a stick made iOS copy every track before the page was told anything. `src/lib/device.ts` `picksAreCopied()`; the phone-first opening screen; the waiting panel that says what is being waited for (`picking` state in `useRekordbox.ts`, `cancel` events in `LandingScreen.tsx`); the library view no longer asks a phone to connect the USB folder. Why "cache only the current and next track" is impossible in a web page on iOS, and that a native app would read in place.
> 2. **A damaged export.pdb used to load as "Successfully loaded 0 tracks".** `src/lib/library-damage.ts`; an intact OneLibrary is shown instead when the drive has one.
> 3. **The first real rekordbox export** entered the repo as a fixture (`src/test/fixtures/real/`, from pyrekordbox's MIT test data — read its README) and immediately exposed a bug: `assessPdb` measured files against `next_unused_page`, which counts page numbers rekordbox has RESERVED, so every healthy library was reported "truncated, 85% written" (53 claimed vs 45 present; a healthy file is exactly `max(last_page)+1` pages; blank pages are normal unless a table's chain runs through one). That check fed the new damage warning, so for part of a day production told real users their library was incomplete. Record this plainly as a lesson: every earlier fixture was generated by our own code and so agreed with our beliefs. This resolves a long-standing roadmap P0 item ("Test against a real export.pdb") — partially: it is one small demo export, not a large real library and not a real damaged one.
> 4. **New recovery routes** — document each: what it reads, what it brings back, what it cannot, where it is in the UI, and how far it was verified:
>    - Recover from individually picked database files (`src/lib/recovery/from-files.ts`, `RecoverFromFilesDialog`) — works on a phone.
>    - Page-scan salvage (`src/lib/recovery/pdb-salvage.ts`) incl. HISTORY set lists (table types 11 and 12, decimal); used only where it finds more; may resurrect deleted rows.
>    - Cue points, loops and beat grids in the recovery XML (`xml.ts`: `POSITION_MARK`, `TEMPO`; what is and is not confirmed about hot cues above C and colour attributes) and read from Engine DJ (`engine-blobs.ts`, `readEngineLibraryWithCues`).
>    - ANLZ reader (`src/lib/anlz/`), audio-tag reader (`src/lib/tags/` — reads only headers; the bytes-read idea), and Rebuild from the music files (`src/lib/recovery/rebuild.ts`, `RebuildFromDriveDialog`): a collection with cues and grids, no playlists.
>    - Recovery reading the app's own backups (`findLibrariesInVaults`; `kind: 'backup'` in `recovery/index.ts`).
>    - Backups now include OneLibrary + `-wal`/`-shm` as a set (check what `memorystate.md` §1r and the Backups section of CLAUDE.md already say — the engineer who built it updated some docs; make the rest consistent, do not duplicate).
> 5. **Process lessons**: an interrupted session killed three agents mid-task with unpushed work (saved afterwards from their worktrees); a commit with a type error in a TEST file broke the production build because `npm run build` type-checks tests — the live site stayed on the previous build; two agents sharing a port tested each other's build. Rules that follow: every agent on its own port, `npm run build` must print "built" before a push, verify the live asset hash after every push.
> 
> TASKS:
> A. `memorystate.md`: update the header date, §1 "where things stand" (test count: run `git -C . ls-files 'src/**/*.test.ts' 'src/**/*.test.tsx' | wc -l` for files and take the test COUNT only from an actual `npx vitest run` — run `npm install` first; if you cannot run it, write "see `npm test`" rather than a number), and add new numbered sections continuing the §1 series for items 1–5 (check the last existing section letter first). Update §8 "Open items" — what now needs a human: testing on a physical iPhone and a real stick; importing a recovered XML into rekordbox (nobody has verified the XML against rekordbox itself); the unverified hot-cue-number and colour attributes; Engine blob layouts unverified on a real Engine library.
> B. `roadmap.md`: tick or rewrite every item this work completed or changed (P0 real-file test; P3/P9 ANLZ reader exists, waveform/cue markers in the player still to do; P8 recovery; P10 phone playlists unchanged; P11 features), add what is newly known to be missing, and keep each item naming its branch. `for-later` has none of the 2026-12-04/05 code — say so in the port item and list what must be ported.
> C. `README.md`: the "When a drive dies" section should now describe, in user language, the routes a DJ actually has (search the drive for another copy; recover from the database files on a phone; rebuild from the music files with cue points; restore a backup; point an XML at a new drive), each one line, with honest limits (playlists cannot be rebuilt from music files alone; a recovered XML is imported on a computer; cue points come back only where the analysis files or an Engine library survive). Update the Quick start table for phones. Keep the thank-you section; do not invent usage numbers.
> D. `CLAUDE.md`: Key Files table (new modules), a "Recovery" section that lists the routes and the rule "measure a PDB against the last page a table uses, never next_unused_page", the real-fixture rule ("do not edit; copy and damage the copy"), and the build/port/hash rules from item 5. Keep it tight — it is instructions, not history.
> E. `trd.md` (module map, testing section, browser-support table), `prd.md` (scope: recovery routes), `database.md` (ANLZ, history tables, the next_unused_page finding, OneLibrary WAL as a set), `PRIVACY.md`/`SECURITY.md` only if a sentence there is now false or incomplete (new files are READ: analysis files, audio tags, backups — nothing new is written beyond what the Backups section states; verify).
> F. `docs/THIRD-PARTY.md`: add pyrekordbox's test data (MIT) with its licence location.
> G. Consistency pass: grep all docs for claims that are now false ("recovery needs the whole drive", "read-only" where backups write, old test counts, "no real export.pdb has ever been tested", "cue points are not recovered"). Fix each; list them in your report.
> 
> Every statement must be checkable against the repo. Where something is unverified (real iPhone, real stick, rekordbox import), say "not verified" — never smooth it over.
> 
> Commit in a few logical commits and `git push -u origin wip/docs-dec5` after each. Push to no other branch. Before finishing, `git fetch origin main && git merge --no-edit origin/main` and resolve any doc conflicts keeping both sides' facts. End every commit message with:
> 
> Final report (short): pushed commit hash, the list of files changed with one line each, every false statement you found and corrected, and anything you could not verify and therefore left out.

**Orchestrator:** Pushed and live — the site is serving build `index-CkW2jsr9.js`, which matches `main`.

## What's live now

- **Phone flow:** the opening screen no longer hands iOS the whole drive, and it says what it is waiting for.
- **Damaged libraries are called damaged**, with what to do next, instead of "Successfully loaded 0 tracks".
- **Recover playlists from the database files:** pick `m.db`, `export.pdb`, `exportLibrary.db`; works on a phone.
- **Search this drive for another copy** now also:
  - reads a damaged `export.pdb` by scanning its pages;
  - adds the players' history set lists;
  - reads Engine cue points;
  - looks inside the app's own backups on the stick.
- **Rebuild from files:** titles, artist, tempo and key from the audio tags, cue points and beat grids from `USBANLZ`, out as rekordbox XML. No playlists — those can't come from music files.
- **Backups include OneLibrary**, as you asked, with its journal files kept as a set. Old backups still restore as before.

## A bug I shipped and fixed

An agent's scratch folder contained a real rekordbox export, the first one this project has ever been tested on. It showed that a healthy library was being judged "truncated, only 85% written". That check fed yesterday's damage warning, so for a few hours real drives could have been told their library was incomplete. It's fixed, and the real export is now a permanent test.

One of today's pushes also failed to build because of a type error in a test; the site stayed on the previous build until I fixed it a few minutes later.

## Running now

| Agent | Doing |
|---|---|
| large-model | Main screen to your layout: Open USB, Open export.pdb, Play music, then Tools |
| mid-model | Attaching `USBANLZ` cue points to every recovery route, not just Rebuild |
| large-model | Researching further recovery methods (journal replay, Serato/Traktor cue data inside the audio files, disk images, cloud copies) |
| mid-model | Independent tester on the deployed build |
| mid-model | Updating all the docs |

The cue-point backup archive hasn't been restarted — it was the one part I told the backup builder to leave out. Say if you want it.

## For LOS02 today

On your phone, use **Recover playlists from the database files** and pick `Engine Library/Database2/m.db`. That gives you playlists and Engine's cue points as an XML. Rebuild from files needs the stick in a computer browser.

Not verified: none of this has run on a real iPhone or a real damaged stick, and nobody has imported a recovered XML into rekordbox.

> **Agent reported back — Agent "Attach cues to every recovery" finished**
>
> Recovery now reads cue points and beat grids from `PIONEER/USBANLZ` and puts them in the recovered XML. Pushed to `wip/cues-everywhere` as commit `bedeb85`.
> 
> **Checks:** 579 tests pass across 53 files, 10 of them new in `attach-analysis.test.ts`. `tsc -p tsconfig.app.json --noEmit` and `npm run lint` are clean, and `npm run build` prints "built".
> 
> **Shared with `rebuild.ts`:** The new `src/lib/recovery/anlz-files.ts` holds the code both features use:
> - `normalisePath`, the abort helpers, the directory helpers, `pool` and `CONCURRENCY`.
> - The USBANLZ finder and tree walker.
> - The size-capped DAT/EXT reader.
> - `gridToTempos` and `cuesToTrackCues`.
> 
> `rebuild.ts` now imports these and still re-exports `normalisePath`, `gridToTempos` and `cuesToTrackCues`, so its exports and all 13 of its tests are unchanged. I also moved the ANLZ test builder out of `rebuild.test.ts` into `src/test/fixtures/anlz-builder.ts` so both test files use it.
> 
> **Wiring:** `attemptRecovery(root, { onProgress?, signal? })` runs `attachAnalysis` on the best source only, and only when USBANLZ exists. Any error is swallowed with a note, so recovery never fails because of it. `RecoveryReport.analysis` is optional.
> 
> The summary sentence now says "Cue points for N of M tracks were read from the analysis files on the drive and are in the file." There are separate wordings for a mix with Engine's own cues, for beat grids only, and for nothing matching. The existing sentences are kept for drives with no USBANLZ.
> 
> **UI:** `RecoveryReportView` shows one plain analysis line, and the Scan button reads "Reading cue points 1,204 of 3,180" while analysis files are read. The change to `RecoveryDialog.tsx` is small, and `RecoverFromFilesDialog.tsx` is untouched.
> 
> **analyze_path:** The parser does not read `analyze_path` and `Track` has no field for it, so I left it out as instructed. Matching is by PPTH only.
> 
> **Browser check:** I ran `REALBAD` through the production server on port 4655, with `LANG=C.UTF-8`. Recovery reported 6 tracks and 2 playlists via page scan. The new line read "Analysis files on the drive: 6 files read, 6 tracks matched; 0 cue points and 2 beat grids added." The summary said no cue points were set and 2 of 6 grids were read. The XML had 6 tracks, 2 `TEMPO` elements and 0 `POSITION_MARK`, with no page errors. The real sample ANLZ files carry grids but no cue points.
> 
> **Unverified:** Cue attachment is proven only on synthetic files (the memory-drive end-to-end test with the real `export.pdb`). I did not run the OneLibrary or Engine paths against real drives. The Engine "keeps own cues" behaviour is covered only by a unit test with hand-built tracks. Abort returns the library unchanged rather than partly attached, and that is tested.

**Orchestrator:** Cue points from `USBANLZ` are now attached to every recovery route, and it's live (build `index-zhnJuN7U.js`, 579 tests passing).

- **What changed:** "Search this drive for another copy" now reads the analysis files on the stick and puts cue points, loops and beat grids into the recovered XML for whichever library it found — damaged `export.pdb`, OneLibrary, Engine or a backup. Tracks that already carry Engine cues keep those.
- **Checked in a browser** on the damaged copy of the real rekordbox export: 6 tracks and 2 playlists recovered, and beat grids for 2 of the 6 tracks landed in the XML.
- **Not proven on real data:** the real sample files contain beat grids but no cue points, so cue attachment is proven only on synthetic files. Your stick would be the first real test.
- **Phone route unchanged:** picking the database files on a phone still works as before, but it can't read `USBANLZ`, so cue points from the analysis files need the stick in a computer browser.

Still running: the new main screen (Open USB, Open export.pdb, Play music, then Tools), the independent tester, the docs update, and the research into further recovery methods. That research agent was briefly waiting on a permission prompt but is no longer showing as waiting.

## Owner — 2026-12-05 08:45 UTC

Continue and push and deploy when done

**Orchestrator:** All four remaining agents are still working — the main screen and docs have pushed progress but haven't finished, and the tester and researcher are mid-run. Nothing new is ready to merge yet, so there's nothing to push beyond what's already live (`index-zhnJuN7U.js`).

I'll merge, run the full browser regression, push and confirm the live build as each one completes.

> **Agent reported back — Agent "More recovery methods research" finished**
>
> I found 14 routes worth considering. The two most important findings are new to the repo: the tool still cannot replay a WAL, and rekordbox 7.3.0 (released 3 Dec 2026) makes a backup on the computer and also rewrites a stick as soon as it is plugged in.
> 
> **What the code does today (origin/main)**
> - **WAL:** OneLibrary is read from the main file only. `load.ts` looks at the `-wal` file just to get its size, and `reader.ts:18-23` says outright that it cannot replay it.
> - **Journals:** `assess.ts:346-360` judges a `-journal` by its size alone, so any non-empty one reads as "a change was in progress". SQLite's PERSIST mode keeps the journal file and only zeroes its header (https://www.sqlite.org/pragma.html#pragma_journal_mode). The Mixxx wiki says Engine leaves its `.db-journal` files behind, so this warning is probably false on many Engine sticks (inferred).
> - **Not read anywhere:** Serato, Traktor, M3U, MyTags (the parser never reads them from `exportExt.pdb`), `hm.db`, Engine v1, freelists. `tags/id3.ts:207` deliberately skips GEOB and PRIV frames.
> - **rekordbox 7.3:** the repo never mentions `exportSyncCore.db` or `DeviceLibBackupPreMerge`.
> 
> ## Ranked routes
> 
> | # | Route | What it brings back that the tool can't get today | Needs | Phone? | Effort | Confidence |
> |---|---|---|---|---|---|---|
> | 1 | **WAL replay** (OneLibrary, any SQLite) | Most of a fresh OneLibrary export (memorystate §1d: a 118 KB `.db` beside a 1.1 MB `-wal`) | a `-wal` file | yes | **S–M**: 32-byte header, 24-byte frame headers, salt match, cumulative checksum, keep frames up to the last commit (db-size ≠ 0), lay them over the image, then decrypt | Confirmed: sqlite.org/fileformat2.html#walformat. SQLCipher encrypts WAL pages "using the database key" (zetetic.net/sqlcipher/design) |
> | 2 | **rekordbox 7.3 `DeviceLibBackupPreMerge`** | The whole set (`export.pdb`, `exportExt.pdb`, `exportLibrary.db`) as it was before 7.3 first touched the stick | a computer that ran rekordbox 7.3+ with this stick: `~/Library/Application Support/Pioneer/rekordbox6/DeviceLibBackupPreMerge` or `%APPDATA%\Pioneer\rekordbox6\DeviceLibBackupPreMerge` | no | **S**: point the existing file picker / from-files at that folder | Confirmed: rekordbox.com/en/support/faq/onelibrary-7/#faq-q700071 |
> | 3 | **Serato data in the audio files**, plus `_Serato_/database V2` and `Subcrates/*.crate` | Hot cues, loops, colours and beatgrid for any track Serato ever analysed; crates as playlists | Serato used on these files | yes | **M**: GEOB `Serato Markers2`/`BeatGrid` (MP3, AIFF); base64 in Vorbis comments (FLAC); `----:com.serato.dj:markersv2` (MP4). Crates are tagged binary (`otrk`/`ptrk`/`pfil`) | Confirmed: github.com/Holzhaus/serato-tags docs/fileformats.md and docs/serato_markers2.md; mixxx `src/library/serato/seratofeature.cpp:33-88` |
> | 4 | **Apply a hot rollback journal** (Engine) | The consistent state from before the crash, where the tool now shows a half-written one | a `-journal` with a valid, non-zero header | yes | **S**: header plus (page number, page, checksum) records; also fixes the false alarm above | Spec confirmed (fileformat2 §3). That Engine uses PERSIST mode is inferred |
> | 5 | **Old Engine v1 files** `Engine Library/m.db` + `p.db` | An older library left behind by the 1.x→2.0 upgrade | an upgraded stick | yes | **M**: different schema | Confirmed: Mixxx wiki "Engine Library Format"; community.enginedj.com/t/35440 |
> | 6 | **SQLite freelist and freeblock carving** (Engine, decrypted OneLibrary) | Deleted playlists, older rows | — | yes | **M–L**: stale rows are ambiguous, so make it opt-in like pdb-salvage | Confirmed technique: github.com/pawlaszczyk/fqlite, sqlite fileformat2 §1.5 |
> | 7 | **Engine `hm.db`** | Set histories | the file | yes | S–M | Path is in `engine.ts:18`; schema **UNVERIFIED** |
> | 8 | **Traktor PRIV `TRAKTOR4`** in MP3s | Cues and loops | Traktor used on the files | yes | M | Reverse-engineered, one source: hellricer.github.io/2021/05/05/decoding-traktor4-field.html |
> | 9 | **M3U/M3U8 anywhere; VirtualDJ `VirtualDJ/database.xml`** | Playlists; VirtualDJ cues | those files exist | yes | S / M | M3U is trivial. VirtualDJ keeping a database per drive is forum-sourced only (virtualdj.com/forums/226867) |
> | 10 | **MyTags from `exportExt.pdb`** | MyTags (into Comments in the XML) | a readable `exportExt.pdb` | yes | S | Confirmed: crate-digger `rekordbox_pdb.ksy` `tag_row`/`tag_track_row` (l.910, 978) |
> | 11 | **Fuzzy re-linking** | Playlists whose files were renamed or moved | — | partly | S for duration + tags; M for fingerprints | WASM Chromaprint exists (chromaprint-web; rusty-chromaprint-wasm.janis.me) |
> | 12 | **Disk image (.img/.dmg) → exFAT/FAT32 undelete and carving** | A previous `export.pdb` | a raw image made by the user | no | **L** | exFAT marks a deleted entry by clearing its InUse bit (learn.microsoft.com exFAT spec §6.3.1.4; elm-chan.org/docs/exfat_e.html). Whether rekordbox rewrites in place or writes a new file is **UNVERIFIED**, and that decides whether this pays off |
> 
> ## (a) The five to build next
> 1. **WAL replay.** First step: a pure `applyWal(dbBytes, walBytes)` in `src/lib/onelibrary/`. It works on encrypted pages and checks checksums before anything is decrypted, then is wired in where `readOneLibraryFromDrive` currently reads only the size. For a test fixture, generate a WAL with the vendored writer, if it can produce one.
> 2. **rekordbox 7.3 awareness.** First step: add `DeviceLibBackupPreMerge` (both OS paths) to the recovery advice, and accept that folder in from-files. Also change the advice in `assess.ts` ("Ejecting the drive properly from rekordbox flushes it"): plugging a damaged stick into rekordbox 7.3+ now starts an automatic update. The same FAQ warns that "Convert from Device Library" overwrites OneLibrary.
> 3. **Serato.** First step: let `id3.ts` keep GEOB frames whose description starts with `Serato`, and decode `Markers2` into `TrackCue`s using the Holzhaus test MP3.
> 4. **Journal handling.** First step: read the 28-byte journal header in `describeSidecar` so a zeroed (persisted) journal is reported as nothing pending; then apply a hot one.
> 5. **Engine v1 + `hm.db`.** First step: add the paths to the recovery scan and log their table names on a real stick.
> 
> ## (b) Dead ends
> - **USBANLZ folder names.** They are a hash of the `/Contents` path ("mod 200003"), which a third party verified on 586 of 587 tracks (github.com/M-Igashi/baken/issues/115). They carry no playlist or order information, and PPTH already gives the path.
> - **KUVO.** Closed in September 2022 (rekordbox.com/en/2022/06/kuvo-function-terminated/).
> - **`MYSETTING*.DAT` / `DEVSETTING.DAT`.** Player settings only (baken #115).
> - **Cloud Library Sync.** It syncs the computer collection (rekordbox.com/en/feature/cloud/), and this user has none.
> - **Building SQLite carving into the tool.** PhotoRec already carves SQLite (cgsecurity.org/wiki/File_Formats_Recovered_By_PhotoRec), so recommend it for an old `m.db`. PhotoRec lists no PDB signature.
> - **Carving old OneLibrary pages.** The KDF salt lives in page 1 (zetetic design #5); without the matching page 1 those pages cannot be decrypted (inferred).
> - **1001tracklists / Mixcloud.** Manual work, and not something to build.
> - **Synthesising an `export.pdb`.** Already ruled out.
> 
> ## (c) Start saving now (cheap, automatic)
> - **An M3U8 per playlist plus an XML in each vault snapshot.** Any software can read them, so they survive the loss of every database.
> - **The Engine `Database2/*.db` files and their `-journal`s.** The vault currently holds only the rekordbox files.
> - **A cue-only JSON pulled from ANLZ.** A few KB per track, instead of the waveforms.
> - **A manifest of `/Contents`:** path, size, duration and title/artist for each file, to drive later re-linking.
> - **Whether `exportSyncCore.db` is present,** to show whether rekordbox 7.3 has touched the stick.
> 
> ## (d) For this user (corrupt `export.pdb`, intact Contents and USBANLZ, Engine on the stick, no computer collection)
> - **Plug it into nothing else first.** Not rekordbox 7.3+, which updates the stick on connect, and not Engine. An Engine log shows it "Found corrupted database: m.db that was removed" (community.enginedj.com/t/35440).
> - **Make a copy before anything else.** Ideally a raw image: Disk Utility → File &gt; New Image &gt; "Image from [device]" (support.apple.com/guide/disk-utility/dskutl11888), or Win32 Disk Imager's **Read** button. Warn them that **Write** erases the stick.
> - **Then run Attempt USB recovery.** It scores the salvaged `export.pdb`, OneLibrary and Engine `m.db` and takes the best. On the original incident, Engine gave back every playlist.
> - **If Engine wins,** its cues come from Engine, and the ANLZ cues fill in the rest once the work in progress lands.
> - **If the stick ever went through rekordbox 7.3 on any computer,** look for `DeviceLibBackupPreMerge` there first.
> - **Import the XML into rekordbox and re-export.** That rewrites both device libraries from a known-good source.
> - **What stays out of reach today:** playlists that existed only in a OneLibrary WAL (needs route 1) and Serato cues (needs route 3).

**Orchestrator:** All flows pass on the new main screen; the backup check just needs the renamed button. Updating that, taking a look at the screen, then pushing.

**Orchestrator:** The new main screen is live (build `index-DYGFoxr6.js`, matching `main`; 605 tests pass). I sent you two screenshots of it.

## What went out in this push

- **Main screen to your layout.** On a computer: Open USB, Open export.pdb, Play music, then Tools. On a phone the order changes so the safe choice is first: Open export.pdb, Play music, then Open USB marked "Slow on a phone — it copies every track first".
- **Tools move up when something is wrong.** If a library won't open, the recovery tools sit directly under the message: search this drive for another copy, rebuild from the music files, backups, recover a damaged library.
- **Theme is applied on the main screen too.** Before, a fresh visit always opened dark whatever you had chosen.
- **A warning about rekordbox 7.3.** rekordbox's own FAQ confirms that 7.3.0 and later starts updating a stick the moment it is connected. The recovery advice used to say "eject properly from rekordbox"; it now says to copy `PIONEER/rekordbox` somewhere safe first. For LOS02: don't plug it into rekordbox 7.3+ before copying that folder.
- **Docs are updated on both branches**, including the record of today's false "incomplete library" warning.

Every end-to-end check passed on this build under production headers: the real rekordbox export, the phone flow, the damaged-library journey, folder playback, all 14 audio formats on both profiles, and the 61 backup checks.

## More recovery methods — your pick

The research came back with these, in the order I'd build them. You asked me to check with you before building recovery routes, so none of these is started.

| Route | What it would bring back | Works on a phone? |
|---|---|---|
| Replay the OneLibrary journal (`exportLibrary.db-wal`) | Most of a freshly exported newer library — today the app reads only the main file and misses what is still in the journal | Yes |
| rekordbox 7.3's own pre-update backup | The whole library as it was before 7.3 touched the stick — only if the stick was ever connected to a computer running 7.3+ | Via "Recover a damaged library" |
| Serato data inside the audio files | Hot cues, loops and beat grids for any track Serato ever analysed, plus crates as playlists | Yes |
| Engine's rollback journal | The consistent state from before a crash, and it would stop a likely false "change in progress" warning on Engine sticks | Yes |
| Older Engine library files and Engine history | An older library left by an Engine upgrade; set histories | Yes |

The first is the one I'd do next: it needs nothing the stick doesn't already have. Dead ends the research ruled out: the analysis folder names carry no playlist information, KUVO was shut down in 2022, and cloud sync only helps if a computer collection exists.

## Still open

- The independent tester is still running; I'll fix what it finds.
- The cue-point backup archive is not built.
- Nothing has been checked on a real iPhone or a real damaged stick, and no recovered XML has been imported into rekordbox.

> **Agent reported back — Agent "Independent tester, current build" finished**
>
> I found 11 failures in the build deployed from origin/main (b091143), three of them serious. I reproduced each at least twice and left the repo untouched. My server is killed and my worktree is removed.
> 
> **Port note:** port 4555 was already held by the earlier tester's server (PID 14135, a stale build, `qa/src/dist`). I did not kill it, since it isn't mine. I ran my own server on port 4556 and discarded my first results, which were against the stale build.
> 
> ## Failures, most severe first
> 
> **1. "Back up now" on a damaged library silently replaces your good backups (blocks a DJ)**
> - **Steps:** On an OPFS drive, set keep-newest to 3 and make 3 good snapshots. Then truncate `export.pdb` to 0 bytes, reload so the error screen shows, open Backups and press "Back up now" three times.
> - **What happened:** Every press reports "Backup saved. Two copies were written…". Each one rotates out an older good backup. After three presses all three snapshots are 80 KB, which is `exportExt.pdb` only, and every good one is gone. Reproduced in 2 runs. The default keep-10 would need ten presses.
> - **Should:** Refuse or warn when the live library is empty or damaged, and never rotate on doubt. The docs promise this for automatic backups only.
> - **Cause:** `src/lib/usb/backup.ts:537` calls `pruneBackups` on the manual path with no health check.
> 
> **2. Restore replaces a good library with a 0-byte snapshot, with no warning (blocks a DJ)**
> - **Steps:**
>   1. Back up a good library.
>   2. Zero the live `export.pdb`, then restore the good snapshot from the error screen. This creates a "Saved before a restore" snapshot that holds the 0-byte file.
>   3. Open Backups on the now-good library and restore that newest "Saved before a restore" row.
> - **What happened:** The confirm text doesn't mention that the library inside is empty. Live `export.pdb` becomes 0 bytes (2 runs). A restore does snapshot the library it replaces, so the good library can be restored again. The newest row is the dangerous one to click in a panic.
> - **Should:** Check health, not just the checksum, before restoring. CLAUDE.md says "a damaged backup never overwrites a good library".
> - **Cause:** `src/lib/usb/backup.ts` around lines 296 and 755 checks SHA-256 only.
> 
> **3. A library overwritten with 0xFF in the middle third loads as healthy and loses its playlists (wrong or misleading)**
> - **Steps:** Overwrite the middle third of the real export's `export.pdb` with 0xFF, then open the drive (REALSTICK is 184,320 bytes).
> - **What happened:** The toast says "Library loaded 6 tracks." There is no warning and the banner says "This drive works in older players…". Both playlists are gone from the sidebar. Recovery reports "Complete · 100% present (45/45 pages)… Readable: 6 tracks, 0 playlists". Zeroing the same range is caught correctly ("some pages look damaged"). Reproduced twice. Erased flash reads as 0xFF, so this is plausible on a real stick.
> - **Cause:** `assessPdb` in `src/lib/recovery/assess.ts` only treats zero pages as unwritten.
> 
> **4. "Cannot preview MP3 … the track itself is fine and will play on a CDJ" shown for empty or non-audio files (wrong or misleading)**
> - **Steps:** Browse a folder with a 0-byte `zero.mp3` and a `text.mp3` that holds text, then play each. It reproduces on desktop and iPhone 13.
> - **What happened:** The bar shows "This browser cannot preview MP3 files. The track itself is fine and will play on a CDJ — only the in-browser preview is unavailable." The same browser had just played other MP3s. The file is broken and a CDJ would not play it. The console shows a `net::ERR_REQUEST_RANGE_NOT_SATISFIABLE` error.
> - **Cause:** The catch-all in `src/lib/audio/formats.ts:119-122`.
> 
> **5. The message tells you to press a button that doesn't exist (wrong or misleading)**
> - **Steps:** Open `t1k` (truncated to 1 KB) or REALBAD, on desktop or phone.
> - **What happened:** The error says "use 'Recover a damaged library' below". The real controls are "Recovery", "Rebuild from files" and "Library will not open? Recover playlists from the database files".
> - **Cause:** `src/lib/library-damage.ts:41`.
> 
> **6. Zero-byte and header-zeroed libraries show raw parser text with no reassurance (wrong or misleading)**
> - **Steps:** Open a zero-byte `export.pdb`, or one with the first 4 KB zeroed, on desktop. On a phone, pick the header-zeroed file alone.
> - **What happened:** Desktop shows "Parse Error / Failed to parse Rekordbox database: File too small…" or "Invalid page length: 0", and never says the music is safe. On a phone the header-zeroed file gives "That file is not a rekordbox database", which is false, since Recovery can read it. The 1 KB, 25%, 50% and 90% truncations get good messages.
> - **Cause:** `src/hooks/useRekordbox.ts:247` and `:564`, and `src/lib/file-sniff.ts:154`.
> 
> **7. Double-clicking a folder in the file browser enters it and then plays a song (wrong or misleading)**
> - **Steps:** Browse a folder `DBL` that contains `Album/first.mp3`, then double-click `Album`.
> - **What happened:** The first click enters the folder. The second click lands on the first row and plays `first.mp3`, which the player bar shows. With nested folders it goes two levels deep instead. Reproduced twice.
> - **Cause:** `FileBrowser.tsx:69`. The library table needs a double-click to play, so the two views behave differently.
> 
> **8. Rebuild writes file names in NFC while the real names on disk are NFD (wrong or misleading)**
> - **Steps:** Run Rebuild on a folder with a file named `cafe` plus U+0301 (decomposed form), opened through the directory-input path.
> - **What happened:** The browser supplies the NFD name. The XML `Location` ends `caf%C3%A9.mp3` (NFC), so it does not match the disk name. This matters on Windows, NTFS or exFAT. Reproduced twice.
> - **Cause:** `src/lib/virtual-fs.ts:18` and `:185` normalise entry names. The Chrome folder-picker path was not tested.
> 
> **9. Keyboard-only users can't play or sort anything (blocks a DJ who uses the keyboard)**
> - **Evidence:** Forty Tab presses in the library never reach a row or a column header. The rows have no `tabindex` or role, and Enter or Space on a row does nothing. The header sorts only on click. Playback is only possible by double-click or tap.
> - **Cause:** `src/components/TrackTable.tsx:315` and `:352` have no key handlers.
> 
> **10. The Recovery, Rebuild, Recover-from-files and Relocate dialogs aren't keyboard-friendly (wrong or misleading)**
> - **What happened:** Opening one by keyboard leaves focus on `BODY`, because the trigger button is replaced by the dialog. Tab runs out into the page behind it, and Escape doesn't close it. Only Backups handles Escape. `RecoveryDialog` has no `role="dialog"` at all.
> - **Where:** `RecoveryDialog.tsx:71`.
> 
> **11. Several icon-only buttons have no accessible name (cosmetic)**
> - The Settings gear (desktop and phone), the toast close buttons, the file-browser Up arrow (`FileBrowser.tsx:29`) and the phone compatibility chevron.
> - The player bar buttons and the "Seek" slider are named correctly.
> 
> **Minor, not ranked:**
> - **Duplicate Recovery entries:** Recovery lists `export.pdb` and `EXPORT.PDB` as two separate libraries (`src/lib/recovery/index.ts:63-64`).
> - **Silent truncated MP3:** A truncated MP3 (`trunc.mp3`) ends silently with no message.
> - **Sort order:** The first click on the Title header sorts descending.
> - **Empty folder browse:** A folder with no audio shows no "no music here" note.
> - **Last row under the player bar:** If you play the last row of a long list while scrolled to the bottom, that row stays under the player bar until you scroll again.
> 
> ## What worked
> 
> - **Healthy REALSTICK:** Loads with no warning, and its audio plays.
> - **Truncated at 1 KB, 25%, 50%, 90%:** Each gives an accurate message. A zeroed middle third is flagged "incomplete".
> - **REALBAD:** Gives a correct message, and Recovery returns 2 playlists and 6 tracks. "Recovery" and "Rebuild from files" both work from the error screens.
> - **Every downloaded XML parses:** Recover-from-files and Rebuild XML all pass `xmllint`. Special characters in the drive name (`&amp;&lt;"&gt;'` and an emoji) survive, as do `&amp;`, `#`, `%`, quotes and emoji in file names and tags.
> - **Recover-from-files input handling:**
>   - A jpg or an mp3 is ignored with an honest message.
>   - A duplicate file is dropped with a note.
>   - 30 files work.
>   - A 50 MB junk `m.db` and a junk `.pdb` are reported as unreadable, with no hang and no download.
> - **Rebuild with 2,000 files:** 2,009 files, no USBANLZ and no UI hang (max frame gap about 41 ms); the 1-second figure is the app's own timer. Stop, restart and close mid-scan all behave.
> - **Backups:**
>   - Backing up the first time, and rebuilding the first-run flow.
>   - Reopening five times with automatic backups on adds no extra snapshots.
>   - Cancelling the restore confirm changes nothing.
>   - Restoring and then restoring the pre-restore snapshot works.
>   - Deleting the newest snapshot works.
>   - Keep-N rotation is correct on a good library.
>   - A OneLibrary-only drive can be backed up.
> - **Player:** Five tracks clicked quickly, ten play/pause presses, seeking to the end and to 0 (repeated), pressing play after a track ends, next and previous at both ends, and changing search, sort or playlist mid-play. Closing mid-load leaves nothing audible. Names with `#`, `%`, `?`, `&amp;`, emoji, NFD accents and 200 characters play, as do two same-named files in different folders. Playing the last row of the 20,000-track library gives an accurate "could not find" error, because that fixture has no audio files.
> - **Library, folder and landing screens:**
>   - The 20,000-track library appears in about 0.2 s.
>   - Search with `( [ * \ +` and 500 characters causes no crash.
>   - Browsing 5 levels deep, 3,000 files and a no-audio folder all work.
>   - The phone opening screen works: every button, cancelling each picker, and the waiting panel with its exit.
> - **XML relocation:** The XML relocation tool handles a tiny valid file, an empty file, 5 MB of random bytes and 5 MB of text.
> - **Page health:** No horizontal scroll at 320 px.
> - **Errors:** No `pageerror`, unhandled rejection or CSP violation. The only console noise was `/_vercel/insights/script.js`, and "Parse error" appears when the library can't be read.
> 
> ## Not reached
> - A file vanishing mid-scan.
> - Resizing and drag-reordering columns; I only toggled sorting.
> - Hide/show columns.
> - Playlist switching with a real playlist playing.
> - Anything on the Chrome folder-picker path other than the OPFS backup tests.
> 
> ## What headless Chromium can't tell us
> - Real iPhone Safari behaviour: file-copy stalls, the picker's real cancel event, and touch scrolling.
> - Real USB speed, a mid-write unplug, FAT or exFAT name rules, and real rekordbox or CDJ acceptance of the XML.
> - Audible sound. "Playing" here means the app's own state and position advancing.
> 
> Test scripts and screenshots are in `<scratchpad>/qa2/`. Look at `s-desk-realbad.png`, `s2-desk-zero-Recovery.png`, `s24.png` and the `t*.cjs` drivers.

**Orchestrator:** The independent tester found 11 real problems, three of them serious (two in backups, one in damage detection). Fixing them now: two builders on backups and keyboard access, while I take the damage-detection and message fixes.

> **Brief to an agent — Fix backup safety holes**
>
> You are a senior engineer in a git worktree of `rekordbox-explorer` (React 18 + Vite + TypeScript + Vitest; a browser-only tool for a DJ's rekordbox USB). Read CLAUDE.md first — the "Backups" section is binding. Start with: `git fetch origin && git checkout -B wip/backup-safety origin/main && npm install`.
> 
> An independent tester reproduced two ways the backup feature can destroy the thing it exists to protect. Fix both, with tests that fail before your fix. YOU OWN ONLY `src/lib/usb/*` (and tests) and `src/components/backup/BackupsDialog.tsx` (and its tests), plus the Backups section of `CLAUDE.md` and the matching sentences in `src/lib/usb/recovery-note.ts` if a rule changes. Do NOT touch anything else — others are editing `src/lib/recovery/*`, `TrackTable.tsx`, `FileBrowser.tsx`, the other dialogs, `useRekordbox.ts`, `formats.ts`.
> 
> BUG 1 — "Back up now" on a damaged library rotates out the good backups. Repro: keep-newest = 3; make 3 good snapshots; truncate the live `PIONEER/rekordbox/export.pdb` to 0 bytes; press "Back up now" three times. Each press says "Backup saved. Two copies were written…" and prunes an older GOOD snapshot; afterwards every snapshot holds only the empty/damaged library. Cause: the manual path in `createBackup` (around `backup.ts` `pruneBackups` call) rotates with no health check — the "on any doubt, keep everything" rule exists only for automatic backups (`auto-backup.ts`).
> Required behaviour: the doubt rule applies to EVERY snapshot, whoever asked for it. Move the health judgement (what `auto-backup.ts` does: file missing/empty, `assessPdb` not `ok`, no tracks, far fewer tracks than the last backup — read it) into one shared function used by manual, automatic and pre-restore snapshots. When the live library is doubtful: the snapshot is still taken (a copy of a damaged file can still be evidence, and the user asked), NOTHING is rotated out, and the UI says so plainly: what looks wrong with the library on the drive, that this backup may not be usable, and that all older backups were kept. At the hard ceiling (MAX_BACKUP_LIMIT) with a doubtful library, refuse with a clear message rather than delete anything. A zero-byte or missing `export.pdb` on a drive that HAS OneLibrary must be judged on what is there (OneLibrary cannot be inspected — it is encrypted — so "not empty" is all you can say; do not call the snapshot healthy on that alone when the legacy file is present but empty).
> Note: `assessPdb` in `src/lib/recovery/assess.ts` was corrected today — it measures a file against the last page any table uses, not `next_unused_page`; a healthy real export is in `src/test/fixtures/real/export.pdb` (use it in tests: copy the bytes, never edit the file). Another engineer is at this moment teaching `assessPdb` to also flag pages overwritten with 0xFF; do not edit `assess.ts` yourself, just call it.
> 
> BUG 2 — restore can replace a good library with an empty one, with no warning. Repro: back up a good library; zero the live `export.pdb`; restore the good snapshot (this correctly creates a "Saved before a restore" snapshot holding the 0-byte file); later, on the now-good library, restore that newest "Saved before a restore" row. The confirm text says nothing about the library inside being empty, and the live `export.pdb` becomes 0 bytes. The checksum matches, so "verified" is true and useless: CLAUDE.md promises "a damaged backup never overwrites a good library", and today only checksum-damage is checked.
> Required behaviour: every snapshot records a health verdict in its manifest at creation (per library file: bytes, `assessPdb` health for .pdb files, track/playlist counts when known) — bump/extend the manifest compatibly; for OLD snapshots without it, compute the verdict on demand by reading the snapshot's copy. The Backups list shows it in words on each row ("Library looks complete · 3,180 tracks" / "The library in this backup is empty" / "…is cut short: 8 of 184 pages"), and a doubtful one is visually marked and never the default-looking choice. Restoring a snapshot whose library is empty or damaged: by default REFUSE when the live library is healthier (compare verdicts), with a message that says what is in the backup, what is on the drive now, and that restoring would make things worse; allow it only through a separate, explicit "Restore it anyway" step that restates the consequence (there are legitimate reasons — it is their drive). Restoring a healthy snapshot over a damaged live library stays one confirm, as now. The pre-restore snapshot is still always taken first. Think about and test the OneLibrary-only and mixed cases.
> 
> ALSO, small: `src/lib/recovery/index.ts` is not yours, but `findLibrariesInVaults` is — make each `VaultLibrary` expose the recorded/computed health verdict so recovery can skip empty ones without parsing (additive field).
> 
> TESTS (in-memory drive `src/test/fixtures/memory-fs.ts`; real export at `src/test/fixtures/real/export.pdb`): both repros as failing-then-passing tests, end to end through the same functions the UI calls; manual backup of a healthy library still rotates normally; doubtful + at ceiling refuses and deletes nothing; old-manifest snapshot gets a computed verdict; refuse-then-"anyway" path; healthy-over-damaged restore unchanged; dialog tests for the row wording and the refusal. All existing backup tests must still pass — if you must change one, say which and why. Run `npx vitest run`, `npx tsc -p tsconfig.app.json --noEmit`, `npm run lint`, and `npm run build` (it MUST print "built").
> 
> REAL-BROWSER CHECK (mandatory): copy <scratchpad>/bk2/check-4391.cjs to your own scratch dir (do not modify the original), point it at port 4677, serve your build with `node scripts/serve-production.cjs "$PWD/dist" "$PWD/vercel.json" 4677` (kill only the PID you start), `LANG=C.UTF-8 LC_ALL=C.UTF-8`. All 61 existing checks must still pass (the opening screen's button is now named "Open USB"), and add checks reproducing both bugs in the browser and showing them fixed. Look at a phone-width screenshot of the list with a healthy and an empty snapshot in it.
> 
> Commit EARLY and OFTEN and `git push -u origin wip/backup-safety` after each meaningful step — sessions get cut off without warning and unpushed work is lost. Push to no other branch. End every commit message with:
> 
> Final report (short, factual): pushed commit hash, test count, browser-check tally, the exact rule now used to call a library doubtful, every user-facing sentence added or changed, any existing test you altered, and anything unverified.

> **Brief to an agent — Keyboard access and dialogs**
>
> You are a senior front-end engineer in a git worktree of `rekordbox-explorer` (React 18 + Vite + TypeScript + Tailwind + Vitest; a browser-only tool for a DJ's rekordbox USB). Read CLAUDE.md first ("Large libraries" and "Audition player" are binding). Start with: `git fetch origin && git checkout -B wip/keyboard-access origin/main && npm install`.
> 
> An independent tester found that a DJ who uses the keyboard cannot play or sort anything, that the tool dialogs trap nobody and lose focus, and one mouse bug. Fix them. YOU OWN: `src/components/TrackTable.tsx`, `src/components/FileBrowser.tsx`, `src/components/RecoveryDialog.tsx`, `RebuildFromDriveDialog.tsx`, `RecoverFromFilesDialog.tsx`, `RelocateXmlDialog.tsx`, `src/components/SettingsPanel.tsx`/`PlaylistSidebar.tsx` ONLY for adding accessible names, `src/components/ui/toast.tsx` only for the close button's name, `DriveCompatibilityBanner.tsx` only for an accessible name, and a new shared hook/component you create (e.g. `src/components/ui/modal.tsx` or `src/hooks/useModal.ts`). Do NOT touch `src/lib/*`, `useRekordbox.ts`, `useAudition.ts`, `LandingScreen.tsx`, `src/components/landing/*`, `BackupsDialog.tsx`, `PlayerBar.tsx`, docs — others are editing those.
> 
> 1. TRACK TABLE (`TrackTable.tsx`) — rows cannot be reached or played by keyboard; headers sort only on click.
>    - Column headers: each sortable header becomes operable by keyboard (a real `<button>` inside the `<th>`, or `tabIndex=0` + Enter/Space) with `aria-sort` on the `<th>` (`ascending`/`descending`/`none`). Do not break drag-to-reorder or the resize handles; the resize handle must not swallow the header's focus.
>    - Rows: use a ROVING tabindex — exactly one row is in the tab order (the last focused, else the playing one, else the first), so Tab enters the table once and leaves it once; never 20,000 tab stops. Arrow Up/Down move focus by one row, PageUp/PageDown by a screenful, Home/End to first/last; Enter or Space plays the focused row (`onPlay`). The table is WINDOWED (only rows near the screen are rendered — read how `first`/`last`/`rowHeight`/`scrollRef` work): moving focus past the rendered window must scroll the row into view and then focus it (set the scroll position, then focus after render — e.g. an effect keyed on the focused index), and Home/End must work on a 20,000-row list. Keep `memo`, keep the props stable, do not add per-row closures that defeat memoisation more than today, and do not regress the measured performance (opening 20k rows in ~0.2 s, 60 fps while playing). A visible focus ring on the focused row. `aria-rowindex`/`aria-rowcount` stay correct; add `aria-selected` or `aria-current` consistently with what is there for the playing row.
>    - Mouse behaviour stays exactly as it is: double-click plays on desktop, single tap on touch.
>    - The tester also noted: the first click on the Title header sorts DESCENDING. Find out why (the list starts sorted by title ascending, so the first click toggles — is the arrow shown before the click? If the initial state already shows the ascending arrow, this is correct and you should leave it; say what you found).
>    - And: playing the last row of a long list while scrolled to the bottom leaves that row under the player bar until the next scroll. The table reserves `padding-bottom: var(--player-h)` in its parent (`LibraryView.tsx`, not yours) — check whether the scroll container inside TrackTable needs `scroll-padding-bottom` or a scroll-into-view when the bar appears; fix inside TrackTable if you can.
> 2. FILE BROWSER (`FileBrowser.tsx`):
>    - BUG: double-clicking a folder enters it on the first click and then the second click lands on whatever row is now under the pointer — playing a song, or going two levels deep. Fix: ignore a click on a row for a short moment after a navigation (e.g. compare `event.detail` — the second click of a double-click has `detail === 2` — and/or a timestamp guard), without making single-click navigation feel slow. Test it.
>    - Rows operable by keyboard the same way as the table (it is not windowed and is small: `tabIndex`/Enter/Space per row with roving tabindex or plain buttons — choose the simpler correct option), and the Up button gets an accessible name ("Go up one folder").
>    - A folder with no audio and no subfolders already says it is empty; a folder that has files but none playable should say so in one line ("No music files here that this browser can play.") — only if that is cheap with what the component already receives.
> 3. DIALOGS — `RecoveryDialog`, `RebuildFromDriveDialog`, `RecoverFromFilesDialog`, `RelocateXmlDialog` are hand-rolled modals (fixed overlay). Today: opening one by keyboard leaves focus on `<body>` (the trigger is unmounted and replaced by the dialog), Tab walks out into the page behind, Escape does nothing (only BackupsDialog handles it — read how it does, but do not edit it), and `RecoveryDialog` has no `role="dialog"`. Build ONE small shared piece and use it in all four: `role="dialog"`, `aria-modal="true"`, `aria-labelledby` pointing at the dialog's heading; on open, focus moves to the heading or the first sensible control; Tab and Shift+Tab cycle within the dialog; Escape closes it (but must not abort silently in the middle of something destructive — none of these four write anything, so Escape may close; if a scan is running, closing must abort it as the Close button does today); on close, focus returns to the element that opened it — note that each of these dialogs accepts an optional `trigger` render prop (added yesterday: `trigger?: (open: () => void) => ReactNode`) and otherwise renders its own button; make focus-return work in both cases (the main screen's rows already restore focus themselves when a dialog closes — do not fight that: check `src/components/landing/DialogRow.tsx` to see what it does and make the two cooperate). Clicking the dark overlay outside the panel: leave the current behaviour. Background content should be inert while open (`inert` attribute on the app root sibling, or `aria-hidden`), if that can be done without touching files you do not own; otherwise the focus trap is enough — say which you did.
> 4. ACCESSIBLE NAMES: the Settings gear button (desktop and phone), toast close buttons, the phone compatibility chevron in `DriveCompatibilityBanner`. Use `aria-label`; do not change visuals.
> 
> TESTS (`src/test/render.tsx`; no @testing-library on this branch — dispatch real `KeyboardEvent`s): table — Tab stops: exactly one row is tabbable among 5,000; ArrowDown ×3 then Enter plays the 4th track; End focuses the last track on a 5,000-row list (it must be rendered and focused); header Enter calls `onSort` and `aria-sort` reflects props; existing TrackTable tests still pass. File browser — the double-click guard (first click navigates, a `detail: 2` click immediately after does nothing; a later single click works); Enter on a folder navigates, Enter on an audio file plays. Dialogs — for each of the four: opens with focus inside, Escape closes, focus returns to the trigger, Tab from the last control wraps to the first, `role="dialog"` with a name. Run `npx vitest run`, `npx tsc -p tsconfig.app.json --noEmit`, `npm run lint`, and `npm run build` (it MUST print "built" — a type error in a test file breaks the production build).
> 
> REAL-BROWSER CHECK (mandatory): serve with `node scripts/serve-production.cjs "$PWD/dist" "$PWD/vercel.json" 4699` (kill only your PID); Playwright at /opt/node-tools/node_modules/playwright; `LANG=C.UTF-8 LC_ALL=C.UTF-8`. Test sticks and example drivers are in <scratchpad>/ (FMT, PLAIN, BIG = 20,000 tracks, REALSTICK, REALBAD; `ms4391/*.cjs`, `perf.cjs`, `transport.cjs` show how inputs are driven — copy, do not modify). Prove with the KEYBOARD ONLY (`page.keyboard`): open FMT via the directory input, Tab into the table, ArrowDown, Enter → the player bar shows that track playing; on BIG press End → the last row is focused and visible, Enter plays (it will report the file missing — that fixture has no audio; the point is the right track is selected); sort by keyboard; open each dialog from the opening screen and from the sidebar, Escape closes and focus is back on the trigger. Re-run `perf.cjs` (point it at your port) and report the three numbers (load ms, frames in 3 s of playback, typing ms) next to the previous ones (≈180 ms, ≈181 frames, ≈115 ms) — a regression here is a failure. Re-run the copied `ms4391` scripts on your port; all must still pass.
> 
> Commit EARLY and OFTEN and `git push -u origin wip/keyboard-access` after each meaningful step — sessions get cut off without warning and unpushed work is lost. Push to no other branch. End every commit message with:
> 
> Final report (short, factual): pushed commit hash, test count, the keyboard model you implemented (which keys do what), the perf numbers before/after, which end-to-end scripts pass, what you found about the Title sort and the last-row-under-the-bar notes, and anything unverified (no screen reader was available — say so).

**Orchestrator:** Most of the tester's fixes are in; one edit to the damage check didn't apply, so I'm redoing that one and then adding tests.

**Orchestrator:** Tightening the new overwritten-page check: two older synthetic test files don't have real page headers, and a cut-short file must still be reported as cut short first. Fixing both.

**Orchestrator:** All 611 tests pass with the tester's fixes in. Running the browser regression, then pushing.

**Orchestrator:** Five of the tester's eleven findings are fixed and live (build `index-C29lAM8Q.js`, 611 tests passing); the two backup holes and the keyboard problems are with two builders now.

## Fixed and deployed

- **Overwritten pages were called healthy.** A library with its middle third overwritten by `0xFF` loaded as "Complete, 100% present" with its playlists gone. It is now reported as damaged and loads with a warning.
- **Broken audio files were called fine.** An empty or corrupt `.mp3` was told "the track itself is fine and will play on a CDJ". An empty file now says it is empty; a file that fails in a format the browser does play says it is probably damaged.
- **Raw parser text.** "Invalid page length: 0" is replaced by what is wrong, that the music is untouched, and where to go next.
- **Wrong file names in a rebuilt XML.** Folders opened in Firefox or Safari listed accented names in a different form from the one on disk, so the XML pointed at paths that didn't exist.
- **The same library listed twice** (`export.pdb` and `EXPORT.PDB` on a FAT drive).

The message that told people to press "Recover a damaged library" when no such button existed is also resolved, because the new main screen has a button with that name.

## Still being fixed — the two serious ones are in backups

- **"Back up now" on a damaged library rotates out your good backups.** With keep-newest at 3, three presses on a broken library replaced every good backup. At the default of 10 it would take ten presses.
- **Restore can put an empty library over a good one with no warning.** The backup's checksum matches, so it counts as "verified" even though the library inside is empty.

Until that fix lands, don't press "Back up now" on a drive whose library won't open. Automatic backups are not affected — they already refuse to rotate when the library looks doubtful.

- **Keyboard access:** nothing in the track table can be reached, played or sorted by keyboard, and four dialogs lose focus and ignore Escape. Also a mouse bug: double-clicking a folder in the file browser enters it and then plays the first song.

I'll merge both, rerun the regression and deploy when they finish.

The tester's run could not cover a real iPhone, a real USB stick or audible sound. "Playing" in every check means the app's own state and position advancing.

## Owner — 2026-12-05 09:25 UTC

I want shortcut keys for the player and for the playlist. Use the most common shortcut keys from various existing media players and library managers...

Apple Music, iTunes, Winamp, plex, QuickTime. Use the keys most used amongst all well known players. Then I want you to pause the agents when most important work is done. When that's done I want updated .md files readme and roadmap and make a .prd and whatever other files you deem necessary i want things well documented and use various agents to get this done Wii let ru. Them in parallel then merge and push changes as you see fit you are the orchestrator. And delete any star brabches we don't need publish my transcripts un docs and wrap thugs up for now but let me know what remains

> **Brief to an agent — Survey media player shortcuts**
>
> Web research only; no code, no file edits. Do not put personal names or emails in queries.
> 
> Find the DEFAULT keyboard shortcuts of these applications from their own official help pages wherever possible: Apple Music (macOS and Windows), iTunes (Windows/macOS), Winamp (classic 5.x), Plex (web app / Plexamp), QuickTime Player — and, as tie-breakers only, VLC, Spotify (desktop), YouTube (web), foobar2000, MusicBee, rekordbox (export mode browsing/preview).
> 
> For each of these ACTIONS record the key in every application that has one, with the source URL:
> play/pause · stop · next track · previous track · seek forward · seek backward (and the step size) · jump to start · volume up · volume down · mute · go to / reveal the currently playing track · search / find in library · move selection up/down in a list · play the selected item · select all · shuffle · repeat · show keyboard shortcuts help · close/dismiss · add to playlist / queue (if any).
> 
> Deliver, under 600 words:
> 1. ONE table: rows = actions, columns = Apple Music, iTunes, Winamp, Plex, QuickTime (+ a "others" column for the tie-breakers), cells = the key (write macOS ⌘ and Windows Ctrl variants as "⌘/Ctrl+…").
> 2. For each action, the CONSENSUS key — the one used by the most of the five named apps — and how many of the five use it. Where there is no majority, say so and name the runner-up.
> 3. Keys that CONFLICT inside a web page (browser-reserved or OS-reserved: e.g. Ctrl+W, Ctrl+T, Ctrl+N, Ctrl+L focuses the address bar, ⌘+Left/Right is Back/Forward in some browsers, F-keys, media keys) and therefore must not be used by a web app even if they are the consensus, with a safe alternative for each.
> 4. Source URLs for every application.
> Mark anything you could not confirm from a source as UNVERIFIED rather than guessing. If search stops working, say so and report what you have.

**Orchestrator:** Keyboard access is done (being adjusted so Space is free for play/pause). While that finishes I'm building the shortcut keys and a volume control, which the app has never had.

**Orchestrator:** Now wiring the keys into the library view, the search box and the table.

**Orchestrator:** Backup safety is fixed and ready to merge, and the shortcut keys pass 657 tests. Merging both, then checking the keys in a real browser.

**Orchestrator:** Shortcuts are committed and backup safety is merged (695 tests pass, build is clean). Next I'm checking the keys in a real browser before pushing.

**Orchestrator:** The one remaining "failure" is the test's own: Sine Wave is the last row, so there is no next track. Shortcuts work; running the full regression and pushing.

## Owner — 2026-12-05 09:35 UTC

Merge all completed agent branches and delete hem then update final Md files and commit push and deploy  run all the extra agents to get this wrapped up and update readme as version b0.9 nearing version 1

> **Brief to an agent — README and shortcuts docs**
>
> Documentation task in /home/user/rekordbox-explorer (branch main). First read <scratchpad>/DOCS-BRIEF.md in full and obey its rules (no git-changing commands, no src edits, no build/tests, only your assigned files).
> 
> Your files: `README.md`, a NEW `docs/SHORTCUTS.md`, a NEW `CHANGELOG.md`, and `CONTRIBUTING.md` (only if it has stale facts).
> 
> 1. README.md: update for release **b0.9 (beta), nearing version 1**. Put the version near the top with one honest line on what stands between b0.9 and 1.0 (the "not verified" list). Add a short "Keyboard shortcuts" section with a compact table and a link to docs/SHORTCUTS.md. Mention the volume control, the backup safety rules (doubtful library never rotates older backups out; a worse backup is refused unless "Restore it anyway"), and check every existing claim against the code in `src/` (read the code — e.g. `src/lib/shortcuts.ts`, `src/components/LandingScreen.tsx`, `src/lib/usb/`) and fix anything stale (test counts: 695 tests in 60 files). Keep the README's voice and length discipline; do not bloat it.
> 2. docs/SHORTCUTS.md: the full key list (verify each against `src/lib/shortcuts.ts` — the code wins over the brief if they differ, and tell me about any difference), why each key was chosen with the per-player comparison table and source URLs from the brief, what was deliberately not adopted, the caveats, and what was and was not checked.
> 3. CHANGELOG.md: a concise, dated, human-readable changelog. Use `git log --date=short --pretty='%ad %s' main` (read-only) to build it; group by date; top entry "b0.9 — 2026-12-05". Do not list every commit; summarise by feature. Mention the editor rollback honestly.
> 
> Report back in under 200 words: what you changed, and any claim you found in the README that you could not verify against the code.

> **Brief to an agent — Roadmap and PRD**
>
> Documentation task in /home/user/rekordbox-explorer (branch main). First read <scratchpad>/DOCS-BRIEF.md in full and obey its rules (no git-changing commands, no src edits, no build/tests, only your assigned files). Then read CLAUDE.md, roadmap.md, prd.md and the first 150 lines of memorystate.md.
> 
> Your files: `roadmap.md`, `prd.md`, and a NEW `docs/RELEASE-1.0.md`.
> 
> 1. roadmap.md: bring it up to date for b0.9. Move what shipped to a short "done" record (shortcuts, volume, keyboard access, backup safety, and anything already shipped that the roadmap still lists as open — verify against `src/` before moving anything). Keep P0 (diagnose the editor rollback) intact. Add the "what remains" items from the brief in the right priority tier, including the recovery routes awaiting the owner's choice (mark them as needing a decision, not as planned work), the for-later port list (extend P2 with shortcuts, volume, keyboard access, backup safety), media keys, shuffle/repeat. Keep section numbering stable where other docs reference it (grep the other .md files for "roadmap.md" references first).
> 2. prd.md: update the product requirements document so it describes the product as it is at b0.9 — who it is for, the jobs (open a USB, open export.pdb alone, play music without rekordbox, recover a damaged library, back up and restore), requirements per job with their current status (shipped on main / on for-later / not built), non-goals (no server, no uploads, never synthesise export.pdb, no repair-in-place), and acceptance criteria for 1.0. Every "shipped" must be something you confirmed exists in `src/`.
> 3. docs/RELEASE-1.0.md: a one-page checklist of exactly what must be verified by a person with hardware before calling it 1.0 (the not-verified list), each with a concrete procedure a DJ could follow in ten minutes and what result counts as a pass.
> 
> Report back in under 200 words: what changed, and anything in the old roadmap/PRD that contradicted the code.

> **Brief to an agent — Decision record and TRD**
>
> Documentation task in /home/user/rekordbox-explorer (branch main). First read <scratchpad>/DOCS-BRIEF.md in full and obey its rules (no git-changing commands, no src edits, no build/tests, only your assigned files). Then read CLAUDE.md fully and skim memorystate.md's table of contents and its last three numbered sections (§1u–§1w) to match their style.
> 
> Your files: `memorystate.md`, `memory.md`, `trd.md`, `CLAUDE.md`, `PRIVACY.md`, `SECURITY.md`.
> 
> 1. memorystate.md: add new sections after the last §1-letter section, in the existing style, for (a) shortcut keys — the decision, the tie-break rule, why Up/Down stay with the list, why Ctrl/Cmd+F is taken, why one table drives both handler and sheet, the ordering bug that nearly shipped (a `useCallback` dependency referencing a `const` declared later in the hook throws at render; lint's missing-dependency warning invited it — declare before use); (b) volume control (gain node for decoded audio, element volume for native, fallback when `createGain` is missing, hidden on phones); (c) backup safety (summarise; CLAUDE.md §Backups is the rule text); (d) keyboard access and the local modal. Update the status header/top summary (695 tests in 60 files, version b0.9) and any "what is live" line. Read the relevant `src/` files to get details right.
> 2. memory.md: append the fuller dump for the same items, including the browser check (17 keyboard checks in headless Chromium under production headers; one test-side false failure because the track under test was the last row).
> 3. trd.md: add the shortcut module, the volume path, `library-health.ts`, `ui/modal.tsx` to the architecture description; fix stale counts.
> 4. CLAUDE.md: add rows to the Key Files table for `src/lib/shortcuts.ts` · `src/hooks/usePlayerShortcuts.ts` · `src/components/ShortcutsHelp.tsx`, `src/lib/usb/library-health.ts`, `src/components/ui/modal.tsx`; add a short "Shortcut keys" section with the rules a future editor must not break (one table; never bind bare Up/Down or Space on rows; ignore while typing/composing/modal; do not take browser-owned keys except Ctrl/Cmd+F and say why; keep `docs/SHORTCUTS.md` in step). Do not change other sections except to correct facts.
> 5. PRIVACY.md / SECURITY.md: only if a statement is now false (e.g. localStorage now also stores volume under `rekordbox-volume`). Minimal edits.
> 
> Report back in under 200 words: what changed, and any contradiction you found between docs and code.

**Orchestrator:** Three documentation agents are running; I'm checking the regression results and pushing the code.

**Orchestrator:** Two of three docs agents are done. I'm fixing two stale code comments they found and re-running the backup dialog check, which tripped on a duplicated Close button.

**Orchestrator:** Code is pushed. All three docs agents are finished; now building the redacted transcript for `docs/`.
