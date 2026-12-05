# Working session transcript — part 3 of 4

See [README](README.md) for what this is and what was removed.

## Owner — 2026-12-05 07:58 UTC

Run everything in parallel and continue I want more agents running

> **Brief to an agent — ANLZ cue and grid reader**
>
> You are a senior engineer in a git worktree of `rekordbox-explorer` (React 18 + Vite + TypeScript + Vitest; a browser-only tool for a DJ's rekordbox USB). Read CLAUDE.md first. Start with: `git fetch origin main && git checkout -B wip/anlz-reader origin/main && npm install`.
> 
> BUILD A PURE LIBRARY ONLY — no UI, no changes to any existing file except adding new ones (other engineers are editing the components and hooks right now). Location: `src/lib/anlz/`.
> 
> WHAT: a reader for rekordbox analysis files — `PIONEER/USBANLZ/Pxxx/xxxxxxxx/ANLZ0000.DAT`, `.EXT` and `.2EX` on an export USB stick. These survive when `export.pdb` is corrupt and hold what DJs most fear losing: cue points, hot cues, loops and beat grids, plus the audio file's path. The format is documented by Deep Symmetry: https://djl-analysis.deepsymmetry.org/rekordbox-export-analysis/anlz.html and as a Kaitai spec in https://github.com/Deep-Symmetry/crate-digger at `src/main/kaitai/rekordbox_anlz.ksy` (clone it with `GIT_LFS_SKIP_SMUDGE=1 git clone --depth 1` into a scratch directory OUTSIDE the repo and read the .ksy — it is the authority; pyrekordbox's docs https://pyrekordbox.readthedocs.io/en/latest/formats/anlz.html are a useful cross-check). READ THE SPEC before writing code; do not work from memory, and cite the spec section in a comment beside every non-obvious offset.
> 
> API (adjust names sensibly):
> - `parseAnlz(bytes: Uint8Array): AnlzFile` where AnlzFile = { path: string | null  /* PPTH, UTF-16BE */, beatGrid: { beatNumber: 1|2|3|4; tempo: number /* BPM */; timeMs: number }[]  /* PQTZ */, cues: Cue[]  /* PCOB memory + hot cue lists, and PCO2 extended entries from .EXT with colour, comment, loop info */, waveformPreview?: Uint8Array /* PWAV, optional, raw column bytes */, phrases?: ...  /* PSSI only if straightforward; otherwise leave out and say so */, sections: string[] /* fourcc tags seen, in order */, warnings: string[] }.
> - Cue = { kind: 'memory' | 'hot'; hotCueNumber?: number /* 1 = A */; timeMs: number; loopEndMs?: number; colorId?: number; rgb?: [number, number, number]; comment?: string }.
> - `mergeAnlz(dat?: AnlzFile, ext?: AnlzFile, twoEx?: AnlzFile): AnlzFile` — .EXT's PCO2 entries supersede .DAT's PCOB for the same cue; never produce duplicates.
> - `anlzPathsFor(...)`/helpers are NOT needed. Do not walk directories; callers will hand you bytes.
> 
> RULES (this project's parsers are fed damaged drives):
> - Never throw out of `parseAnlz`, never loop forever, never allocate from a length field without bounding it by the bytes present. A section whose declared length runs past the file, or is smaller than its header, ends parsing with a warning; everything read before it is returned. A file that is not ANLZ (no `PMAI` magic) returns an empty result with a warning.
> - All multi-byte integers in ANLZ are BIG-endian. PPTH length includes a trailing NUL. Times are milliseconds. PQTZ tempo is BPM×100.
> - No dependencies. No console.log. Comments explain why.
> 
> TESTS (`src/lib/anlz/anlz.test.ts`): build synthetic files with a small fixture builder written INDEPENDENTLY of the parser (so the tests check two implementations against each other): PPTH with non-ASCII characters; PQTZ with several beats; PCOB with memory cues, hot cues and a loop; PCO2 with colour and a comment; DAT+EXT merge without duplicates; unknown section skipped by its length; truncated file mid-section; length field of 0, of 0xFFFFFFFF, and smaller than the header; not-ANLZ input; a 1 MB buffer of noise finishes in under a second. If crate-digger's repository (or pyrekordbox's test data) contains real sample ANLZ files under a permissive licence, parse one in a test ONLY by reading it from your scratch clone at test-authoring time to confirm your understanding — do NOT copy third-party binary files into this repo; instead report what the real file produced in your final message.
> 
> Also write `src/lib/anlz/README.md`: 25 lines max — what each section holds, what this reader does and does not parse, with the spec links.
> 
> Verify: `npx vitest run`, `npx tsc -p tsconfig.app.json --noEmit`, `npm run lint` — all must pass. Commit EARLY and OFTEN and `git push -u origin wip/anlz-reader` after each meaningful step — sessions get cut off without warning and unpushed work is lost. Push to no other branch. End every commit message with:
> 
> Final report (short): pushed commit hash, test count, the exported types, which sections are parsed and which are not, what a real sample file produced if you checked one, and anything in the spec you found ambiguous. Do not claim something works unless you ran it.

> **Brief to an agent — Audio tag reader library**
>
> You are a senior engineer in a git worktree of `rekordbox-explorer` (React 18 + Vite + TypeScript + Vitest; a browser-only tool for DJs). Read CLAUDE.md first. Start with: `git fetch origin main && git checkout -B wip/audio-tags origin/main && npm install`.
> 
> BUILD A PURE LIBRARY ONLY — no UI, and do not modify any existing file (other engineers are editing the components and hooks right now). Location: `src/lib/tags/`.
> 
> WHAT: read a track's metadata from the audio file itself, in the browser, reading as LITTLE of the file as possible. Two uses: (1) the "browse and play any folder" view currently shows only file names — it should show title/artist/duration; (2) rebuilding a library from a stick's `Contents/` folder when its rekordbox database is corrupt. Files are 50–120 MB and come off a slow USB stick, so reading whole files is not acceptable.
> 
> API:
> - `readTags(file: Blob, name?: string): Promise<TrackTags>` where TrackTags = { format: 'mp3'|'aiff'|'wav'|'flac'|'m4a'|'ogg'|'unknown'; title?: string; artist?: string; album?: string; genre?: string; year?: number; bpm?: number; key?: string; trackNumber?: number; comment?: string; label?: string; durationSeconds?: number; sampleRate?: number; channels?: number; bitsPerSample?: number; bitrateKbps?: number; bytesRead: number; warnings: string[] }.
> - It must work through `blob.slice(a, b)` reads only — write one small `readRange(blob, start, end): Promise<Uint8Array>` using FileReader (older Safari has no `Blob.arrayBuffer()`; jsdom's Blob also lacks it — look at `src/lib/xml-file.ts` for the pattern used in this repo) and count the bytes read.
> 
> FORMATS (sniff the container from the first bytes; the extension is only a hint — mislabelled files are common):
> - MP3: ID3v2.2/2.3/2.4 at the start (syncsafe sizes; 2.3 vs 2.4 frame-size difference; unsynchronisation; text encodings 0 Latin-1, 1 UTF-16 with BOM, 2 UTF-16BE, 3 UTF-8; frames TIT2 TPE1 TALB TCON TYER/TDRC TBPM TKEY TRCK COMM TPUB; skip APIC without reading it — a 5 MB cover must not be read). ID3v1 in the last 128 bytes as a fallback. Duration from a Xing/Info or VBRI header in the first audio frame when present, otherwise estimated from the first frame's bitrate and the file size, and flagged in `warnings` as an estimate.
> - AIFF / AIFF-C: walk chunk headers by slicing (do not read chunk bodies you do not need): COMM for sample rate (80-bit extended float), channels, bits, frames → duration; `ID3 ` chunk (often AFTER the 70 MB SSND chunk — reach it by seeking with the chunk sizes, reading only headers on the way); NAME/AUTH text chunks as fallback. Chunks are padded to even length. The repo's `src/lib/audio/pcm-stream.ts` already walks AIFF/WAV chunks for playback — read it and reuse what is exported rather than duplicating, if the exports fit; otherwise do not modify it.
> - WAV: `fmt ` and `data` sizes → duration; `LIST`/`INFO` (INAM IART IPRD IGNR ICRD) and `id3 `/`ID3 ` chunks, wherever they sit; RF64 is out of scope — say so in a warning.
> - FLAC: `fLaC`, metadata blocks: STREAMINFO (sample rate, channels, bits, total samples → duration), VORBIS_COMMENT (TITLE ARTIST ALBUM GENRE DATE BPM KEY/INITIALKEY TRACKNUMBER LABEL/ORGANIZATION; case-insensitive keys; little-endian lengths), skip PICTURE blocks by their length without reading them. An ID3v2 tag prepended to a FLAC file must be skipped.
> - M4A/MP4 (AAC and ALAC): walk atoms by size without reading `mdat` (64-bit sizes; `moov` may be at the END of the file after a huge `mdat` — seek to it); `moov/mvhd` for duration (version 0 and 1); `moov/udta/meta/ilst` items ©nam ©ART ©alb ©gen gnre ©day tmpo trkn ©cmt and freeform `----` with name "initialkey"/"BPM"; codec from `stsd` (mp4a vs alac) reported in a warning or a field so the UI can say "Apple Lossless".
> - Ogg Vorbis/large-model: first two pages only, Vorbis comment header; duration may be left undefined with a warning.
> 
> RULES (files come off damaged drives): never throw, never loop forever (bound every chunk/atom/frame walk by file size and by a maximum count), never trust a length field beyond the bytes present, never read more than a declared cap per tag (e.g. 1 MB) — record a warning instead. Unknown or unreadable → `{format:'unknown', warnings:[...]}`. Normalise text: strip NULs and trailing whitespace; do not alter Unicode normalisation. Genre "(17)" style ID3v1 references → names for the standard list. No dependencies, no console.log, comments explain why.
> 
> TESTS (`src/lib/tags/*.test.ts`): generate REAL files with ffmpeg at test-AUTHORING time to learn the layouts and confirm your parser against them (`/usr/bin/ffmpeg` exists: e.g. `ffmpeg -f lavfi -i sine=frequency=440:duration=3 -metadata title="Café Tacvba" -metadata artist=... -metadata TBPM=128 out.mp3`), but the committed tests must build their inputs in code with small fixture builders (ffmpeg is not available in CI and binary fixtures should not be committed). Cover: each format's happy path with non-ASCII text in each ID3 encoding; AIFF with the ID3 chunk after a large SSND (assert `bytesRead` stays under ~64 KB on a 5 MB synthetic file — this is the point of the library); M4A with moov after mdat (same assertion); a cover picture that is never read; truncated files; zero and absurd length fields; a .mp3 that is really a WAV; 1 MB of noise finishing quickly. In your final report include a table from the real ffmpeg-generated files: format → fields recovered → bytes read out of file size.
> 
> Also add `src/lib/tags/README.md` (25 lines max): what is read per format, what is not, and why it never reads whole files.
> 
> Verify: `npx vitest run`, `npx tsc -p tsconfig.app.json --noEmit`, `npm run lint` — all must pass. Commit EARLY and OFTEN and `git push -u origin wip/audio-tags` after each meaningful step — sessions get cut off without warning and unpushed work is lost. Push to no other branch. End every commit message with:
> 
> Final report (short): pushed commit hash, test count, the bytes-read table, formats/fields not supported, anything you could not verify. Do not claim something works unless you ran it.

> **Brief to an agent — Independent tester of live site**
>
> You are an independent QA engineer. You did not write this code and your job is to find what is broken, not to confirm that it works. Do NOT edit, commit or push anything in /home/user/rekordbox-explorer. Work only in a new directory <scratchpad>/qa/ .
> 
> THE PRODUCT: "Rekordbox Explorer", a browser-only tool for a DJ's rekordbox USB stick (repo: /home/user/rekordbox-explorer — read CLAUDE.md and README.md there via `git -C /home/user/rekordbox-explorer show origin/main:<path>`; the working tree is mid-edit by someone else, so do not build from it).
> 
> SET UP a clean copy of what is deployed: `git -C /home/user/rekordbox-explorer worktree add <scratchpad>/qa/src origin/main --detach` then in that directory `npm install && npm run build`, and serve it with the production security headers: `node scripts/serve-production.cjs "$PWD/dist" "$PWD/vercel.json" 4555 &` (port 4555 is yours — others use 4173, 4391, 4477; remember the PID and kill only that). Playwright is installed globally at /opt/node-tools/node_modules/playwright (symlink `playwright` and `playwright-core` into qa/node_modules); `chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] })`; ALWAYS run node with `LANG=C.UTF-8 LC_ALL=C.UTF-8`. Do NOT take `fullPage` screenshots in a mobile device profile before interacting — it disturbs touch emulation; plain viewport screenshots are fine.
> 
> TEST DATA already on disk (read-only for you; copy what you need into qa/): a synthetic USB stick with 15 audio formats and a matching library at <scratchpad>/FMT (PIONEER/rekordbox/export.pdb + Contents/T/*), a plain music folder without a library at .../scratchpad/PLAIN, a 20,000-track library at .../scratchpad/BIG, and example driver scripts in .../scratchpad/ (formats.cjs, browse.cjs, transport.cjs, phone.cjs, perf.cjs — read them to learn how inputs are driven: the app is exercised by deleting `window.showDirectoryPicker` in an init script so it falls back to `<input type=file webkitdirectory>`, which Playwright can fill with `setInputFiles(directory)`). A fixture builder for making your own libraries is in .../scratchpad/fx/ (make2.ts / make3.ts, run with `npx tsx` from the repo copy). ffmpeg is at /usr/bin/ffmpeg.
> 
> HUNT FOR FAILURES. The owner's real complaints were: the player silently doing nothing, the page appearing to hang, and a corrupt library. So go beyond the happy path. At minimum try, on BOTH a desktop profile and `devices['iPhone 13']`:
> 1. Every way in from the opening screen, including cancelling each picker, picking the wrong thing (an audio file where the library is expected; a text file; an empty folder; a folder containing only `PIONEER/` with no database; a zero-byte export.pdb; an export.pdb truncated at 1 KB, at 50%, and with its middle third overwritten with 0xFF; a library whose tracks point at files that do not exist).
> 2. The player: double-click/tap every row type; click five different tracks within one second; press play/pause ten times quickly; seek to the very end, to 0, and repeatedly while playing; let a track end and press play again; next/previous at both ends of the list; close the player mid-load; change playlist, sort and search while a track plays (does playback continue? does next/previous still make sense?); a track whose file is 0 bytes; a .mp3 file that is really a text file; a file with a `#`, `%`, `?`, `&`, emoji, leading dot, or 200-character name; the same file name in two folders.
> 3. Browse and play any folder: nested folders five deep, a folder with 3,000 files, going up from the root, a folder with no audio.
> 4. Search and the table: search for regex-special characters `( [ * \ +`, 500 characters, leading/trailing spaces; sort every column twice; hide/show columns; resize a column; with the 20,000-track library scroll to the middle and the end and confirm the right rows are there and a row can be played from the end.
> 5. PDF export of a small playlist (does a file download? is it non-empty?) and of one with non-Latin titles.
> 6. The XML relocation tool with a tiny valid XML, an empty file, a 5 MB non-XML file.
> 7. Themes and font size settings: any text that becomes unreadable or overflows at the largest font on a 390px screen?
> 8. Accessibility basics on the opening screen and player: can everything be reached and operated by keyboard (Tab/Enter/Space/arrow keys on the seek slider)? Do icon-only buttons have accessible names? Any horizontal scroll at 320px wide?
> 9. Anything the console reports: collect `pageerror`, `console.error`, unhandled promise rejections (add a listener via `addInitScript`), and Content-Security-Policy violations for the whole run. The only expected noise is `/_vercel/insights/script.js` being absent from the local server.
> 
> For each failure, REPRODUCE it twice before reporting it, and make the repro minimal.
> 
> DELIVERABLE: a report ranked most severe first, at most 20 items. For each: a one-line title; severity (blocks a DJ / wrong or misleading / cosmetic); exact steps and inputs; what happened vs what should; the evidence (console text, a screenshot path in qa/ that you have LOOKED at with the Read tool, or measured values); and your best guess at the cause with a file:line on origin/main if you looked. Then a short list of what you tested that worked, and what you did not get to. Say plainly if something could not be tested in headless Chromium (anything about a real iPhone, a real USB stick, or audible sound). Do not report style opinions as bugs.

**Orchestrator:** Recovery-from-files is merged with my phone fixes (341 tests pass). Running the whole phone journey once in a browser — corrupt library → recover from the Engine file → XML — then deploying.

**Orchestrator:** The phone fix is live now (`rekordbox-explorer.vercel.app`, build `index-OgcAf12S.js`). Reload the page on your iPhone and you'll see a different opening screen.

**One thing needs you:** the recovery-research agent is waiting for you to approve a tool permission prompt. It can't continue until you answer it.

## Why it hung, and what changed

On an iPhone, every file you pick is copied before the page is allowed to read it. WebKit's own engineers say so (bug 228683: the picker "always produces copies"). Both big buttons handed iOS the whole of LOS02, so it started copying every track and the page sat silent. I couldn't see your drive, so this is from your screenshots plus that source, tested in an iPhone-profile browser, not on a real iPhone.

- **Open my library** now picks only `PIONEER/rekordbox/export.pdb`, which is small.
- **Play some tracks** picks a few audio files instead of a folder. AIFF, FLAC and WAV all played in the test.
- **The whole drive** is still offered, as a small link that says it is slow on a phone.
- **While waiting**, the page now says what it is waiting for and why, with a way back.
- **A damaged `export.pdb`** used to show "Successfully loaded 0 tracks". It now says the library is damaged, how much of it was ever written, and that your music is untouched.
- **Recover playlists from the database files** is a new button on the opening screen. Pick `Engine Library/Database2/m.db` (and `export.pdb`, `exportLibrary.db` if present), and it gives you a rekordbox XML to import on a computer. In the test it rebuilt the playlists from a synthetic Engine file with `LOS02` in the paths; it has not seen your real `m.db`.

## Your caching question

Not in a web page on an iPhone. The page can't fetch "the next track" itself; it only gets files you pick, and iOS does the copying and owns the copies, so I can't cache five and delete as you go. What you describe is how a native app would work — and a native app can read the drive in place, with no copying at all. On Android Chrome or a computer nothing is copied, so there is nothing to cache.

## Opening screen

I sent three mockups. The designer recommends **B** (four rows in a DJ's words) because the rare urgent jobs stay visible and the daily one is still one tap. I agree, with one change: offer recovery automatically when a library fails to open, which is now built.

## Questions before I build any more recovery

1. Is there a `PIONEER/USBANLZ` folder on LOS02? That is where cue points and beat grids live, separate from the broken file.
2. How big is `export.pdb` in the Files app (the Info screen shows it)?
3. Do you still have the computer whose rekordbox made this stick?
4. Which opening screen: A, B or C?
5. The backup note written to drives is named `WHATTODOIFTHISWENTTOSHIT.txt`. Keep or rename?

## Who is doing what

| Agent | Asked to | Status |
|---|---|---|
| mid-model, research | iOS picking behaviour; how DJs recover a corrupt stick | Done. Confirmed the copy; much of the recovery-tool landscape came back unverified |
| mid-model, build | Recovery from picked files | Done, merged, live |
| large-model, design | Three opening screens | Done, sent to you |
| large-model, research | Recovery without Engine: page salvage, cue files, rebuild from Contents, RE backups | Waiting on your permission prompt |
| mid-model, build | Reader for cue points and beat grids (library only, no screen yet) | Running |
| mid-model, build | Reader for title/artist/duration from audio files (library only) | Running |
| mid-model, tester | Independent hunt for failures on the deployed build | Running |

I'll report when they finish, and I won't build any of the new recovery routes until you've picked from the research.

> **Agent reported back — Agent "ANLZ cue and grid reader" finished**
>
> The ANLZ reader is pushed to `wip/anlz-reader` at `45363dc7bf2a5ff78763b63748f2553d28863a0f`. It adds only new files under `src/lib/anlz/`: `anlz.ts`, `index.ts`, `anlz.test.ts` and `README.md` (25 lines).
> 
> The full suite passes (344 tests), plus `npx tsc -p tsconfig.app.json --noEmit` and `npm run lint` with no output. The anlz tests are 19 of those 344.
> 
> **Exports**
> - Functions: `parseAnlz`, `mergeAnlz`.
> - Types: `AnlzFile`, `Cue`, `BeatGridEntry`, `Phrase`, `PhraseAnalysis`.
> - `Cue` adds two optional fields beyond your sketch: `loopNumerator` and `loopDenominator` (the quantised loop length from PCO2).
> 
> **Sections parsed**
> - PPTH: the audio file path.
> - PQTZ: the beat grid.
> - PCOB: memory cues, hot cues and loops.
> - PCO2: colour, comment and loop info.
> - PWAV: the raw preview bytes.
> - PSSI: phrases, including the XOR unmasking the spec describes. I left it in because the spec made it straightforward.
> 
> **Not parsed**
> - PVBR, PWV2/3/4/5/6/7, PWVC and PQT2 are skipped by their length. Their names still appear in `sections`.
> 
> **Real sample files**
> - pyrekordbox's `.testdata` has 18 real ANLZ sets. I read them from the scratch clone and deleted my scratch test afterwards, so none are copied into the repo.
> - The `.DAT`, `.EXT` and `.2EX` files all parsed with zero warnings. The path, beat counts and tempos (128 and 120 BPM), the 400-byte waveform preview and the phrase lists came out sensible.
> - The three Pioneer-exported mp3 sets with a beat grid and phrase analysis (Demo Track 1 and 2) came out as mood "mid" with 19 and 11 phrases. The WAV sets have no beat grid.
> - None of the 18 contains any cues. The PCOB and PCO2 cue paths are therefore checked only against the spec and my synthetic files, not real data. The README says so.
> 
> **Ambiguities and choices**
> - **Merge key:** `mergeAnlz` matches a cue by hot-cue slot, or by position plus loop end for memory cues. The spec doesn't define cue identity, so this is my choice. DAT-only cues are kept.
> - **Colour:** an all-zero PCO2 colour is read as "no colour", so a deliberately black cue would lose its `rgb`.
> - **Beat numbers:** a PQTZ beat number outside 1–4 is skipped with a warning rather than coerced.
> - **Length field:** the PMAI `len_file` is ignored, since a rescued file keeps its original size.
> - **Comment text:** the spec says `len_comment` includes a trailing NUL, which I strip. The `color_code`/`color_red`/`color_green`/`color_blue` bytes sit after the comment, so their offset depends on the comment length.
> 
> The README says PWAV is 400 columns. That comes from the real files here, not from the spec.

**Orchestrator:** The cue-point and beat-grid reader is finished and merged into `main` (360 tests pass). It is a library only — nothing on screen uses it yet, and nothing changes for you until you pick a recovery route.

- **What it reads:** a track's file path, beat grid, memory cues, hot cues, loops, cue colours and comments, and phrase analysis, from the `ANLZ0000.DAT` / `.EXT` / `.2EX` files in `PIONEER/USBANLZ`.
- **Checked against real files:** 18 real analysis sets parsed with no warnings; paths, tempos (128 and 120 BPM) and phrases came out sensible.
- **Not checked against real data:** none of those 18 samples contains a cue point, so cue reading is verified only against the published format spec and synthetic files. Your stick would be the first real test.

Still running: the audio-tag reader, the independent tester, and the recovery research (which was waiting on your permission prompt earlier — it no longer shows as waiting). My five questions from the last message still stand; the first one, whether LOS02 has a `PIONEER/USBANLZ` folder, decides whether this reader can bring your cues back.

> **Agent reported back — Agent "Research recovery without Engine" finished**
>
> The owner asked what else could bring back a library when there is no Engine copy, including rebuilding from `Contents/` or from an RE backup. This stick almost certainly has no RE backup, so for this user the realistic routes are the off-stick ones, then a new "best effort" rebuild that combines the analysis files (`USBANLZ`) for cues and grids, the audio tags in `Contents/` for track details, and any playlist pages that survive in the damaged `export.pdb`. I changed nothing in the repo; everything below comes from `origin/main` and the web.
> 
> ## Routes, ranked for this user
> 
> | # | Route | Brings back: tracks / playlists / cues+grids | Needs | Phone? | Effort in browser | Confidence |
> |---|---|---|---|---|---|---|
> | 1 | **Off the stick:** re-export from the computer's rekordbox, or rekordbox's own Device library backup | All / all / all | The computer, or the Device library backup (rekordbox 6.5.3+, Professional plan, Cloud Library Sync). It keeps only the last export, and the music must still be on the computer or in the cloud | n/a | None, it is advice | Confirmed: https://rekordbox.com/en/support/faq/device-library-backup-6/ ; desktop `master.backup*.db`: https://forums.pioneerdj.com/hc/en-us/community/posts/4408549600409 (forum post, not official) |
> | 2 | **Restore an RE vault snapshot** | All three, exactly as they were on that date | A backup taken before the damage | No (the phone route is read-only, CLAUDE.md:84) | S: recovery does not look in the vaults today (`recovery/index.ts:60-67`) | Confirmed (`usb/backup.ts:49-50`, `356-420`) |
> | 3 | **Scan `USBANLZ`** (`.DAT`/`.EXT`) | Audio path / none / **memory cues, hot cues, loops, colours, comments, beatgrid** | A `USBANLZ` folder | No | M: the tags are documented, but the XML writer needs `POSITION_MARK`/`TEMPO` added (`xml.ts:95-104` writes neither) | Confirmed: PPTH, PCOB/PCO2, PQTZ https://djl-analysis.deepsymmetry.org/rekordbox-export-analysis/anlz.html ; which tag sits in which file https://pyrekordbox.readthedocs.io/en/latest/formats/anlz.html |
> | 4 | **Read tags from `Contents/`** | Title, artist, album, genre, BPM, key, year, duration / none / none | Intact audio | No: CLAUDE.md:84 says iOS gets no folder, only files picked one by one | M: five container formats. Only headers are read; AIFF chunks and the M4A `moov` atom are found by walking size headers with `file.slice()` | Inferred (standard formats; nothing exists in the repo yet) |
> | 5 | **Page-scan salvage of `export.pdb`** | Partial / **partial playlists** / none | A file damaged in place, not cut short | Yes (it is one file) | M | Inferred. Page layout confirmed: https://djl-analysis.deepsymmetry.org/rekordbox-export-analysis/exports.html |
> | 6 | **Replay the OneLibrary `-wal`** | Tracks / playlists / none (the `cue` table is empty on export, `database.md:144-150`) | `exportLibrary.db-wal` present | Yes | M: decrypt each frame page, then apply it | WAL format: https://www.sqlite.org/fileformat2.html#walformat ; that a fresh export is mostly in the WAL is in `memorystate.md` §1d. Whether it helps here is UNVERIFIED |
> | 7 | **History tables** (types 0x11 and 0x12 in `export.pdb`) | none / "HISTORY nnn" set lists / none | Readable pages | Yes | S once #5 exists. The parser stops at type 8 (`rekordbox-parser.ts:4-12`) | Confirmed (exports.html, table types) |
> | 8 | `exportExt.pdb` | MyTag links only (track_id ↔ tag) | Track ids from another source | Yes | S | Confirmed (exports.html, "Tag rows") |
> | 9 | Carve a raw disk image | Older copies of the database pages, possibly | A `dd`/ddrescue image. A browser cannot open a raw device | No | L | UNVERIFIED whether rekordbox ever leaves old copies in free space (the advice at `index.ts:229-230` assumes it does) |
> | — | Settings files, AppleDouble `._*`, `.fseventsd`, `System Volume Information` | Nothing useful | — | — | — | `*SETTING.DAT` are user settings: https://djl-analysis.deepsymmetry.org/djl-analysis/media.html . The others are UNVERIFIED |
> 
> **Route #5 in detail.** Today's parser only follows each table's page chain, from `first_page` through `next_page` to `last_page` (`rekordbox-parser.ts:399-517`). It throws if the header's page size or table count is implausible (`:269`, `:274`). A scan can still identify every page on its own: bytes 0–3 are zero, `page_index` at offset 4 equals the page's file offset divided by `len_page`, and the page carries its `type` and `page_flags` (0x24/0x34 for data, 0x64 for index). That recovers pages whose chain link or file header was destroyed.
> 
> - **Telling deleted rows from live ones:** the row-presence bitmask marks deleted rows, and each page has a `seqpage` that is stamped whenever the page is edited. Keeping the highest-`seqpage` copy of each row id should therefore pick the newest version (inferred). Today a duplicate id is simply overwritten by whichever row is read last (`:856`).
> - **What it cannot do:** if the file is truncated, as on the real drive (`memorystate.md` §1f), the missing pages are not there to scan.
> 
> **Rebuilding cues.** Per pyrekordbox, `.DAT` holds the PPTH path, the beatgrid (PQTZ) and the basic cue lists (PCOB). `.EXT` holds the extended cue lists (PCO2: colours and comments, and more than three hot cues) and the song structure (PSSI). PSSI is XOR-masked, and Deep Symmetry documents the mask. The official XML spec (https://cdn.rekordbox.com/files/20200410160904/xml_format_list.pdf) carries:
> - `POSITION_MARK`: Type 0 cue / 4 loop, Start/End, Num (-1 memory cue, 0–2 hot cues A–C).
> - `TEMPO`: Inizio, Bpm, Metro, Battito.
> 
> Two things that spec does not confirm, both UNVERIFIED: hot cue numbers above 2, and the RGB attributes for hot cue colours.
> 
> **Matching ANLZ to audio by path (#4 with #3)** should work if both sides are NFC-normalised and case-folded, as the loose-file matcher already does (CLAUDE.md:185). FAT and exFAT compare names case-insensitively, and macOS may have written NFD names. That the PPTH string matches the on-disk relative path is inferred.
> 
> **Commercial tools.** Lexicon imports a Pioneer USB "playlists, cues, beatgrids and play history" (https://www.lexicondj.com/onelibrary). Its forum says rekordbox USB is "not supported" (https://discuss.lexicondj.com/t/rekordbox-usb-export-device-import/3164), so the two disagree. I found no tool that offers damaged-USB salvage or rebuilds from ANLZ; nothing was found that RE lacks.
> 
> ## (a) What I would build first
> 1. **Check RE's own vaults in recovery (S).** The vaults are invisible to "Attempt USB recovery" today. Restoring a snapshot is the only route that is complete and needs no new format work.
> 2. **ANLZ scan plus `POSITION_MARK`/`TEMPO` in the XML (M).** Cues are what DJs fear losing, and today's XML drops them on every route, Engine included. `xml.ts:13-16` claims rekordbox reuses the ANLZ already on the drive after an XML import. That is UNVERIFIED, and I doubt it, because desktop rekordbox analyses tracks into its own store.
> 3. **Tags from `Contents/` joined to ANLZ by path (M).** This gives a usable collection with cues and grids and no playlists. Page-scan salvage (#5) comes after, as the source of playlists.
> 
> ## (b) What RE's backups should also capture
> - **`exportLibrary.db` plus its `-wal`.** OneLibrary-only players (large-model-QUAD, XDJ-AZ, CDJ-3000X) never read a restored `export.pdb` (`research_playlistHelp.md:142-144`).
> - **The `.DAT` files, plus the PCO2 tags pulled from `.EXT`.** That covers cues and grids at roughly 10 KB per track.
> - **Not full ANLZ.** My estimate from the tag sizes is about 170 KB of `.EXT` and 165 KB of `.2EX` for a 6-minute track, about 350 KB per track, or roughly 350 MB per 1,000 tracks. That is too much to copy twice into both vaults.
> - **Prompting the user to download the .zip off the stick** (`BackupsDialog.tsx:265`). Both vaults are on the same stick that can fail.
> 
> The limits stay the same: a backup only helps if it was taken before the damage. Automatic backups are off by default (CLAUDE.md:133), and the feature only reached `main` on 2026-12-04 (`memorystate.md` §1l).
> 
> ## (c) Questions for the owner
> - Do they still have the computer, a rekordbox Device library backup in Dropbox or Google Drive, or the desktop `master.backup*.db`?
> - Was an RE backup ever taken? Is there an `RBXPLORER_BACKUPS/` folder on the stick?
> - What is `export.pdb`'s exact size in bytes, and what does RE's assessment say: truncated or damaged?
> - Is there a `PIONEER/USBANLZ/` folder, and roughly how many `.DAT` files does it hold?
> - Are `exportLibrary.db`, `exportLibrary.db-wal` and `exportExt.pdb` present, and how big are they?
> - Which players do they use (legacy `export.pdb` or OneLibrary)?
> - Was the stick on a Mac or Windows when it broke, and has anything run on it since (a repair tool, a re-export)?
> 
> ## (d) What a user should NOT do to a damaged stick
> - **No `chkdsk /f`, First Aid or `fsck` before imaging.** They can move lost cluster chains into `FOUND.000\FILE0000.CHK` with the names gone (https://www.datadoctor.org.uk/blogs/files-missing-after-chkdsk/).
> - **No re-export or new music onto the stick.** Any write can overwrite what is left; `index.ts:244-246` already says this.
> - **No RE "Restore" or automatic backup on a stick whose evidence still matters.** A restore writes the library files.
> - **No reformat, and no "repair" tool that rewrites the database.**
> - **Image the stick first.** A non-technical DJ should ask a data-recovery shop or a technical friend to do this. Imaging is the correct first step; I did not test how a DJ would do it alone.

**Orchestrator:** The recovery research is back. Short version before I ask you to choose:

**What can bring a library back when there is no Engine copy**

| Route | Brings back | Needs | Works on a phone? |
|---|---|---|---|
| Re-export from the computer's rekordbox (or its Device Library Backup) | Everything | The computer that made the stick | Advice only |
| Restore a Rekordbox Explorer backup | Everything, as of that date | A backup taken *before* the damage | No (Chrome/Edge on a computer) |
| Scan `PIONEER/USBANLZ` | Cue points, hot cues, loops, beat grids, each track's file path — no titles, no playlists | That folder on the stick | No |
| Read tags from `Contents/` | Title, artist, album, genre, BPM, key, duration — no playlists, no cues | Intact audio | No |
| Page-scan the damaged `export.pdb` | Whatever tracks and playlists sit on pages that survived | The file damaged in place, not cut short | Yes |
| History lists inside `export.pdb` | The set lists the players recorded | Readable pages | Yes |

- **The honest limit for LOS02:** backups only reached the app yesterday, so there is almost certainly no backup from before the damage. And memory of the last recovery says this stick's `export.pdb` was cut short, in which case page-scanning finds nothing that isn't already read.
- **The most valuable new build** is combining two of these: tags from `Contents/` for the track details plus `USBANLZ` for cues and grids, matched by file path. That gives a full collection with cues and no playlists. Both readers are being built as libraries already; the cue reader is done.
- **A gap this exposed:** the recovery XML drops cue points on every route today, including Engine. Adding them to the XML is needed regardless.
- **Don't do this to the stick:** no First Aid / `chkdsk`, no re-export onto it, no reformat. Those can destroy what is left.

**Orchestrator asked:** Which recovery routes should I build next for Rekordbox Explorer? (The cue reader and tag reader libraries already exist or are in progress; this is about turning them into features.)

- Rebuild from Contents + cues (Recommended): Scan the music folder for titles/artist/BPM/key and USBANLZ for cue points and beat grids, match them by file path, and output a rekordbox XML. Full collection with cues, no playlists. Needs Chrome/Edge on a computer.
- Cues in every recovery XML: Today the recovered XML has no cue points even when recovering from Engine. Add cues, loops and beat grids to the XML on all routes.
- Page-scan salvage: Find surviving pages in a damaged export.pdb without following its broken chain, including the players' history set lists. Works on a phone. Finds nothing if the file was cut short.
- Bigger backups: Make Rekordbox Explorer's backups also keep the newer library (exportLibrary.db) and each track's cue points, and look inside its own backups during recovery.

**Orchestrator asked:** Do you still have the computer whose rekordbox exported LOS02?

- Yes, with the collection: Then re-exporting those playlists from rekordbox to the stick restores everything, and is the route I would send you down first.
- Yes, but collection is gone: rekordbox may still hold automatic library backups on that computer worth looking for.
- No: Recovery has to come from what is on the stick.

**Orchestrator asked:** On LOS02, is there a USBANLZ folder inside PIONEER? (Files app: LOS02 > PIONEER.) It holds the cue points and beat grids.

- Yes: Cue points and beat grids can probably be recovered for every analysed track.
- No: Cues and grids are not on the stick; only tags from the audio files remain.
- Not sure / can't check now: I will build so that it works either way and tell you what it found.

**Orchestrator asked:** Which opening screen should I build from the three mockups I sent?

- B: four rows (Recommended): Open my rekordbox USB / Just play some files / My USB is broken / I moved my music. Rare jobs stay visible, daily job is one tap.
- A: one button: One main action chosen for your device, everything else under More tools. Cleanest, but hides recovery.
- C: what do you have?: Two steps: pick what is in your hand, then see only those choices. Always two taps on a phone.
- Keep the current one: Leave the opening screen as it is now, after today's phone changes.

**Orchestrator:** All four routes and screen B approved. Setting a shared data shape for cue points first so the builders don't collide, then launching them in parallel.

> **Brief to an agent — Cues in recovery XML**
>
> You are a senior engineer in a git worktree of `rekordbox-explorer` (React 18 + Vite + TypeScript + Vitest; a browser-only tool for a DJ's rekordbox USB). Read CLAUDE.md first — "Recovery" is binding. Start with: `git fetch origin main && git checkout -B wip/xml-cues origin/main && npm install`.
> 
> YOU OWN ONLY: `src/lib/recovery/xml.ts`, `src/lib/recovery/xml.test.ts`, `src/lib/recovery/engine.ts` and its test, plus new files you create under `src/lib/recovery/`. Do NOT touch `src/lib/recovery/index.ts`, `src/types/rekordbox.ts`, any component, hook, `src/lib/usb/*`, `src/lib/anlz/*`, or docs — four other engineers are editing those in parallel right now.
> 
> BACKGROUND: recovery outputs a rekordbox XML that the DJ imports on a computer. Today that XML carries no cue points and no beat grid on ANY route, so a "recovered" library comes back with every cue gone — the thing DJs most fear losing. `src/types/rekordbox.ts` on main now has optional `Track.cues?: TrackCue[]` and `Track.beatGrid?: TrackTempo[]` (read the definitions and their comments; do not change them). Nothing fills them yet; other engineers are building the sources. Your job is the two ends you own.
> 
> TASK 1 — write cues and grids into the XML (`xml.ts`). The authority is the official rekordbox XML format list: https://cdn.rekordbox.com/files/20200410160904/xml_format_list.pdf (fetch and read it; also cross-check against pyrekordbox's XML docs https://pyrekordbox.readthedocs.io/en/latest/formats/xml.html and real-world exports quoted in public GitHub repos). Inside each `<TRACK>` emit:
> - `<TEMPO Inizio="seconds.fff" Bpm="128.00" Metro="4/4" Battito="1"/>` — one per entry of `beatGrid`. COMPRESS the grid: a per-beat grid (thousands of entries at a constant tempo) must be reduced to the points where the tempo actually changes, keeping the first entry and the correct `Battito` (beat-in-bar) at each kept point. Write a pure helper for this with tests (constant tempo → 1 element; a tempo change mid-track → 2; float noise in BPM of < 0.005 is not a change).
> - `<POSITION_MARK Name="" Type="0" Start="seconds.fff" Num="-1"/>` for memory cues (`Num="-1"`), `Num="0"`.. for hot cues A.. (the spec documents 0–2; state in a code comment, with the source, what is and is not confirmed about higher numbers and about `Red`/`Green`/`Blue` attributes — find evidence in real exported XML before emitting them; if you emit them, only on hot cues that have `rgb`). Loops: `Type="4"` with `End`. Use the cue `comment` as `Name`, XML-escaped with the file's existing escaper (illegal control characters stripped). Times in seconds with exactly 3 decimals. Never emit NaN, negative times, an End before Start, or a cue beyond the track's duration when the duration is known and > 0 (clamp or drop, and count what was dropped).
> - A `<TRACK>` with children must be written as an open/close pair; tracks without cues keep today's self-closing form byte-for-byte, so existing recoveries do not change. Update `Entries` and everything else consistently. Fix the comment near the top of xml.ts that claims rekordbox reuses the analysis already on the drive after an XML import — that is unverified; say what is actually known.
> - Extend the function's result/API minimally if you need to report "N cues and M grids written, K dropped" (keep `toRekordboxXml`'s existing call sites compiling — grep for them; if you add a return field, make it additive, or add a sibling function).
> 
> TASK 2 — read cues from Engine DJ (`engine.ts`). The Engine library is `Engine Library/Database2/m.db` (SQLite; this repo reads it with its own forgiving walker — read engine.ts and `src/lib/onelibrary/sqlite.js` to see how). Cues live in the `PerformanceData` table (columns such as `trackId`, `quickCues`, `loops`, `beatData`, `trackData`) as zlib-compressed binary blobs with a 4-byte big-endian uncompressed-length prefix (Qt `qCompress`). Research the blob layouts from public sources before writing code — e.g. https://github.com/mixxxdj/mixxx/wiki/Engine-Library-Format , the `libdjinterop` project (https://github.com/xsco/libdjinterop — its docs and source describe quickCues, loops and beatData for Database2), and Engine DJ community write-ups. Cite the source beside each offset. Decompress with the browser's `DecompressionStream('deflate')` where available (it is async — make the reader async-safe; check how `readEngineLibrary` is called and keep its callers compiling; in tests Node 18+ provides `DecompressionStream`, verify under vitest/jsdom and fall back to `node:zlib` ONLY inside tests if needed, never in shipped code). Fill `cues` (hot cues with label → `comment`, colour → `rgb`, position in SAMPLES converted to ms using the track's sample rate from the same blob or table) and loops; fill `beatGrid` from `beatData` only if the layout is well documented — otherwise leave it and say so. If `DecompressionStream` is missing, or a blob is malformed, the track is returned WITHOUT cues and a warning is recorded — recovery of playlists must never fail because cues could not be read. Bound every length by the bytes present; never throw out of the reader.
> The existing synthetic fixture `src/test/fixtures/engine-m.db` has no PerformanceData. Build blobs in the tests with a small independent builder (zlib via `node:zlib` in the test only), and test the blob decoders as pure functions over bytes. If you cannot find a trustworthy description of a blob layout, DO NOT guess: implement what is documented, leave the rest, and report exactly what is missing.
> 
> TESTS: extend `xml.test.ts` (existing tests must keep passing unchanged): grid compression; memory/hot/loop marks; escaping of a comment containing `"<&`; clamping; a track with no cues is byte-identical to before; the document still parses with DOMParser and `POSITION_MARK`/`TEMPO` are children of the right `TRACK`. Engine blob decoder tests as above. Run `npx vitest run`, `npx tsc -p tsconfig.app.json --noEmit`, `npm run lint`, `npm run build` — all must pass.
> 
> Commit EARLY and OFTEN and `git push -u origin wip/xml-cues` after each meaningful step — sessions get cut off without warning and unpushed work is lost. Push to no other branch. End every commit message with:
> 
> Final report (short, factual): pushed commit hash, test count, the exact XML you emit for one track with a memory cue, a hot cue with colour, a loop and a grid; what the sources do and do not confirm (hot cue numbers above 2, colour attributes, Engine blob layouts) with URLs; and anything you left unimplemented. Do not claim something works unless you ran it. Nobody here has rekordbox to import the XML into — say that this is unverified against rekordbox itself.

> **Brief to an agent — Rebuild library from Contents**
>
> You are a senior engineer in a git worktree of `rekordbox-explorer` (React 18 + Vite + TypeScript + Vitest; a browser-only tool for a DJ's rekordbox USB). Read CLAUDE.md first — "Recovery", "Audition player" and "Writing for users" are binding. Start with: `git fetch origin && git checkout -B wip/rebuild-from-contents origin/main && npm install`.
> 
> YOU OWN ONLY new files: `src/lib/recovery/rebuild.ts` (+ tests), `src/components/RebuildFromDriveDialog.tsx` (+ test). Do NOT edit any existing file — in particular not `LandingScreen.tsx`, `PlaylistSidebar.tsx`, `LibraryView.tsx`, `useRekordbox.ts`, `src/lib/recovery/index.ts`, `xml.ts`, `engine.ts`, `src/types/rekordbox.ts`, `src/lib/usb/*`. Four other engineers are editing those in parallel; the orchestrator will wire your dialog into the screens afterwards. Export the dialog so that it can be mounted with `<RebuildFromDriveDialog root={FileSystemDirectoryHandle | null} />`.
> 
> THE USER: a DJ whose stick's `PIONEER/rekordbox/export.pdb` is corrupt and who has NO Engine library and NO computer collection. The audio in `Contents/` is intact and `PIONEER/USBANLZ/` exists. Goal: rebuild a usable rekordbox collection from what is on the stick — every track with title/artist/album/genre/BPM/key/duration from the audio file's own tags, plus cue points, hot cues, loops and the beat grid from the analysis files — and hand it over as rekordbox XML. Playlists cannot be recovered this way; say so plainly, and offer one playlist per folder as an OPTION (off by default) so the DJ at least gets the Artist/Album grouping.
> 
> BUILDING BLOCKS (do not rewrite them):
> - `src/lib/anlz/` (on main): `parseAnlz(bytes)` and `mergeAnlz(dat, ext, twoEx)` → `{ path, beatGrid: {beatNumber, tempo, timeMs}[], cues: Cue[] ... }`. Read its README and types.
> - `src/lib/tags/` — being finished right now on branch `origin/wip/audio-tags` by another engineer: `readTags(file: Blob, name?: string): Promise<TrackTags>` with fields `{ format, title?, artist?, album?, genre?, year?, bpm?, key?, trackNumber?, comment?, label?, durationSeconds?, sampleRate?, channels?, bitsPerSample?, bitrateKbps?, bytesRead, warnings }`. It reads only headers via `blob.slice`. Run `git fetch origin wip/audio-tags && git merge --no-edit origin/wip/audio-tags` now and again before you finish; if the branch does not yet contain `src/lib/tags/`, code against the signature above behind one import, test with a stub injected through a parameter (make the tag reader an injectable dependency of your functions anyway — it makes the tests fast), and say so in your report.
> - `src/types/rekordbox.ts`: `Track` now has optional `cues?: TrackCue[]` and `beatGrid?: TrackTempo[]` — fill them (map ANLZ `beatNumber`→`beatInBar`, `tempo`→`bpm`).
> - `src/lib/recovery/xml.ts`: `toRekordboxXml(db, { volumeName })`. Another engineer is adding cue/grid output to it on `origin/wip/xml-cues`; you just produce a correct `RekordboxDatabase` and call it.
> - `src/lib/audio/folder-tracks.ts` `isAudioFileName`, `src/lib/audio/formats.ts`, `src/lib/virtual-fs.ts` (the read-only directory handle used on Firefox/Safari — your code must work with both it and a real handle: use only `entries()`/`values()`, `getDirectoryHandle`, `getFileHandle().getFile()`).
> 
> `rebuild.ts` — pure-ish, fully tested with the in-memory filesystem at `src/test/fixtures/memory-fs.ts`:
> - `scanDrive(root, { onProgress, signal, readTags })`: walk `Contents/` recursively (bounded depth and count; skip names starting with `.` and `._` AppleDouble files; never follow anything outside the root) collecting audio files with their path from the drive root; walk `PIONEER/USBANLZ/**` collecting `ANLZ0000.DAT/.EXT/.2EX` triples by directory. Report progress as `{ phase: 'listing'|'analysis'|'tags', done, total, current }`. Honour an `AbortSignal` between files. Read ANLZ files whole only when small; `.EXT`/`.2EX` can be ~170 KB each — read `.DAT` and `.EXT` (cues are there), skip `.2EX`.
> - Match analysis to audio by the ANLZ `path` (PPTH) against the audio file's path from the drive root: normalise both to NFC, case-fold, forward slashes, leading slash. Report unmatched on both sides. If two analysis folders claim the same audio path, prefer the one with more cues, then the larger `.DAT`, and count the collision.
> - Build `Track`s: id = stable 1..n in path order; `filePath` = path from drive root with a leading `/`; fields from tags, falling back to the file name for the title (without extension, and a leading "NN - " track number stripped ONLY when a tag title is absent) and to the `Contents/<Artist>/<Album>/` folders for artist/album when tags are absent — mark those as guessed in the report counts. BPM: tag BPM, else the grid's first tempo. Duration from tags. Limit concurrency to ~4 files at a time; a file that fails to read is listed, not fatal.
> - `RebuildReport`: counts (audio files, with tags, with guessed names, with cues, with grid, unmatched analysis, unmatched audio, failed reads, total cues), bytes read, elapsed, and warnings — so the UI can state exactly what was and was not recovered.
> - Optional `playlistsFromFolders(tracks)`: a folder per artist containing a playlist per album, in path order.
> 
> `RebuildFromDriveDialog.tsx` — hand-rolled modal like `src/components/RecoveryDialog.tsx` / `RelocateXmlDialog.tsx` (trigger button + fixed overlay, `role="dialog"`, Close; only these ui primitives exist: button, card, checkbox, input, label, popover, scroll-area, separator, table, tooltip). States: (1) explain in three short sentences what this does, what it brings back (track details, cue points, hot cues, loops, beat grids) and what it CANNOT (playlists, ratings, play counts), and that nothing is written to the drive; (2) no `root` → say this needs the whole drive open, which works in Chrome, Edge, Firefox or Safari on a computer and not on a phone (a phone copies every file it is given — see `src/lib/device.ts` `picksAreCopied()`), and point the phone user to "Recover playlists from the database files" instead; (3) running: a real progress line ("Reading tags 412 of 3,180 — Artist/Album/Track.aiff") and a Stop button that actually aborts; (4) done: the report in plain words with the numbers, the unmatched lists behind a disclosure, the "one playlist per folder" checkbox, a drive-name field (default `root.name`; explain in one line that it becomes the path rekordbox looks for the files under, and that the existing "Point an XML at the new drive" tool can change it later), and Download rekordbox XML (`setTimeout(() => URL.revokeObjectURL(url), 30_000)`). State the next step: import in rekordbox on a computer (Preferences → Advanced → Database → rekordbox xml), then export a fresh stick. Messages are read by a DJ ten minutes before doors.
> 
> TESTS: `rebuild.test.ts` on memory-fs with an injected tag reader and synthetic ANLZ bytes (build them with a tiny builder, or reuse the builder in `src/lib/anlz/anlz.test.ts` if it is exported — do not modify that file): matching with NFD vs NFC names and different case; unmatched both ways; collision rule; guessed names; abort mid-scan leaves no unhandled rejection; a file read that throws; AppleDouble files skipped; 2,000 files completes quickly; folder playlists. A dialog test with `src/test/render.tsx` for the no-root state and the report state. Run `npx vitest run`, `npx tsc -p tsconfig.app.json --noEmit`, `npm run lint`, `npm run build`.
> 
> REAL-BROWSER CHECK (mandatory): since you may not edit existing screens, mount your dialog from a throwaway dev-only HTML entry that you do NOT commit (or commit nothing but your owned files), OR drive it through a tiny test page under the scratch dir; simplest: temporarily render it from `src/preview-main.tsx` locally without committing that change. Build a real stick directory in a scratch dir: copy a few audio files from <scratchpad>/FMT/Contents/T/ into `Contents/Artist/Album/`, give them tags with /usr/bin/ffmpeg (`-metadata title=... -c copy`), and write matching synthetic ANLZ files under `PIONEER/USBANLZ/P001/0000ABCD/`. Drive it with Playwright (/opt/node-tools/node_modules/playwright; delete `window.showDirectoryPicker` in an init script and use the directory input the way .../scratchpad/browse.cjs does, or pass the virtual root in your harness), serve on port 4599, run with LANG=C.UTF-8, and confirm the downloaded XML parses and lists the tracks with their tag titles. Look at a screenshot at 390px and 1280px.
> 
> Commit EARLY and OFTEN and `git push -u origin wip/rebuild-from-contents` after each meaningful step — sessions get cut off without warning and unpushed work is lost. Push to no other branch. End every commit message with:
> 
> Final report (short, factual): pushed commit hash, test count, the exported API, whether the real tag library was merged or stubbed, browser-check results, and anything unverified. Do not claim something works unless you ran it.

> **Brief to an agent — Page-scan salvage of export.pdb**
>
> You are a senior engineer in a git worktree of `rekordbox-explorer` (React 18 + Vite + TypeScript + Vitest; a browser-only tool for a DJ's rekordbox USB). Read CLAUDE.md first — "Recovery" is binding: do not repair, find what survived; unwritten is not corrupt; recovery is read-only and its output is rekordbox XML, never a synthesised export.pdb. Start with: `git fetch origin main && git checkout -B wip/pdb-salvage origin/main && npm install`.
> 
> YOU OWN ONLY new files under `src/lib/recovery/`: `pdb-salvage.ts` and `pdb-salvage.test.ts`. Do NOT edit any existing file (not `rekordbox-parser.ts`, not `recovery/index.ts`, `assess.ts`, `xml.ts`, components, hooks or docs) — four other engineers are editing those in parallel; the orchestrator will wire your function into recovery afterwards.
> 
> PROBLEM: `src/lib/rekordbox-parser.ts` reads `export.pdb` only by following each table's page chain from the file header (`first_page` → `next_page` … `last_page`). If the header, a table pointer or one chain link is damaged, every page after the break is lost even though it is sitting intact in the file. It also throws when the header's page size or table count is implausible. And it ignores the HISTORY tables entirely.
> 
> BUILD `salvagePdb(bytes: Uint8Array): SalvageResult` — a reader that ignores the chains and finds pages by SCANNING.
> 
> Authority for the format: Deep Symmetry https://djl-analysis.deepsymmetry.org/rekordbox-export-analysis/exports.html and the Kaitai spec `src/main/kaitai/rekordbox_pdb.ksy` in https://github.com/Deep-Symmetry/crate-digger (clone with `GIT_LFS_SKIP_SMUDGE=1 git clone --depth 1` into a scratch dir OUTSIDE the repo and READ it before writing code; cite the spec beside each offset). Also read this repo's `research_playlistHelp.md` and the existing parser for the row layouts it already decodes (track rows, artist/album/genre/key/label rows, playlist tree rows (type 7), playlist entry rows (type 8), DeviceSQL strings) — you may copy decoding logic into your module since you cannot export from the parser, but keep it small and say in a comment where each piece came from. The fixture builder `src/test/fixtures/pdb-fixture.ts` (written independently of the parser) builds synthetic images; read it — it tells you the exact page header layout these tests use.
> 
> Design:
> 1. Page size: take `len_page` from the header if it is a plausible power of two (512–65536); otherwise infer it by trying candidate sizes and scoring how many offsets look like page headers. Never throw.
> 2. For every page-sized offset in the file, classify the page from its own header alone: the leading zero bytes, `page_index` equal to offset/len_page, `type`, `next_page`, the sequence/`u3` field, `num_rows_small`/`num_rows_large` (packed), `page_flags` (data vs index pages — the spec explains 0x24/0x34 vs 0x64), free/used sizes consistent with the page size. Pages that fail are counted as unreadable or blank (all zero), not guessed at.
> 3. Decode rows from every valid DATA page via the row index at the end of the page (groups of 16 offsets + a presence bitmask — honour the bitmask: an absent bit is a deleted row). Bound everything by the page.
> 4. Duplicates: the same row id can appear on more than one page (older copies, unlinked pages). Keep the copy from the page with the highest sequence number; record how many rows were superseded. Explain in a comment what is and is not known about that field from the spec.
> 5. Assemble a `RekordboxDatabase` (same types the parser returns: tracks with artist/album/genre/key/label names resolved where their lookup rows survived, and blank otherwise; playlists with orphans promoted to the top level and children sorted by sort order, as the parser now does).
> 6. HISTORY: decode the history playlist tables (types 0x11 history playlists and 0x12 history entries per the spec — verify the numbers and layouts in the .ksy) and return them as playlists under a top-level folder named `HISTORY`, in entry order. If the spec's layout is not clear enough to decode with confidence, do not guess: leave them out and report why.
> 7. `SalvageResult` = { database, pages: { total, valid, blank, unreadable, byType: Record<number, number>, reachedOnlyByScan: number /* valid pages the header's chains do not reach — compute by walking the chains leniently and diffing */ }, rows: { tracks, playlists, playlistEntries, superseded, undecodable }, historyPlaylists: number, pageSize: number, pageSizeInferred: boolean, notes: string[] /* plain-language, for a DJ: e.g. "214 of 220 pages were readable. 31 of them are not linked from the file's index, so the normal reader could not see them." */ }.
> 8. Hostile input: never throw, never hang, never allocate from a length in the file without bounding it by the bytes present; 50 MB of noise must finish in a few seconds; cap rows and string lengths sensibly.
> 9. Be honest in `notes` about the two cases: a TRUNCATED file (pages simply not there — say salvage cannot bring back what was never written) versus DAMAGED IN PLACE (where the scan helps).
> 
> TESTS (use `pdb-fixture.ts` to build images, then damage them): an intact image → same tracks/playlists as `parseRekordboxDatabaseFromFile` on it; header table pointers zeroed → everything still found; one `next_page` link overwritten mid-chain → pages after the break still found, and `reachedOnlyByScan` > 0; file header's first 64 bytes overwritten with 0xFF (page size must be inferred); a page overwritten with noise → only that page's rows lost; a stale duplicate of a track row on a second page with a lower sequence → newest wins, `superseded` = 1; a row with its presence bit cleared is not returned; truncated at 50% → what is present is returned and the note says the rest was never written; all-zero file; 2 MB of noise; an empty array. History tables if you implemented them (build the rows in the test).
> 
> Verify: `npx vitest run`, `npx tsc -p tsconfig.app.json --noEmit`, `npm run lint` — all must pass. Commit EARLY and OFTEN and `git push -u origin wip/pdb-salvage` after each meaningful step — sessions get cut off without warning and unpushed work is lost. Push to no other branch. End every commit message with:
> 
> Final report (short, factual): pushed commit hash, test count, the exported types, what you confirmed from the spec vs inferred (page validity rules, the sequence field, history layouts), and anything left out. Do not claim something works unless you ran it. No real export.pdb is available here — every fixture is synthetic; say so.

> **Brief to an agent — Bigger backups with cues**
>
> You are a senior engineer in a git worktree of `rekordbox-explorer` (React 18 + Vite + TypeScript + Vitest; a browser-only tool for a DJ's rekordbox USB). Read CLAUDE.md first — the "Backups" section is binding, every rule in it has a test, and it lists every place that must be updated when what is written to a drive changes. Start with: `git fetch origin main && git checkout -B wip/bigger-backups origin/main && npm install`.
> 
> YOU OWN: `src/lib/usb/*` (and tests), `src/components/backup/BackupsDialog.tsx` (and test), `src/hooks/useSettings.ts` only if a setting is needed, and the documentation sentences about what a backup contains in `README.md`, `PRIVACY.md`, `SECURITY.md`, `CLAUDE.md` (Backups section only), `memorystate.md` (append a short new numbered section at the end of the §1 series), and the recovery note text. Do NOT touch `LandingScreen.tsx`, `PlaylistSidebar.tsx`, `LibraryView.tsx`, `useRekordbox.ts`, `src/lib/recovery/*`, `src/lib/anlz/*`, `src/types/rekordbox.ts`, `App.tsx` — four other engineers are editing those in parallel.
> 
> WHY: a real user's `export.pdb` went corrupt. Today a backup holds only `export.pdb` and `exportExt.pdb`. A restore therefore brings back the legacy library, but: (a) newer players (large-model-QUAD, XDJ-AZ, OMNIS-DUO, CDJ-3000X) read OneLibrary — `PIONEER/rekordbox/exportLibrary.db` — and never see a restored export.pdb; (b) cue points and beat grids live in `PIONEER/USBANLZ/**/ANLZ0000.DAT|.EXT`, not in export.pdb, and are not backed up at all; (c) the recovery tool does not look inside the backup vaults, so a DJ whose library will not open is not told a good copy is sitting on the same stick.
> 
> BUILD:
> 1. BACK UP ONELIBRARY TOO. Add `exportLibrary.db` and, when present, its `exportLibrary.db-wal` and `-shm` siblings to what a snapshot captures (a WAL holds committed data not yet in the main file — a copy of the .db alone can be an older library; back them up TOGETHER or not at all, and restore them together, deleting a stale live `-wal`/`-shm` on restore only when the snapshot had none, since a leftover WAL would be replayed over the restored database — think this through carefully, write the reasoning in a comment, and test it). Everything the existing rules say still holds: both vaults, every copy re-read and SHA-256 verified, restore verifies first, snapshots current state first, rolls back on a failed read-back, a damaged backup never overwrites a good library, only an allow-listed set of file names can ever be restored (extend the allow-list explicitly; a manifest naming anything else is still refused). Old snapshots that contain only the two .pdb files must remain listable, verifiable and restorable exactly as before (restoring one must NOT delete the live OneLibrary — say in the confirm text that the newer library is not part of that backup and will be left as it is). The auto-backup "has anything changed?" comparison must include the new files.
> 2. BACK UP CUE POINTS AND GRIDS CHEAPLY. Full analysis is too big (~350 KB per track across DAT/EXT/2EX, and everything is stored twice). Capture every `ANLZ0000.DAT` in full (small: path + beat grid + basic cues) and, from each `.EXT`, ONLY the cue sections (PCO2) — packed into ONE archive file per snapshot (e.g. `analysis.zip` via the existing stored-only `src/lib/zip.ts`, each entry at its original path with `.EXT` entries replaced by a small file holding just the extracted PCO2 sections — or a simple documented container of your own; choose, justify in a comment, keep it readable by a future version). Use `src/lib/anlz/` only for reading section boundaries if it exposes them; if it does not expose raw section slicing, write the minimal section walker you need inside `src/lib/usb/` (ANLZ is: `PMAI` header, then sections each with a 4-char tag, u32be header length, u32be total length — bound everything by the bytes present, never throw). This part is OPTIONAL per snapshot: a setting "Include cue points and beat grids" default ON, a progress indication because a big stick has thousands of files, an honest size estimate shown BEFORE it starts, skip-with-a-note when USBANLZ is absent, and it must never make the library backup itself fail — if the analysis pass fails, the snapshot is still valid for the library files and the manifest says analysis was not captured and why. Verified like everything else (hash of the archive in the manifest, read back). This archive is NOT restored onto the drive in this change (restoring thousands of files into USBANLZ is a bigger, riskier write); it exists so recovery can read cues out of it later. Say exactly that in the UI.
> 3. `findLibrariesInVaults(root): Promise<VaultLibrary[]>` exported from `src/lib/usb/backup.ts` (read-only): for each verified snapshot, the files it holds with a way to read each (`getFile(name): Promise<File>`), its date, reason and recorded track/playlist counts, newest first, de-duplicated across the two vaults. The orchestrator will call this from the recovery tool so that "your library will not open" can answer "a verified copy from 3 December is on this drive". Do not edit recovery yourself.
> 4. In `BackupsDialog`: show per snapshot what it contains (legacy library / newer library / cue points for N tracks), and add a clear, non-nagging line recommending "Download as .zip" to keep a copy OFF the stick, because both vaults live on the drive that can fail. Keep the phone-width layout clean (390px, no horizontal scroll).
> 5. Update every sentence that states what is written to a drive or what a backup contains (the places you own, listed above), so nothing the app says is false. Backup format version: bump it and document the manifest change; old versions still read.
> 
> TESTS (the in-memory filesystem `src/test/fixtures/memory-fs.ts` has fault injection — use it): new files captured in both vaults and verified; WAL/SHM handled as a set; old-format snapshot still restores and leaves a live OneLibrary alone; restoring a new snapshot with no WAL removes a stale live WAL (and the pre-restore snapshot captured it first, so it is undoable); allow-list refusal; auto-backup notices a OneLibrary-only change; analysis archive: contains every DAT and only PCO2 from EXT, round-trips, hash verified, absent USBANLZ, a failing read mid-pass leaves a valid library snapshot with the reason recorded, drive full during the archive removes the partial archive only; `findLibrariesInVaults` ordering and de-duplication; a corrupt copy in one vault falls back to the other. All existing backup tests must still pass unchanged unless a rule legitimately changed — if you change an existing assertion, say which and why. Run `npx vitest run`, `npx tsc -p tsconfig.app.json --noEmit`, `npm run lint`, `npm run build`.
> 
> REAL-BROWSER CHECK (mandatory): a previous engineer left a working script that drives backups through a real browser using an Origin Private File System directory in place of the folder picker: <scratchpad>/bk/check.cjs (34 checks). Copy it into your own scratch directory (do not modify the original), change the port to 4611, serve your build with `node scripts/serve-production.cjs "$PWD/dist" "$PWD/vercel.json" 4611` (kill only the PID you started), run with LANG=C.UTF-8, make sure all existing checks still pass, and add checks for: OneLibrary + WAL captured and restored as a set, the analysis archive present and verified, an old-format snapshot still restoring. Look at a phone-width and a desktop screenshot of the dialog.
> 
> Commit EARLY and OFTEN and `git push -u origin wip/bigger-backups` after each meaningful step — sessions get cut off without warning and unpushed work is lost. Push to no other branch. End every commit message with:
> 
> Final report (short, factual): pushed commit hash, test count, browser-check tally, the exact list of files a snapshot now holds and the exact list restore can write, your WAL reasoning in three sentences, every user-facing sentence you changed, any existing test you altered, and anything unverified (no real USB stick or real OneLibrary WAL is available here — say so).

> **Brief to an agent — Build opening screen B**
>
> You are a senior front-end engineer with a designer's eye, in a git worktree of `rekordbox-explorer` (React 18 + Vite + TypeScript + Tailwind 3 + Vitest; a browser-only tool for a DJ's rekordbox USB). Read CLAUDE.md first ("Writing for users", "Important notes", "Crash handling"). Start with: `git fetch origin main && git checkout -B wip/landing-b origin/main && npm install`.
> 
> YOU OWN ONLY: `src/components/LandingScreen.tsx`, a new test file for it, and small new presentational components you create under `src/components/landing/`. Do NOT edit `useRekordbox.ts`, `Index.tsx`, `LibraryView.tsx`, `PlaylistSidebar.tsx`, the dialogs (`RelocateXmlDialog`, `RecoverFromFilesDialog`, `BackupsDialog`, `RecoveryDialog`), `src/lib/*`, `App.tsx`, `index.html` or docs — four other engineers are editing those in parallel. `LandingScreen`'s props must stay exactly as they are (Index.tsx passes them); you may ignore a prop but not add a required one.
> 
> THE JOB: the owner chose direction **B, "Say what you need"** from three mockups. The mockup is at <scratchpad>/mock/index.html (open it, and LOOK at .../mock/option-b.png and .../mock/all-phones.png with the Read tool). Rebuild the real opening screen to match it: rows written the way a DJ would say it, each with one line on what happens, the rare-but-urgent jobs grouped under "If something went wrong", feedback and donations quiet at the bottom. Use the app's real theme tokens (Tailwind classes backed by the CSS variables in `src/index.css`: bg-background, bg-card, border-border, text-foreground, text-muted-foreground, text-primary, bg-primary …) so all four themes (dark, midnight, light/sepia, arctic) work — do not hard-code hex colours. The mockup used dark text on the blue button because white on #00AAFF is ~2.6:1; check what `text-primary-foreground` resolves to in each theme and make sure the primary row/button meets 4.5:1 for its label in every theme (if the token fails, fix it within your component — e.g. a dark foreground class — not by editing index.css, and report it).
> 
> EVERY CURRENT BEHAVIOUR MUST SURVIVE. Read the current `LandingScreen.tsx` line by line first and make a checklist; it encodes hard-won fixes. In particular:
> - Device logic. `picksAreCopied()` from `src/lib/device.ts` (a phone copies every picked file first — picking a whole drive hangs). On such a device: "Open my rekordbox USB" opens the library file alone (`onSelectFile`) and its one-liner says where it is (PIONEER → rekordbox → export.pdb) and that tracks are added to listen; "Just play some files" calls `onBrowseFolder` (which picks a few tracks there); the whole drive (`onSelectFolder`) and whole folder (`onBrowseWholeFolder`) remain as small deliberate links marked slow on phones. On a computer with the File System Access API or a directory input: "Open my rekordbox USB" calls `onSelectFolder`; "Just play some files" calls `onBrowseFolder`; a secondary "library file only" link calls `onSelectFile`. Where the browser has only a directory input (Firefox, desktop Safari — `!isFileSystemAccessSupported() && isDirectoryInputSupported()` and not a phone), the reassurance that the browser's word "upload" does not mean anything leaves the device must appear WITH that row (always visible there is fine; it must not be lost). Where neither exists and it is not a phone, only the file route is offered, with its explanation.
> - The three hidden `<input type=file>` elements (library file with its `accept`, the audio multi-file input with `AUDIO_ACCEPT` and `data-browse-files`, and the `webkitdirectory` input with the attribute spread exactly as now) and the `cancel` event listeners effect — keep them byte-for-byte in behaviour. Automated tests elsewhere find these inputs by `input[webkitdirectory]`, `input[type=file]:not([webkitdirectory]):not([multiple])` and `[data-browse-files]`.
> - The waiting panel (`picking` + `onStopWaiting`): shown instead of the rows while the browser has been asked for files, with its three titles, the phone-specific explanations, and "Stop waiting and choose something else". Keep the wording.
> - Status states: `loading` (spinner + text), `partial` (with `CompatibilityInfo` and Full Scan / Choose Another), `invalid` ("Not a Rekordbox USB" + "Browse and play these files anyway" via `onBrowseCurrentFolder` + choose another), `error` (the message, then the right retry action per device — and this is where "My USB is broken" matters most: when status is `error`, the recovery row must be visually first and prominent, since the message will have told the DJ their library is damaged). `CompatibilityInfo` and `PlayerRow` are exported/used elsewhere — keep the exports.
> - "My USB is broken" row → the existing `<RecoverFromFilesDialog />` (it renders its own trigger button today: look at how `RelocateXmlDialog` and `RecoverFromFilesDialog` render a trigger when closed and a modal when open; you may NOT edit them, so wrap/position their triggers inside your row layout so that the row reads as one thing — if their trigger styling fights the row design, lay the row out as: your icon + title + description, with their trigger rendered as the row's action; report honestly if the result is a compromise and what small prop (e.g. `trigger` render prop) you would add to those dialogs to make it clean). "I moved my music" row → `<RelocateXmlDialog />`. When a library will not open and `rootHandle` is set, the `<BackupsDialog …>` entry that exists today must still be offered exactly as it is wired now.
> - Feedback link (GitHub issues/new/choose, `target=_blank rel="noopener noreferrer"`), `<DonateSection />`, the logo (`HardDrive` icon in the disc today; the real mark is `public/favicon.svg` — use `<img src="/favicon.svg" …>` with proper alt if it looks better; never a remote URL).
> 
> QUALITY BAR:
> - Sentence case everywhere. No emoji, no exclamation marks, no "simply". Each row: a title of 2–5 words in the DJ's voice, one description line of at most ~70 characters that says what happens when it is tapped. Rows are real `<button>`s (or contain one clear button), at least 56px tall with a ≥44px target, with a visible focus ring, hover state, and a chevron or action label. The whole thing is keyboard-operable in a sensible order.
> - 320px and 390px: no horizontal scroll, nothing clipped, the first two rows visible without scrolling on a 390×844 screen. 1280px: intentional — a centred column of comfortable width (about 520–560px), not a stretched phone.
> - Do not show two primary-blue buttons at once. One primary row (the daily job), the rest quiet.
> - Respect `prefers-reduced-motion`.
> 
> TESTS (new file, using `src/test/render.tsx` — this branch has no @testing-library): on a desktop-like environment each row calls the right prop; with `matchMedia('(pointer: coarse)')` mocked true and no `showDirectoryPicker` the first row calls `onSelectFile` and "Just play some files" calls `onBrowseFolder`, and the whole-drive link calls `onSelectFolder`; the waiting panel replaces the rows and its button calls `onStopWaiting`; `error` status shows the message and the recovery entry; `invalid` shows "Browse and play these files anyway"; the three hidden inputs are present with the selectors above; the "upload" reassurance appears in the directory-input-only case. Existing tests must pass: `npx vitest run`, `npx tsc -p tsconfig.app.json --noEmit`, `npm run lint`, `npm run build`.
> 
> REAL-BROWSER CHECK (mandatory): serve your build with `node scripts/serve-production.cjs "$PWD/dist" "$PWD/vercel.json" 4633` (kill only the PID you started). Playwright is at /opt/node-tools/node_modules/playwright. Run with LANG=C.UTF-8. Do NOT take `fullPage` screenshots in a mobile profile before interacting (it disturbs touch emulation). Existing end-to-end scripts in <scratchpad>/ — `phone.cjs`, `journey.cjs`, `browse.cjs`, `player.cjs` — drive the CURRENT screen by button names ("Open my library", "Play some tracks", "Open the whole USB anyway", "Browse and play any music folder", "Browse and play these files anyway", "Stop waiting and choose something else", /Recover/). Copy them to your own scratch dir, point them at port 4633, update the button names to your new labels, and make all of them pass — they are the proof that the phone flow, the damaged-library journey, folder browsing and playback still work. Then take screenshots at 320, 390 and 1280 wide in the default theme, and at 390 in each of the other three themes (themes are a class or data attribute on the root set from settings in localStorage — read `src/hooks/useSettings.ts` to see how to force one), plus the waiting panel and the `error` state. LOOK at every screenshot with the Read tool and fix what is wrong before finishing. In your report list the new label for each old one, so the orchestrator can update the other scripts and the docs.
> 
> Commit EARLY and OFTEN and `git push -u origin wip/landing-b` after each meaningful step — sessions get cut off without warning and unpushed work is lost. Push to no other branch. End every commit message with:
> 
> Final report (short, factual): pushed commit hash, test count, old→new label table, which end-to-end scripts pass, contrast ratios you measured for the primary row in each theme, screenshot paths, any compromise you had to make because you could not edit the dialogs, and anything unverified.

**Orchestrator:** Seven agents are now working in parallel, each on its own branch and port so they can't collide:

| Agent | Building |
|---|---|
| mid-model | Cue points, loops and beat grids in every recovery XML, and reading cues from Engine |
| mid-model | Rebuild from `Contents` + `USBANLZ` → rekordbox XML |
| mid-model | Page-scan salvage of a damaged `export.pdb`, including history set lists |
| mid-model | Bigger backups: OneLibrary, cue points, and a way for recovery to find backups on the stick |
| large-model | Opening screen B |
| mid-model | Audio-tag reader (still finishing) |
| mid-model | Independent tester (still hunting) |

I'll merge each one as it lands, wire the new pieces into the screens, rerun the full browser regression under production headers, and deploy. I'll report when that's done or if something needs your call.

Two things I can't do from here: test on your actual iPhone, or see LOS02. When the rebuild route ships, it will need the stick opened in Chrome or Edge on a computer — any computer, it doesn't need rekordbox installed to produce the XML.

## Owner — 2026-12-05 08:11 UTC

Continue and push and deploy when done

**Orchestrator:** All seven are still working (three have pushed early progress, none has finished). I'll merge and deploy as each completes — nothing to push yet beyond what's already live.

> **Agent reported back — Agent "Cues in recovery XML" finished**
>
> Cue, loop and grid output is written, and Engine cues are read, but none of it has been checked against rekordbox or a real Engine library. Pushed to `wip/xml-cues` at `b436315`.
> 
> `npx vitest run` passes (392 tests in 39 files, 43 of them new). `tsc -p tsconfig.app.json --noEmit`, `npm run lint` and `npm run build` all pass.
> 
> ## Needs wiring by whoever owns `index.ts`
> I could not touch `index.ts`, so nothing calls the new code yet.
> - **Engine cues:** `readEngineLibrary` stays synchronous and unchanged, so its caller still compiles. The cue-aware version is a new async sibling, `readEngineLibraryWithCues(image)`, which adds `cueWarnings?: string[]`. `index.ts` has to switch to it.
> - **Cue report:** `toRekordboxXml` still returns a string. A sibling, `toRekordboxXmlWithReport`, returns `{xml, report}` with `marksWritten`, `loopsWritten`, `gridsWritten`, `tempoPointsWritten`, `dropped` and `clamped`.
> 
> ## What was done
> - **`xml.ts`:**
>   - Writes `TEMPO` and `POSITION_MARK` children, with the compression helper `compressBeatGrid` exported. A track with children is written as an open/close pair. A track without cues is byte-identical to before.
>   - Fixed the header comment that claimed rekordbox reuses the drive's analysis after an XML import. It now says that is unverified, and that nothing in the XML points at those files.
> - **`engine-blobs.ts` (new):** the pure decoders, with the source cited beside each offset.
> - **`engine.ts`:** adds `readEngineLibraryWithCues`. A malformed blob, a missing `DecompressionStream` or a missing `PerformanceData` table only costs cues, with a warning. `node:zlib` is used in tests only; `DecompressionStream` works under vitest/jsdom.
> - **Tests:** the new XML tests are in `xml-cues.test.ts` rather than `xml.test.ts`, whose 11 existing tests are untouched. Engine tests are in `engine-blobs.test.ts` and `engine-cues.test.ts`. The Engine integration tests replace the SQLite walker with a fake table, because the existing fixture has no `PerformanceData`.
> 
> ## XML emitted for one track
> This is exactly what the tests assert, with the surrounding `TRACK` attributes omitted.
> ```
> &lt;TRACK ...&gt;
>   &lt;TEMPO Inizio="0.232" Bpm="172.00" Metro="4/4" Battito="1"/&gt;
>   &lt;POSITION_MARK Name="" Type="0" Start="0.232" Num="-1"/&gt;
>   &lt;POSITION_MARK Name="Drop" Type="0" Start="31.761" Num="0" Red="255" Green="55" Blue="111"/&gt;
>   &lt;POSITION_MARK Name="" Type="4" Start="64.000" End="72.000" Num="-1"/&gt;
> &lt;/TRACK&gt;
> ```
> 
> ## What the sources confirm
> - **XML spec:**
>   - The format list at cdn.rekordbox.com is a compressed PDF that I could not read.
>   - I took the attribute definitions from pyrekordbox, https://pyrekordbox.readthedocs.io/en/latest/formats/xml.html. Type 0 is a cue and 4 is a loop. Num is -1 for a memory cue, and hot cues A, B, C are 0, 1, 2.
>   - The only documented example is `&lt;TEMPO Inizio="0.232" Bpm="172.00" Metro="4/4" Battito="1"/&gt;` plus a memory cue.
> - **Hot cues above C:** Num 3 appears in a real export quoted at https://community.enginedj.com/t/rekordbox-import-hotcue-offset/46395/. Nothing confirms Num above 3. I emit 0–7 on the assumption that rekordbox has eight slots, and drop and count anything higher.
> - **Colours:** that same post shows `Red`/`Green`/`Blue` on Type 0 hot cues Num 0–3, and none on the memory cue. I emit them only on hot cues that have `rgb`. The official docs do not mention them.
> - **Engine blobs:** these come from the Mixxx wiki (https://github.com/mixxxdj/mixxx/wiki/Engine%20library%20format) and libdjinterop's `src/djinterop/engine/v2/*_blob.cpp` (https://github.com/xsco/libdjinterop).
>   - `quickCues`, `beatData` and `trackData` are compressed with a 4-byte big-endian length prefix.
>   - `loops` are uncompressed.
>   - The `quickCues` doubles are big-endian per libdjinterop; the Mixxx wiki does not say.
>   - The `loops` doubles and the beat markers are little-endian.
> 
> ## Left out or inferred
> - **Grid bar position:** I decode `beatData`, but beat index 0 as beat 1 of the bar is my inference. If a grid lands a beat off the bar line in rekordbox, that is why.
> - **Main cue:** the Engine main cue is not mapped, because no source says what it should become.
> - **Loops:** Engine loops come back as memory loops.
> - **Clamping:** a cue more than 1 second past the track length is dropped, because `TotalTime` is whole seconds. A loop end past that is clamped, and an inverted loop becomes a plain cue.
> - **Engine tests:** they use blobs built from the two source descriptions, so they prove the decoders agree with those descriptions and nothing more.

**Orchestrator:** Three more finished (cue XML, tag reader, page-scan salvage). Merging them and wiring salvage into the recovery tool now.

*(the owner interrupted here)*

> **Agent reported back — Agent "Rebuild library from Contents" finished**
>
> The rebuild scanner and its dialog are pushed to `wip/rebuild-from-contents` at **613f583**. The scanner and dialog work, but the downloaded XML carries no cues or beat grid yet, because `toRekordboxXml` on `main` doesn't write them.
> 
> **Checks**
> - **Tests:** the full suite is 464 tests, all passing. That count includes the merged `src/lib/tags` suites. 13 of them are in `rebuild.test.ts` and 3 in `RebuildFromDriveDialog.test.tsx`.
> - **Other checks:** `tsc -p tsconfig.app.json --noEmit`, `npm run lint` and `npm run build` all ran clean.
> - **Files changed:** I only added new files. The files I added are:
>   - `src/lib/recovery/rebuild.ts`
>   - `src/lib/recovery/rebuild-tags.ts`
>   - `src/components/RebuildFromDriveDialog.tsx`
>   - the two test files
> 
> **Tag reader**
> `origin/wip/audio-tags` appeared on the remote partway through, so I merged it and the real `readTags` is wired in. `src/lib/recovery/rebuild-tags.ts` is the single place it is chosen. I also ran the real reader on an ffmpeg-tagged mp3 and it returned the right title, artist and album. The tests inject a stub reader.
> 
> **Exported API**
> - **From `rebuild.ts`:**
>   - `scanDrive(root, { readTags, onProgress?, signal? })` returns `{ tracks, report }`. On abort it rejects with an `AbortError` after the running work has stopped.
>   - `playlistsFromFolders(tracks)`, `normalisePath`, `gridToTempos`, `cuesToTrackCues`
>   - The types `RebuildReport`, `ScanProgress`, `ScanResult`, `TagReader` and `TagInfo`
> - **From `rebuild-tags.ts`:** `defaultTagReader`.
> - **Dialog:** `&lt;RebuildFromDriveDialog root={FileSystemDirectoryHandle | null} /&gt;`. It also takes an optional `readTags` prop that overrides the default.
> - **Mounted as a button:** the dialog renders its own trigger. On a phone the trigger is icon-only, because its label is `hidden sm:inline`.
> 
> **Browser check**
> I ran this in Playwright with `LANG=C.UTF-8` through a dev-only harness page that I did not commit. It used the real directory input and `createVirtualRoot`, at 1280px and 390px.
> - **Stick:** three mp3s made with ffmpeg, two tagged and one untagged, plus an `._` AppleDouble file and two synthetic ANLZ files. One ANLZ file stored its path in NFD and upper case, and the other pointed at music not on the drive.
> - **Matching:** the NFD/upper-case path matched its audio file. The AppleDouble file was skipped. The orphan analysis folder was reported.
> - **Report:** it said 4 cues on 1 track and a beat grid on 1 track. It also said 1 track had no usable tag and 2 files had no analysis.
> - **Download:** the XML parses and lists the tag titles ("Sorry", "Hold Up") with `Beyoncé` percent-encoded in the Location. The BPM came from the grid for the track with no BPM tag. The one-playlist-per-folder option produced the Artist folder and Album playlist.
> - **Layout:** there was no horizontal overflow and no console errors. I looked at both screenshots.
> 
> **Unverified**
> - **Cues and grid in the XML:** the downloaded XML has no cue or beat-grid elements, because `xml.ts` on `main` doesn't write them. `origin/wip/xml-cues` did not exist when I looked. `Track.cues` and `Track.beatGrid` are filled correctly, which the unit tests confirm.
> - **Real tags in the browser:** the real `readTags` has not run through the dialog in a browser. The browser check used a small ID3 reader in the harness, and the real reader was checked only in vitest on one mp3.
> - **Real exports:** there is no real rekordbox export with cues to test against. Matching and parsing were exercised only with synthetic ANLZ files and ffmpeg-made audio.
> - **Production CSP:** I did not run the dialog under the production CSP server.
> - **Other formats:** only mp3 was driven through the real scanner. AIFF, FLAC and the rest depend on `src/lib/tags`.
> - **Failed-read notice:** the "files that could not be read" line in the dialog has no browser or dialog test. Only the scanner's `failedReads` list is tested.
> 
> **Behaviours to know**
> - The beat grid is stored as the points where the tempo changes, not one entry per beat.
> - `.2EX` files are skipped on purpose.
> - The scanner never reads `.DAT` or `.EXT` files over 4 MB.
> - A "guessed" name counts any track whose title, artist or album came from file or folder names, so one with a tag title but no tag artist is also counted.

*(the owner interrupted here)*

## Owner — 2026-12-05 08:15 UTC

I also want to include Backups cover export.pdb and exportExt.pdb only include  OneLibrary and consider this for record Methods as well

> **Brief to an agent — OneLibrary in backups, finish**
>
> You are a senior engineer in a git worktree of `rekordbox-explorer` (React 18 + Vite + TypeScript + Vitest; a browser-only tool for a DJ's rekordbox USB). Read CLAUDE.md first — the "Backups" section is binding: every rule in it has a test, and it lists every place that must be updated when what is written to a drive changes.
> 
> A previous engineer started this task and was cut off. Their unfinished, UNREVIEWED work is one commit on `origin/wip/bigger-backups` (touches `src/lib/usb/backup.ts`, adds `src/lib/usb/analysis.ts`). Start with: `git fetch origin && git checkout -B wip/backups-onelibrary origin/main && npm install`, then READ their diff (`git diff origin/main origin/wip/bigger-backups`) and decide what to reuse — cherry-pick it only if it is sound; do not trust it, it was never run to completion.
> 
> THE OWNER'S REQUEST, in their words: backups currently "cover export.pdb and exportExt.pdb only — include OneLibrary, and consider this for recovery methods as well."
> 
> YOU OWN: `src/lib/usb/*` (and tests), `src/components/backup/BackupsDialog.tsx` (and test), and the sentences about what a backup contains / what is written to a drive in `README.md`, `PRIVACY.md`, `SECURITY.md`, `CLAUDE.md` (Backups section only), `src/lib/usb/recovery-note.ts`, plus a short new numbered section appended to the §1 series of `memorystate.md`. Do NOT touch `LandingScreen.tsx`, `PlaylistSidebar.tsx`, `LibraryView.tsx`, `useRekordbox.ts`, `src/lib/recovery/*`, `src/lib/anlz/*`, `src/types/rekordbox.ts`, `App.tsx` — someone else is editing those right now.
> 
> BUILD, in this order, finishing each properly before the next:
> 
> 1. ONELIBRARY IN EVERY SNAPSHOT. Add `PIONEER/rekordbox/exportLibrary.db` and, when present, its `exportLibrary.db-wal` and `exportLibrary.db-shm` to what a snapshot captures. A WAL holds committed data that is not yet in the main file, so the .db alone can be an older library: capture them as a SET, verify them as a set, restore them as a set. On restore of a snapshot that holds OneLibrary: write the snapshot's files, and if the snapshot had NO -wal/-shm, remove a stale live -wal/-shm (a leftover WAL would be replayed over the restored database) — only after the pre-restore snapshot has captured them, so the restore is undoable. Write this reasoning as a comment and test each branch. Everything in CLAUDE.md's Backups rules still holds: both vaults; every copy re-read and SHA-256 verified; restore verifies the chosen snapshot first, snapshots the current state first (cancel if that fails), reads back after writing and rolls back from the pre-restore snapshot on any failure; a damaged backup never overwrites a good library; only an explicit allow-list of file names can ever be restored (extend it; a manifest naming anything else is still refused; snapshot names that are paths are still refused). OLD snapshots holding only the two .pdb files must list, verify and restore exactly as before, and restoring one must leave a live OneLibrary untouched — the confirm text must say the newer library is not in that backup and will be left as it is. The automatic-backup "has anything changed since a verified snapshot?" comparison (`src/lib/usb/auto-backup.ts`) must include the new files, so a change to OneLibrary alone produces a new snapshot. A drive that has ONLY OneLibrary (no export.pdb — a normal modern export) must be backup-able; check what the code does today when export.pdb is absent and make that case work. Bump the backup format version and document the manifest change; older versions still read.
> 
> 2. `findLibrariesInVaults(root): Promise<VaultLibrary[]>`, exported from `src/lib/usb/backup.ts`, read-only: for each snapshot that verifies in at least one vault, newest first, de-duplicated across the two vaults: `{ id, createdAt, reason, trackCount?, playlistCount?, files: string[], getFile(name): Promise<File | null> }` — `getFile` returns the copy from whichever vault verifies. It must work on a read-only handle too (a `virtual-fs.ts` root on Firefox/Safari can READ the vaults even though it cannot write), so it must not call anything that needs write permission. The orchestrator will use this so that "your library will not open" can answer "a verified copy from 3 December is on this drive" — do not edit recovery yourself.
> 
> 3. THE BACKUPS WINDOW. Per snapshot show what it holds in plain words ("Library for older players" / "Library for newer players (OneLibrary)"). Add one calm line recommending "Download as .zip" to keep a copy off the stick, because both vaults are on the drive that can fail; the zip must include the OneLibrary files. Phone width 390px: no horizontal scroll.
> 
> 4. TRUTH. Update every sentence you own that states what a backup contains or what a restore writes, so nothing the app or its documents say is false. The recovery note written to the drive root must say it too.
> 
> DO NOT build the cue-point/analysis archive from the earlier brief (`analysis.ts`) — it is out of scope for this pass; leave it out of your branch and say so.
> 
> TESTS (the in-memory filesystem `src/test/fixtures/memory-fs.ts` has fault injection — use it): OneLibrary captured in both vaults and verified; WAL/SHM as a set (present, absent, and present-on-drive-but-absent-in-snapshot on restore); OneLibrary-only drive; old-format snapshot restores and leaves a live OneLibrary alone; allow-list refusal; auto-backup notices a OneLibrary-only change and does not churn when nothing changed; a failed write mid-restore of the OneLibrary set rolls everything back, .pdb files included; `findLibrariesInVaults` ordering, de-duplication, corrupt copy in one vault falling back to the other, and working on a handle without write methods. All existing backup tests must still pass; if you change an existing assertion, say which and why. Run `npx vitest run`, `npx tsc -p tsconfig.app.json --noEmit`, `npm run lint`, `npm run build`.
> 
> REAL-BROWSER CHECK (mandatory): a working script drives backups through a real browser using an Origin Private File System directory in place of the folder picker: <scratchpad>/bk/check.cjs (34 checks). Copy it into your own scratch directory (do not modify the original), change the port to 4611, serve your build with `node scripts/serve-production.cjs "$PWD/dist" "$PWD/vercel.json" 4611` (kill only the PID you started), run with LANG=C.UTF-8 LC_ALL=C.UTF-8, keep every existing check passing, and add checks for: OneLibrary + WAL captured in both vaults with matching hashes; restore brings back the set and removes a stale WAL; an old-format snapshot still restores. Look at a phone-width and a desktop screenshot of the window.
> 
> Commit EARLY and OFTEN and `git push -u origin wip/backups-onelibrary` after each meaningful step — sessions get cut off without warning and unpushed work is lost (it happened to the engineer before you). Push to no other branch. End every commit message with:
> 
> Final report (short, factual): pushed commit hash, test count, browser-check tally, the exact list of files a snapshot now holds and the exact list a restore can write or delete, the WAL reasoning in three sentences, every user-facing sentence you changed, any existing test you altered, what you reused from the earlier engineer's commit, and anything unverified (no real USB stick or real OneLibrary WAL is available here — say so).

