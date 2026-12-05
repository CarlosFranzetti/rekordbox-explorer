# Rekordbox Explorer — Technical Reference

> **Branch note.** This describes the architecture of the **editor** release, which lives
> on **`for-later`** — with `main` differences marked. `main` is the stable viewer:
> `src/lib/rekordbox-parser.ts` plus the components, with no `lib/pdb/` (the playlist writer),
> `lib/export/`, `commit.ts` or device registry — but **with** the backup half of `lib/usb/`
> (`fs`, `backup`, `auto-backup`, `recovery-note`) and, since 2026-12-05, a much larger
> `lib/recovery/`, plus `lib/anlz/`, `lib/tags/`, `lib/device.ts` and `lib/library-damage.ts`
> that **`for-later` does not have**. See `memorystate.md` for why, and `roadmap.md` P2 for
> what must be ported.

How it is built and why. Format details live in `research_playlistHelp.md`.

---

## 1. Stack

React 18 · Vite 7 (SWC) · TypeScript · Tailwind 3 · shadcn/ui (Radix) · Vitest.
No backend, no state library, no data-fetching library — there is no network to fetch from.

## 2. Layering

```
                     ┌─────────────────────────────────────┐
  components/        │ LibraryView · PlaylistEditor        │  React, no binary logic
                     │ BackupsDialog · DevicesDialog       │
                     │ PlayerBar · RecoveryDialog          │
                     └───────────────┬─────────────────────┘
                                     │
  hooks/             │ useRekordbox · usePlaylistEditor · useAudition · useSettings │  state
                                     │
                     ┌───────────────┴─────────────────────┐
  lib/usb/           │ commit · backup · fs · recovery-note │  drive I/O, orchestration
  lib/recovery/      │ assess · engine · xml · pdb-salvage  │  read-only triage
                     │ from-files · rebuild  (main)         │
                     └───────────────┬─────────────────────┘
                                     │
  lib/pdb/           │ playlists · structure · devicesql    │  pure binary codec
  lib/audio/         │ formats · aiff · wav                 │  pure binary codec
  lib/anlz/ · tags/  │ analysis files · audio tags (main)   │  pure readers, header-only
  lib/               │ playlist-draft · export/ · zip       │  pure logic
```

**The rule:** everything below `hooks/` is pure or I/O-only and unit tested. No React
imports below `hooks/`. No `DataView` above `lib/`.

## 3. Module map

