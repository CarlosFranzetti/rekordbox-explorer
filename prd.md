# Rekordbox Explorer — Product Requirements

**Status:** viewer live on `main`; editor built and parked on `for-later` after a
production rollback · **Owner:** Carlos Franzetti

> **Not all of the list below is parked.** Reading, browsing, auditioning, the drive
> compatibility check, on-drive backups and restore, and the recovery routes (below) are
> **live on `main`** and in production. What is built-but-not-deployed is the *editor* half —
> editing, writing playlists, the device registry and the export formats — which lives on
> `for-later`. The 2026-12-04/05 recovery work is on `main` **only**. See `memorystate.md`.

---

## 1. The problem

A DJ's library lives in one place they cannot inspect: a USB stick formatted by rekordbox.
To see what is on it you must install a 1 GB application, launch it, and wait. To change
one playlist you must do that at a desk, not in a booth. And if the stick's database breaks
— which it does, routinely, from an unsafe eject — there is no repair tool. The official
answer is *reformat and re-export*.

## 2. Who this is for

| | Need |
|---|---|
| **Gigging DJ** (primary) | Check what's on a stick from any laptop. Fix a playlist ten minutes before doors. Print a setlist. |
| **DJ with many sticks** | Which drive has that track? Which one hasn't been backed up? |
| **DJ who has been burned** | Recover a library that a player just called corrupt. |
| **Curious / dev** | Read the binary format without installing anything. |

## 3. Principles

1. **Never lose someone's library.** Every write is preceded by two verified backups and
   followed by read-back verification, with automatic rollback. If safety and features
   conflict, safety wins.
2. **Nothing leaves the browser.** No uploads, no accounts, no server.
3. **Honest about limits.** Say plainly which players will and will not read a drive.
4. **Usable in a dark booth.** Big text option, big touch targets, works on a phone.
5. **Recoverable without us.** The drive carries plain-text instructions that work with
   nothing but a file manager.

## 4. Scope

### Built (v0.3 — parked on `for-later`)

| Area | Requirement |
|---|---|
| **Read** | Parse `export.pdb` in-browser: tracks, artists, albums, genres, keys, labels, playlist tree. Merge `exportExt.pdb` for missing BPM/genre. |
| **Browse** | Sortable, resizable, reorderable track table. Playlist tree. Raw file browser. Search. |
| **Audition** | Play tracks off the drive. Every rekordbox format plays, or names itself as the exception. AIFF and awkward WAV variants are decoded in-app because no Chromium plays them. |
| **Rescue** | Find an intact library on a drive whose rekordbox databases were cut off mid-write — legacy, OneLibrary, journals, an Engine DJ library if present, and this app's own backups. Read-only; outputs rekordbox XML. Live on `main` (and in its original form on `for-later`). See **Recovery routes** below. |
| **Edit** | Create / rename / delete playlists and folders. Add, remove and reorder tracks. Undo / redo. Staged until saved. |
| **Write** | Additive `export.pdb` write of playlist tables only. Existing data preserved byte-for-byte. |
| **Backups** | Rotating snapshots (3–20, default 5) in **two** on-drive vaults. SHA-256 verified on write and on demand. |
| **Recovery** | In-app browse / verify / restore / export / delete. Restore is itself snapshotted. `WHATTODOIFTHISWENTTOSHIT.txt` at the drive root, rewritten on every write. |
| **Devices** | Local index of every drive opened. Search across all of them. Duplicate detection. Backup/clone advice. Export/import the index. |
| **Export** | PDF, print, CSV, M3U8, plain text, JSON, **rekordbox XML**. |
| **Compatibility** | Detect legacy vs Device Library Plus, state exactly which hardware reads the drive. |
| **Accessibility** | 10–28 px text scaling with presets, ≥44 px touch targets, keyboard-operable, labelled controls. |

### Recovery routes (`main`, 2026-12-05)

A drive whose library has died should have more than one way back, each honest about its limits.
All are read-only and all end in rekordbox XML imported **on a computer**. Detail and verification
status: `memorystate.md` §1u.

| Route | For whom | Brings back | Cannot |
|---|---|---|---|
| Search the drive for another copy | Anyone with the drive in a computer | Playlists and tracks from the healthiest library: legacy (also read by page scan, plus HISTORY set lists), OneLibrary, Engine DJ, or a backup this app made. Cue points and grids from Engine, or from the drive's analysis files (`USBANLZ`) attached by audio path. | Cue points where the analysis files did not survive or no longer match the music's paths. A page scan can resurrect deleted rows. |
| Recover from picked database files | Someone on a **phone**, where the whole drive cannot be read | The same, from the few small library files they pick | Anything not picked; anything needing the audio or analysis files |
| Rebuild from the music files | A drive whose database is gone but whose music and `USBANLZ` survive | Tags, cue points, hot cues, loops, beat grids | **Playlists, ratings, play counts** — they lived only in the database. Whole drive on a computer only. |
| Restore a backup | Someone who turned on automatic backups or pressed **Back up now** first | The library exactly as it was, for the players directly, with no rekordbox needed (Chrome or Edge on a computer) | Anything not backed up |
| Point an XML at a new drive | Someone who moved their music | Track locations rewritten | Changes paths only |

