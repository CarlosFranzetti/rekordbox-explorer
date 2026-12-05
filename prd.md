# Rekordbox Explorer — Product Requirements

**Status:** **b0.9** (beta 0.9, `0.9.0-beta`) live on `main`, 2026-12-05 · editor built and parked on
`for-later` after a production rollback · **Owner:** Carlos Franzetti

> **What is live and what is parked.** Opening a drive, browsing, auditioning, shortcut keys, the
> drive compatibility check, on-drive backups and restore, and every recovery route are **live on
> `main`** and in production. The *editor* half — editing and writing playlists, the device
> registry, and the export formats other than PDF — is built but lives on `for-later`, rolled back
> and undiagnosed (roadmap P0). `main` is ahead of `for-later` on everything else; the port list is
> roadmap P2. 1.0 is gated on the hardware checks in `docs/RELEASE-1.0.md`.

Status words used below: **shipped** = present in `src/` on `main` today · **for-later** = built on
the parked branch only · **not built** = nowhere yet.

---

## 1. The problem

A DJ's library lives in one place they cannot inspect: a USB stick formatted by rekordbox.
To see what is on it you must install a 1 GB application, launch it, and wait. To hear a track
you need the same application, or a player. And if the stick's database breaks — which it does,
routinely, from an unsafe eject — there is no repair tool. The official answer is *reformat and
re-export*, which needs the computer the library came from.

## 2. Who this is for

| | Need |
|---|---|
| **Gigging DJ** (primary) | Check what's on a stick from any laptop or phone. Hear a track before playing it. Print a setlist. |
| **DJ who has been burned** | Get playlists back from a stick a player just called corrupt — on a borrowed laptop, or with only a phone. |
| **Careful DJ** | Keep a verified copy of the library on the stick itself, and put it back without rekordbox. |
| **DJ with many sticks** | Which drive has that track? (Editor branch only today.) |
| **Curious / dev** | Read the binary format without installing anything. |

## 3. Principles

1. **Never lose someone's library.** Every write is preceded by a verified snapshot and followed
   by read-back verification, with automatic rollback. A damaged backup never overwrites a good
   library. If safety and features conflict, safety wins.
2. **Nothing leaves the browser.** No uploads, no accounts, no server. The app writes to the drive
   only for backups and a confirmed restore (and, on `for-later`, playlists) — never "read-only".
3. **Honest about limits.** Say plainly which players will read a drive, what a recovery brought
   back and what it did not, and what has never been verified.
4. **Usable in a dark booth.** Text scaling, four themes, keyboard operable, works on a phone.
5. **Recoverable without us.** The drive carries plain-text instructions that work with nothing
   but a file manager.

## 4. Scope — the jobs, and what each needs

### Job 1 — Open a USB drive and see the library

| Requirement | Status |
|---|---|
| Parse `export.pdb` in the browser: tracks, artists, albums, genres, keys, labels, playlist tree; merge `exportExt.pdb` | **shipped** (`rekordbox-parser.ts`) |
| Read a OneLibrary-only drive (`exportLibrary.db`, decrypted in the browser) | **shipped** (`lib/onelibrary/`) |
| Whole drive in Chrome/Edge (File System Access API); whole drive, read-only, in Firefox and desktop Safari | **shipped** (`useRekordbox`, `virtual-fs.ts`) |
| Sortable, resizable, reorderable table; Key column; search; raw file browser | **shipped** (`TrackTable`, `SearchBar`, `FileBrowser`) |
| 20,000 tracks without stalling | **shipped** (windowed, memoised `TrackTable`) |
| Drive compatibility check per player generation | **shipped** (`DriveCompatibilityBanner`, `library-check.ts`) |
| A library that opens empty or short says so, with what to do — never "loaded 0 tracks" | **shipped** (`library-damage.ts`) |
| PDF / print of a playlist | **shipped** (`pdf-export.ts`); non-Latin scripts print wrongly — **not built** (roadmap P2) |
| CSV, M3U8, text, JSON, rekordbox XML export of a healthy library | **for-later** |
| Artwork, MyTag, history playlists in the viewer; cues or waveform in the viewer | **not built** (roadmap P3, P9) |

### Job 2 — Open `export.pdb` on its own (phones, a single emailed file)

| Requirement | Status |
|---|---|
| Open the library file alone; add audio by hand, matched to tracks by name (NFC, case-folded) | **shipped** (`LandingScreen`, `audio/loose.ts`) |
| On a phone, offer the library file first, say what the picker is waiting for, offer a way out | **shipped** (`device.ts` `picksAreCopied()`, `picking` state) — **not verified on a physical iPhone** |