| File | Responsibility |
|---|---|
| `lib/pdb/devicesql.ts` | DeviceSQL string encode/decode. Honours `DataView.byteOffset`. |
| `lib/pdb/structure.ts` | File header, table pointers, page headers, row index, chain walking. Bounds and cycle guards. |
| `lib/pdb/playlists.ts` | Playlist row codecs + the additive writer + `verifyWrittenPlaylists`. |
| `lib/rekordbox-parser.ts` | Row layouts → `Track` / `Playlist`. Drive discovery. Formatters. |
| `lib/playlist-draft.ts` | Pure immutable edit model. Every op returns a new draft. |
| `lib/usb/fs.ts` | File System Access wrappers, permissions, SHA-256, safe filenames, downloads. |
| `lib/usb/backup.ts` | Dual-vault snapshots, verification, rotation, restore. |
| `lib/usb/commit.ts` | The 8-step write pipeline with automatic rollback. |
| `lib/usb/recovery-note.ts` | `WHATTODOIFTHISWENTTOSHIT.txt` generator. |
| `lib/device-registry.ts` | IndexedDB index of drives, cross-drive search, advice. |
| `lib/export/exporters.ts` | CSV / M3U8 / TXT / JSON / rekordbox XML. Pure strings. |
| `lib/pdf-export.ts` | PDF (lazy-loaded jsPDF) and print. |
| `lib/usb/analysis.ts` | Cue archive: walks `PIONEER/USBANLZ`, keeps `.DAT` whole and `.EXT` as `PCO2` only, stored-only ZIP at original paths, 128 MB cap, never throws. |
| `hooks/useMediaSession.ts` | Media Session API: metadata, transport and seek handlers, position state. Feature-tested; handlers in a ref. |
| `lib/zip.ts` | Store-only ZIP writer for backup archives. |
| `lib/audio/formats.ts` | Runtime codec probe → `native` \| `decode` \| `unsupported`. Cached per extension. |
| `lib/audio/aiff.ts` · `wav.ts` | Hand-written PCM decoders. No audio dependency in the tree. |
| `lib/recovery/{assess,engine,xml}.ts` | Damaged-drive triage, Engine DJ reader, XML emitter. Read-only. `assess.ts` measures a PDB against the last page a table uses (`max(last_page)+1`), **not** `next_unused_page`. |
| `lib/recovery/engine-blobs.ts` (`main`) | Decoders for Engine `PerformanceData` blobs: quick cues, loops, beat data, track data (Qt-compressed). Bounded; throws only `BlobError`. |
| `lib/recovery/pdb-salvage.ts` (`main`) | Reads `export.pdb` by scanning every page, ignoring the file's index. Also HISTORY set lists (types 11/12). Never throws. |
| `lib/recovery/from-files.ts` (`main`) | Places individually picked files at drive paths inside a `virtual-fs` root so recovery runs on a phone. |
| `lib/recovery/rebuild.ts` · `rebuild-tags.ts` (`main`) | Joins audio tags with `USBANLZ` analysis into a collection with cues and grids; optional folder-per-album playlists. |
| `lib/recovery/attach-analysis.ts` · `anlz-files.ts` (`main`) | Reads `PIONEER/USBANLZ` and attaches cues and grids to a recovered library by audio path (`attachAnalysis`); `anlz-files.ts` is the walk/read/match code shared with `rebuild.ts`. Never throws; library returns unchanged on error. |
| `lib/recovery/index.ts` | `attemptRecovery`: legacy, OneLibrary, Engine and `kind: 'backup'` sources; page-scan salvage via `applySalvage`; ranks and emits XML. |
| `lib/anlz/` (`main`) | `parseAnlz`, `mergeAnlz` for `ANLZ0000.DAT/.EXT/.2EX`. See its README for what is read and what is not. |
| `lib/tags/` (`main`) | `readTags(blob)` for MP3, AIFF, WAV, FLAC, M4A, Ogg. Reads headers only (`bytesRead`), via `FileReader`. |
| `lib/device.ts` (`main`) | `picksAreCopied()` — touch device with no folder picker (an iPhone copies every picked file first). |
| `lib/library-damage.ts` (`main`) | `describeLibraryDamage(file, trackCount)` — turns an `assessPdb` result into what a DJ is told after a load. |
| `lib/shortcuts.ts` (`main`) | The shortcut table (`SHORTCUTS`, `LIST_KEYS`), pure `actionFor(key event)` and `shouldIgnore(target, action)`, display helpers. One table feeds the handler and the help sheet. |
| `hooks/usePlayerShortcuts.ts` (`main`) | One `window` keydown listener, handlers held in a ref; steps aside for `defaultPrevented`, IME composition and any open `aria-modal` dialog. Wired in `LibraryView`. |
| `components/ShortcutsHelp.tsx` · `components/ui/modal.tsx` (`main`) | The `?` sheet; and the shared dialog shell (role, focus trap, Escape, `inert` background, focus returns to the opener). |
| `lib/usb/library-health.ts` (`main`) | The one judge of a library: `judgeLibrary`, `doubtAbout`, `compareForRestore`, `snapshotVerdict`. Recorded as `health` in `backup.json`; drives rotation, the ceiling refusal and restore refusal. |
| `lib/virtual-fs.ts` (`main`) | Read-only directory handle over a `FileList`; what lets recovery and the browser run on Firefox, Safari and picked files. |

## 4. The write pipeline

`commitPlaylists()` in `lib/usb/commit.ts`. Each step reports progress so the UI shows a
live checklist rather than a spinner.

| # | Step | Failure behaviour |
|---|---|---|
| 1 | `permission` | Abort. Nothing touched. |
| 2 | `read` | Abort. |
| 3 | `backup` — both vaults, SHA-256 verified | **Hard gate.** Abort if no vault verifies. |
| 4 | `build` — additive image in memory | Abort. Drive untouched. |
| 5 | `verify-image` — re-parse the in-memory buffer | Abort. Drive untouched. |
| 6 | `write` | **Roll back** from step 3's backup. |
| 7 | `verify-drive` — re-read, compare SHA-256, re-parse | **Roll back.** |
| 8 | `finalise` — refresh the recovery note | Non-fatal. |

Rollback is best-effort and never throws; if it also fails, the message names the backup ID
and points at the on-drive `.txt`.

## 5. Backup vault layout