Also in scope since the same day: **saying so when a library is damaged** — a library that opens
empty or short is an error or a warning with what to do, never a successful load of nothing.

**Not verified, and the product must not claim otherwise:** that rekordbox imports the XML
(playlists, cue points, beat grids), that it reuses the drive's analysis files afterwards, that
hot cues past the third slot and cue colours are written as rekordbox expects, and that any of this
works on a physical iPhone or a real damaged stick. Reading Engine cue data and ANLZ cue sections
follows published descriptions; no real library with cues has been read.

### Explicitly out of scope

- **Writing OneLibrary to a drive.** The library layer exists and is tested — see
  `database.md` — but it is not wired into the app's backup-and-rollback pipeline yet, and
  nothing has been validated on real hardware. Reading is shipped; writing is not.
  Superseded entry: this used to read "key is known, schema is not, nobody has demonstrated
  a working writer". The schema is documented now and a writer exists.
- **Writing ANLZ files** (waveforms, beatgrids, hot cues). Different format, much larger
  job, and the failure mode is a library that looks fine and is useless on stage. (*Reading*
  them is built — `src/lib/anlz/`, used by Rebuild — and drawing a waveform or cue markers from
  them is roadmap P9.)
- **Editing track metadata.** Retagging touches string tables shared with every other row —
  far riskier than playlists for far less benefit.
- **Copying audio onto a drive.** That is a full exporter, not a viewer.
- **ALAC playback.** The one rekordbox format nothing here can preview: no browser
  decodes it and writing a decoder is a large job for a format few libraries use. It is
  named in the message, with the note that the track still plays on a CDJ. Everything
  else — MP3, WAV, AIFF, FLAC, and AAC wherever the browser ships it — plays.
- **Repairing a damaged database in place.** Recovery finds an intact library and emits
  XML; it never writes to the drive. A file that was never finished being written has
  nothing in it to repair, and pretending otherwise sends a DJ hunting for a tool that
  cannot exist.
- **Any server component.**

## 5. Success criteria

| Metric | Target |
|---|---|
| Libraries lost to a bug in this app | **0** |
| Write attempts that leave the drive unverified or un-rolled-back | **0** |
| Time from opening the app to seeing your library | < 10 s |
| A playlist created here loads on a CDJ-2000NXS2 and a CDJ-3000 | Yes |
| Recoverable from a broken library with no internet | Yes, via the drive's own `.txt` |

## 6. Key flows

**Edit a playlist** → open drive → *Edit* → change things (staged, undoable) → *Save to
USB* → confirmation lists every change → backup runs and verifies → write → read back and
verify → done. Any failure rolls back and says so.

**Recover** → open drive → *Backups & recovery* → pick a snapshot → *Verify* → *Restore*.
Current state is snapshotted first, so the restore is undoable.

**Find a track across drives** → *My drives* → *Search all* → shows which stick has it.

**Audition a track** → double-click a row (single tap on a phone) → it plays from the
stick. Skip forward and back follow the sort and filter currently on screen.

**Rescue a drive that will not load** → open drive → the screen says the library is damaged
(and that the music is untouched) → *Recovery* (sidebar footer, or on that screen) → every
library on the stick, and any backup this app made, is assessed and scored → the healthiest is
rebuilt as rekordbox XML → import that into rekordbox and re-export the drive. No library at all?
*Rebuild from files* builds a collection with cue points from the music and analysis files (no
playlists). On a phone: *Recover playlists from the database files*. Nothing is written to the
stick by any of these.

## 7. Risks

| Risk | Mitigation |
|---|---|
| Undocumented PDB fields break a player | Additive writes only; playlist tables only; byte-diff test; hardware test matrix before promoting out of beta |
| User blames us for pre-existing corruption | Snapshot on first open; recovery note explains the common causes (unsafe eject) |
| Newer gear can't read the result | Compatibility badge states it up front; recovery note explains the rekordbox conversion |
| Reverse-engineering / EULA | Read-only for the encrypted format; no key redistribution; XML is the sanctioned path |

## 8. Where it goes next

See `roadmap.md`. Short version: hardware validation → ANLZ reading → Device Library Plus
reading → this becomes the browser tier of a larger local-first DJ toolchain (djOS).