### Job 3 — Play music without rekordbox

| Requirement | Status |
|---|---|
| Play from the drive; MP3, WAV, AIFF, FLAC play; AAC where the browser has it; codecs probed at runtime | **shipped** (`lib/audio/formats.ts`, `aiff.ts`, `wav.ts`) |
| Decoded audio streamed, starting in about a second | **shipped** (`pcm-stream.ts`) |
| Browse and play any folder of music, no rekordbox library needed | **shipped** (`audio/folder-tracks.ts`) |
| ALAC named in the message, with the note that it still plays on a CDJ | **shipped**; ALAC playback itself **not built** (out of scope) |
| Volume and mute, remembered between visits | **shipped** (`useAudition`, `PlayerBar`) |
| Shortcut keys (Space/K, N/P, arrows, J/L, M, /, G, ?) and a help sheet | **shipped** (`lib/shortcuts.ts`, `ShortcutsHelp.tsx`) — headless Chromium only |
| Keyboard access: focus-trapped dialogs, focusable rows, Enter plays | **shipped** (`ui/modal.tsx`, `TrackTable`) |
| Media keys, headset buttons, lock screen (`useMediaSession`) | **shipped** — not verified with real hardware, nor for Web Audio (AIFF/WAV) tracks |
| Shuffle, repeat, queue editing | **not built** |
| Audible output confirmed by ear | **not verified** — tests check that the engine reports playing |

### Job 4 — Recover a damaged library

All routes are read-only and all end in rekordbox XML, imported **on a computer**.