```
<USB>/
  WHATTODOIFTHISWENTTOSHIT.txt
  RBXPLORER_BACKUPS/                          ← vault 1 (root)
    manifest.json                             ← human-readable, never trusted
    2026-08-05T00-30-12-345Z_pre-write/
      export.pdb
      exportExt.pdb
      exportLibrary.db                        ← `main`, format version 2, when the drive has it,
      exportLibrary.db-wal / -shm             ←   with its `-wal`/`-shm`: a set, never separately
      backup.json                             ← self-describing: sizes + SHA-256
      analysis.zip                            ← optional (`backupCues`): ANLZ .DAT whole, .EXT cut to PCO2;
                                              ←   recorded as `analysis`, NOT in `files`, never restored
  PIONEER/rekordbox/
    export.pdb                                ← the live library
    RBXPLORER_SAFETY/                         ← vault 2 (different tree)
      …same snapshots…
```

The optional `analysis.zip` is verified (re-read, hashed) like any copy, but it is recorded under
`analysis` in `backup.json`, deliberately not in `files`, so restore (which only walks the
allow-list) cannot write it. Its failure is recorded and shown and never fails the library backup;
recovery reads it only when the drive's own analysis files gave no cues or grids.

Four rules this layout encodes:

1. **Two vaults in two trees.** Deleting one folder cannot take the history with it.
2. **Nothing is trusted until read back.** Every copy is re-read and hashed against source.
3. **The manifest is a convenience, never a dependency.** Listing scans directories; each
   snapshot self-describes. A lost `manifest.json` costs nothing.
4. **Rotation deletes only after a new snapshot verifies**, and never the one just created.

Snapshot IDs carry milliseconds plus a collision suffix — two backups in the same second
(manual immediately followed by pre-write) must not collide. This was a real bug the tests
caught.

## 6. Safety invariants

These are enforced by tests, not by convention:

1. **A write only ever appends.** Verified by diffing the entire original region and
   asserting every changed byte is a file-header field, a table pointer, or a chain-graft
   `next_page` — `playlists.test.ts`, *"preserves every original byte and only appends"*.
2. **No write without a verified backup.** `commit.test.ts`, *"aborts before writing when
   the backup cannot be verified"*.
3. **A failed write rolls back.** `commit.test.ts`, *"rolls back automatically when the
   drive fails verification after writing"*.
4. **A restore is undoable.** `backup.test.ts`, *"the pre-restore snapshot can itself be
   restored"*.
5. **A damaged copy never overwrites a good library.** `backup.test.ts`, *"aborts without
   touching the database when the source fails its checksum"*.
6. **Malformed input never hangs or throws out of the parser.** Cycle guards, bounds
   checks, per-row try/catch.

## 6a. Audio playback

Two engines behind one state hook (`useAudition`), with one volume level for both:

| Route | When | How |
|---|---|---|
| `<audio>` | The browser decodes the format | Object URL from the `File`; native transport |
| Web Audio | It does not | Decode to `AudioBuffer`, play through an `AudioBufferSourceNode` |

`formats.ts` decides which, by **probing at runtime** rather than matching an extension
list. Which formats a browser refuses depends on the build — Chrome ships AAC, a
codec-less Chromium does not, and both return `""` from `canPlayType` — so a static list
is wrong on somebody's machine and the failure mode is silence.

The decoders exist because Chrome cannot play AIFF by either route, and Chrome is the
only browser with the File System Access API this app needs. Two implementation notes
that are easy to get backwards: **8-bit AIFF is signed, 8-bit WAV is unsigned**, and both
decoders clamp to the bytes present rather than the length the chunk header declares —
a file rescued off a failing drive still claims its original size.

**Volume.** Native playback sets `audio.volume`; decoded audio goes through a `GainNode` (one per
`AudioContext`) in front of the destination, ramped with `setTargetAtTime`. If `createGain` is absent
the output is the destination, at full level. The level (and mute) is `localStorage` key
`rekordbox-volume`. The slider is hidden below `sm`: phones have hardware buttons.

A buffer source cannot be paused, so position is tracked with `startedAt`/`offset` and a
new node is created on resume. ALAC is the one rekordbox format nothing here can play; it
is reported by name, with the note that the track still plays on a CDJ.

## 7. Testing

`npm test`. On `main`, 695 tests in 60 files (b0.9, 2026-12-05 evening, from the session brief; run it
rather than trust this number). Earlier that day it was 579 in 53 files, and one run in four had one
failing test that did not reproduce; not identified. `for-later` was last recorded at 276 and was not
re-run on 2026-12-05. No network, no real drive. **`npm run build` type-checks the test files as
well (`tsc -b` over `src`)**, and vitest does not: a type error in a test passes `npm test` and
fails the build.

Three kinds of fixture do the heavy lifting:

- **`src/test/fixtures/real/`** (`main`) — an `export.pdb` and `exportExt.pdb` **written by
  rekordbox itself** (pyrekordbox's MIT test data; six tracks). The only fixture this project did
  not generate. It exposed the `next_unused_page` bug (`memorystate.md` §1v). **Do not edit it;
  copy the bytes and damage the copy**, as `src/lib/real-export.test.ts` does. Small, healthy,
  never damaged — it does not answer the alignment suspects of `memorystate.md` §2.

- **`src/test/fixtures/pdb-fixture.ts`** builds synthetic `.pdb` images. Written
  *independently* of the writer — it packs rows tightly where the writer 4-byte-aligns them
  — so round-trip tests cross-check two implementations rather than confirming the writer
  agrees with itself.
- **`src/test/fixtures/memory-fs.ts`** is an in-memory File System Access API with **fault
  injection**: `failWritesMatching`, `corruptWritesMatching`, `failMkdirMatching`, plus (on
  `main`) the path-matched variants, `quotaBytes` (drive full), and `unplugged` /
  `unplugAfterWrites` (stick pulled mid-backup). This is
  what makes "what happens when the drive starts failing mid-write" a unit test instead of
  a hope.

| Suite | Covers |
|---|---|
| `pdb/devicesql.test.ts` | All three encodings, surrogate pairs, bounds, nonzero `byteOffset` |
| `pdb/playlists.test.ts` | Read, write, byte-preservation, multi-page, validation, cycles |
| `rekordbox-parser.test.ts` | Row layouts, near/far name offsets, presence bitmap, malformed input |
| `playlist-draft.test.ts` | Every edit operation, immutability, diffing |
| `usb/backup.test.ts` | Dual vaults, verification, rotation, restore, corruption; on `main` also drive full, drive unplugged, rollback after a failed restore, damaged backup refused, nothing deleted outside the vaults |
| `usb/auto-backup.test.ts` (`main`) | Identical library → no new snapshot; changed → exactly one; failure → a value, never a throw; no rotation on doubt; permission and read-only skips |
| `components/backup/BackupsDialog.test.tsx` (`main`) | "Cannot write here" states (virtual root, no drive), first-run offer, confirm-before-restore text, damaged backup refused, unplugged drive, delete confirm |
| `hooks/useRekordbox.autobackup.test.tsx` (`main`) | The picker is `read` unless auto-backup is on, snapshot only after the library loaded, a failing backup leaves the library loaded |
| `hooks/useSettings.test.tsx` · `zip.test.ts` (`main`) | Auto-backup defaults OFF and survives reload; limit clamped; ZIP stores files verbatim |
| `usb/commit.test.ts` | All 8 steps, rollback, abort paths |
| `export/exporters.test.ts` | Escaping — CSV formula injection, M3U8 line injection, XML |
| `audio/aiff.test.ts` · `wav.test.ts` | Bit depths, endianness, signedness, truncation, compressed variants. These are the *only* proof the decoders work — Chrome cannot decode AIFF, so there is nothing to cross-check against. |
| `audio/formats.test.ts` | The probe's three outcomes, and that an unsupported format names itself |
| `library-check.test.ts` | Legacy vs OneLibrary detection, per-generation support, playlist comparison |
| `real-export.test.ts` (`main`) | The real export: parse, assessed healthy (not "85% written"), no damage warning, still caught when cut short or a chain page is blank, page scan equals chain walk, scan recovers it with the header index destroyed |
| `recovery/assess.test.ts` | Truncated, unwritten, damaged, healthy — with a table list modelled on a real file |
| `recovery/pdb-salvage.test.ts` (`main`) | 25 cases: damaged, truncated, duplicate (newest `sequence` wins), hostile, 50 MB of noise in bounded time. Synthetic pages only. |
| `recovery/{from-files,from-backup,xml,xml-cues,engine-cues,engine-blobs,rebuild,attach-analysis}.test.ts` (`main`) | Picked-file mapping and renamed duplicates; recovery from a vault snapshot; XML escaping and `POSITION_MARK`/`TEMPO`; Engine blobs built from the published descriptions (they prove agreement with those descriptions, not with a real library); rebuild join, collisions, folder playlists |
| `anlz/anlz.test.ts` · `tags/*.test.ts` (`main`) | ANLZ sections and merge against synthetic files; tag formats and truncation, built in code (`tags/test-builders.ts`) |
| `shortcuts.test.ts` (`main`) | `actionFor` (Ctrl and ⌘ alike, Caps Lock, bare Up/Down left to the list, browser-owned keys never taken, every action appears on the sheet); `shouldIgnore` (typing, focused button keeps Space, seek bar keeps its arrows); `displayKey` |
| `usb/library-safety.test.ts` (`main`) | Doubtful library: copied, nothing rotated, refused at the ceiling; worse-over-better restore refused unless allowed; verdict recorded in `backup.json` |
| `device.test.ts` (`main`) | `picksAreCopied()`: true for a touch device with no picker; false on desktop and on a touch device with the picker |
| `components/{RecoverFromFilesDialog,RebuildFromDriveDialog}.test.tsx` (`main`) | The dialogs' states, plain-language wording |
| `usb/onelibrary.test.ts` · `components/backup/BackupsDialog.onelibrary.test.tsx` (`main`) | OneLibrary set capture, verify, restore and rollback; stale `-wal`/`-shm` removal; v1 snapshots still restore. Stand-in bytes — no real WAL. |

## 8. Browser support

| Capability | Chrome / Edge / Opera | Firefox / desktop Safari | iOS |
|---|---|---|---|
| Open a folder | ✅ | ✅ read-only, via a directory input (`main`; not yet on `for-later`) | ❌ |
| Read `export.pdb` | ✅ | ✅ | ✅ via file picker |
| Back up, restore (`main`) · edit playlists (`for-later`) | ✅ | ❌ | ❌ |
| Audition tracks | ✅ | ✅ (`main`) | ✅ after **Add audio** (`main`) |
| Export / print | ✅ | ✅ | ✅ |
| Relocate an XML | ✅ (`main`) | ✅ (`main`) | ✅ (`main`) |
| Recovery: search the drive (`main`) | ✅ | ✅ via the directory input | ❌ — needs the whole drive |
| Recovery: from picked database files (`main`) | ✅ | ✅ | ✅ — the route made for a phone; not tried on a physical one |
| Rebuild from the music files (`main`) | ✅ | ✅ | ❌ — needs the whole drive, which iOS copies first |
| Engine DJ cue points in recovery (`main`) | ✅ | needs `DecompressionStream`; if absent the cues are skipped and a warning says so | same, through a picked `m.db` |

**Why iOS has no whole-drive route.** WebKit's picker copies every chosen file before the page is
told (webkit.org/b/228683), so a whole stick is every track copied first. `picksAreCopied()`
(touch device, no `showDirectoryPicker`) reorders what the opening screen offers; it never removes
a route. A web page cannot read a file in place on iOS; a native app could (`docs/MOBILE-PLAYLISTS.md`).

Write support is gated on `supportsWriteAccess()` — `showDirectoryPicker` plus
`FileSystemFileHandle.prototype.createWritable` — and, per drive, `canWriteToDirectory(root)`,
which feature-tests the handle (a directory input's virtual root has no `removeEntry`). On `main`
the directory is picked `mode: 'read'`, or `readwrite` when automatic backups are switched on
(the click is the gesture, so one prompt); otherwise it is upgraded only when a Backups button
is pressed (`ensureReadWritePermission`). Read-only visitors are never prompted.

`createWritable()` writes through a swap file and swaps on close, so a crash mid-write
leaves the original intact.

## 9. Security

- **No secrets.** No `.env`, no keys, no server. `.gitignore` covers `.env*` and
  `*.tsbuildinfo`.
- **CSP** in `vercel.json`; `script-src` has no `'unsafe-inline'`.
- **CSV formula injection** neutralised — cells starting `= + - @` get a leading apostrophe.
  Track metadata comes from a file we did not write.
- **M3U8 / XML injection** — newlines stripped, XML-illegal control characters removed.
- **Filenames** derived from track data pass through `safeFileName()`.
- **Bounded allocation** — file size cap, table/page/row caps, cycle guards on hostile input.
- **Analytics** — `@vercel/analytics` sends page views only. Disclosed in `PRIVACY.md`.
- **XSS** — no `dangerouslySetInnerHTML` anywhere. The print window builds HTML from
  escaped strings only.

## 10. Performance

- jsPDF (~400 KB) is dynamically imported. Main bundle 981 KB → 560 KB.
- `exportExt.pdb` merging is skipped below 768 px, where it costs the most.
- Parsing is synchronous on the main thread. A ~10k-track library is ~200 ms; a Web Worker
  is the next step if that becomes a complaint.
- Device track indexes live in IndexedDB, not localStorage — ten libraries would blow the
  5 MB string quota.

## 11. Conventions

- Pure logic gets a colocated `*.test.ts`.
- Comments explain *why*, especially for byte offsets and safety decisions.
- Errors are written for a DJ, not a developer: what happened, what state the drive is in,
  what to do.
- No `console.log` in shipping paths — the old parser emitted one per album.