| Route | For whom | Brings back | Status |
|---|---|---|---|
| Search the drive (`attemptRecovery`) | Anyone with the drive in a computer | Playlists and tracks from the healthiest library: legacy, OneLibrary (decrypted first), Engine DJ, or a backup this app made; page-scan salvage with HISTORY set lists where it finds more; cues and grids from Engine or attached from `USBANLZ` by audio path | **shipped** (`lib/recovery/`) |
| Recover from picked database files | Someone on a **phone** | The same, from the few files they pick | **shipped** (`from-files.ts`) — not verified on a physical phone |
| Rebuild from the music files | A drive whose database is gone but whose music and `USBANLZ` survive | Tags, cues, loops, grids — **no playlists, ratings or play counts** | **shipped** (`rebuild.ts`, `lib/tags/`, `lib/anlz/`) — whole drive, computer only |
| Point an XML at a new drive | Someone who moved their music | Track locations rewritten, every other byte kept | **shipped** (`xml-relocate.ts`) |
| A OneLibrary-only backup as a recovery source | — | — | **not built** (only a snapshot's `export.pdb` is read) |
| OneLibrary WAL replay, `DeviceLibBackupPreMerge`, Serato tags, Engine rollback journal, Engine v1 / `hm.db` | — | — | **not built** — researched, awaiting the owner's decision (roadmap P8) |

The product must not claim: that rekordbox imports the XML (playlists, cues, grids), that hot cues
above `Num="3"` and cue colours are written as rekordbox expects, that Engine cue blobs or ANLZ
`PCOB`/`PCO2` have been read from a real library with cues, or that any route has been run on a
physical iPhone or a physically damaged stick. Say "documented format", never "imports cleanly".

### Job 5 — Back up and restore

| Requirement | Status |
|---|---|
| Snapshots in two on-drive vaults, every copy re-read and SHA-256 verified; 3–20 kept, default 10 | **shipped** (`lib/usb/backup.ts`) |
| OneLibrary captured as a set (`.db` + `-wal` + `-shm`) | **shipped** (format version 2) |
| Every snapshot judged (`library-health.ts`); a doubtful library is copied but nothing is rotated out; refused at the 20 ceiling | **shipped** |
| Restore: verify, snapshot the current files first, write, read back, roll back on failure; refuse a worse library unless the DJ takes "Restore it anyway" | **shipped** |
| Automatic backups when a changed library is opened (default OFF) | **shipped** (`auto-backup.ts`) |
| Backups window from the sidebar and from the error screen; "Download as .zip" | **shipped** (`BackupsDialog`, `zip.ts`) |
| Plain-text note at the drive root | **shipped** (`recovery-note.ts`) |
| Backups on Firefox, Safari, phones | Unavailable by design — those handles are read-only; the window says why |
| Cue points and beat grids kept with a backup (`analysis.zip`, optional, off by default); never restored; recovery uses it only when the drive's own analysis has no cues | **shipped** (`lib/usb/analysis.ts`) — synthetic files only, **not verified** on a real stick |
| Tried on a real USB stick on Windows and macOS | **not verified** (browser-checked against OPFS only) |

### Editor (`for-later`, parked)

Create / rename / delete playlists and folders, add, remove and reorder tracks, undo / redo,
staged until saved; additive `export.pdb` write of playlist tables only; device registry with
cross-drive search; CSV, M3U8, text, JSON and XML export. **for-later**, rolled back from
production, cause never diagnosed. Not part of 1.0.

## 5. Non-goals

- **Any server component, any upload, any account.** The pitch is that nothing leaves the machine.
- **Synthesising an `export.pdb`.** Recovery outputs rekordbox XML only; a generated PDB has never
  been tested against a CDJ (`recovery/xml.ts`).
- **Repairing a damaged database in place.** Recovery finds an intact library; it never writes to
  the drive. A file that was never finished being written has nothing in it to repair.
- **Writing OneLibrary or ANLZ files from this build.** OneLibrary writing exists on `for-later`
  without the backup pipeline; ANLZ writing is a desktop-tier job.
- **Editing track metadata** — string tables shared with every other row.
- **Copying audio onto a drive** — that is an exporter, not a viewer.
- **ALAC playback** — named in the message instead.

## 6. Acceptance criteria for 1.0

1.0 is a statement about `main`. It is reached when every item in `docs/RELEASE-1.0.md` has
passed on real hardware, and:

| Criterion | Target |
|---|---|
| Libraries lost to a bug in this app | **0** |
| Writes (backup or restore) that leave the drive unverified or un-rolled-back | **0** |
| A recovered XML imports into rekordbox with its playlists | Seen, by a person, at least once |
| Cues attached from real `USBANLZ` files appear after import | Seen, or the claim is removed |
| The phone flow works on a physical iPhone | Seen |
| A physically damaged stick yields a library through Search the drive | Seen |
| Audio is heard, in Chrome and one other browser | Heard |
| Shortcut keys work in Safari, Firefox and on a Mac keyboard | Seen, or the sheet says where they do not |
| Backup and restore on a real stick on Windows and macOS | Seen |
| `npm run build` prints Vite's "built" line; the live asset hash matches the local build | Yes |
| Recoverable with no internet | Yes, via the drive's own `.txt` |

No usage figure is part of these criteria: analytics collection is off (`memorystate.md` §1b) and
no number may be invented.

## 7. Key flows

**Open a drive** → *Open USB* → pick the drive root → the library appears; a damaged one says so.

**Open the library file alone** → *export.pdb* → pick it (on a phone, then add a few tracks).

**Audition a track** → double-click a row, tap it on a phone, or Enter on a focused row → it plays
from the stick. Next / previous follow the sort and filter on screen. `?` shows the shortcuts.

**Rescue a drive that will not load** → the screen says the library is damaged and the music is
untouched → *Recovery* → every library on the stick, and any backup this app made, is scored →
the healthiest becomes rekordbox XML → import it into rekordbox on a computer. No library at all?
*Rebuild from the music files* (no playlists). On a phone: *Recover from the database files*.

**Back up and restore** → sidebar footer → *Backups* → *Back up now* (or turn on automatic backups)
→ later, pick a snapshot → *Restore*. The current files are snapshotted first; a worse library is
refused unless the DJ chooses *Restore it anyway*.

## 8. Risks

| Risk | Mitigation |
|---|---|
| A recovered XML does not import as described | Every message says "documented format"; import test is a 1.0 gate |
| A backup copies a library that was already broken | One health judge; doubt stops rotation; restore refuses a worse library |
| A phone appears hung while copying files | Phone-first screen, a waiting panel with a way out; physical iPhone check is a 1.0 gate |
| The editor's rollback cause recurs | Editor stays on `for-later` until roadmap P0 is done |
| User blames us for pre-existing corruption | Damage is diagnosed and named ("unwritten", not "corrupt"); the note explains unsafe eject |
| Reverse-engineering / EULA | Recovery output is XML, the sanctioned path. Note: the OneLibrary key *is* in the source (`DEFAULT_KEY` in `lib/onelibrary/sqlcipher.js`); the old wording "no key redistribution" did not match the code — `database.md` explains where the key comes from |

## 9. Where it goes next

See `roadmap.md`. Short version: the 1.0 hardware checks → port `main` to `for-later` → diagnose
the editor rollback (P0) → the recovery routes the owner chooses → this becomes the browser tier of
a larger local-first DJ toolchain (djOS).
