# Release 1.0 — what a person with hardware must check

b0.9 is the current release on `main`. Nothing below has been verified by anyone yet — every
existing check is a unit test, an emulated phone profile, or headless Chromium. **1.0 means every
row below has passed on real hardware.** A failure is not a blocker to fix silently: record it,
and either fix the app or remove the claim.

Before you start: use the production site, on the build you mean to call 1.0. Work on a **copy**
of any stick you care about. Write down device, OS and browser versions next to each result.

| # | Check | Ten-minute procedure | Pass |
|---|---|---|---|
| 1 | **A physical iPhone** | On an iPhone (Safari), open the site. Tap *Open export.pdb*, pick `PIONEER/rekordbox/export.pdb` from a stick via the Files app (USB-C adapter or a copy in Files). Then add two or three tracks by hand and tap one. Separately, tap *Recover a damaged library* and pick `export.pdb` and `exportExt.pdb`. Note whether the opening screen offered the library file first. | The library lists the right tracks; the waiting panel says what it is waiting for, and its way out works, while the picker copies; an added track plays; recovery offers an XML. Repeat once on an iPad if one is to hand. |
| 2 | **A physically damaged stick** | Take a stick whose library a player or rekordbox now rejects (or, on a spare stick, pull it out mid-export from rekordbox). In Chrome on a computer, *Open USB* on it, then *Search this drive for another copy*. | The app names the damage (not "loaded 0 tracks"), says whether cues came back, and produces an XML whose playlist and track counts you can check against what you remember. No file on the stick changed (compare modification times before and after). |
| 3 | **Import a recovered XML into rekordbox** | Take the XML from check 2 (or from a healthy stick through the same button). In rekordbox: Preferences → Advanced → Database → rekordbox xml → choose the file; open *rekordbox xml* in the tree; drag a playlist into the collection. Use a library that had at least 8 hot cues and coloured cues on one track. | Playlists appear with the right tracks in the right order; tracks link to their files; hot cues A–C appear where they were. Record separately whether cues D–H and cue colours arrived — if not, `xml.ts` must say so. |
| 4 | **Cues from real `USBANLZ` files, and real Engine cues** | (a) A stick exported by rekordbox where tracks have hot cues: run *Rebuild from the music files*, save the XML, import as in check 3. (b) A stick or folder with an Engine DJ library whose tracks have cues: run *Search this drive for another copy* with only the Engine library present, import the XML. | In both, at least three tracks show their hot cues at the right times (within a beat) after import. If none arrive, the app must stop claiming cues for that source. |
| 5 | **Audible output** | With speakers or headphones: on a computer in Chrome, play one MP3, one AIFF, one 24-bit WAV and one FLAC from a stick. Repeat the MP3 and AIFF in Firefox or Safari. Move the volume slider, press M, seek with the arrow keys. | You hear each file, at the right speed and pitch, with no loud hum or click at the start (a DC offset sounds like a thump). Volume and mute change what you hear. |
| 6 | **Shortcut keys on Safari, Firefox and a Mac keyboard** | Load a library in Safari and Firefox on a Mac. Press `?` and try each key on the sheet: Space, K, N, P, ←/→, Shift+←/→, J, L, 0, ⌘↑/⌘↓, M, ⌘., ⌘F, /, ⌘L, G. Then type a space in the search field. | Each key does what the sheet says, or the browser visibly keeps it (⌘L, ⌘←/→) and its fallback (G, N, P) works. Typing in the search field never starts playback. Write down any key that fails; the sheet must not list a key that does nothing. |
| 7 | **Backups and restore on a real stick** | In Chrome on Windows, then on macOS, open a stick (FAT32 or exFAT). *Backups* → *Back up now*. Eject safely, reinsert, open again. Rename the live `export.pdb` to `export.pdb.bak`, reopen, and restore the backup from *Backups*. | The backup lists as checked; the stick carries `RBXPLORER_BACKUPS/` and `PIONEER/rekordbox/RBXPLORER_SAFETY/`; after restore the library opens with every playlist, and the stick still loads on a player or in rekordbox. No permission prompt is left unexplained. |
| 8 | **Media keys on real hardware** | In Chrome on a computer, play an MP3, then an AIFF from a stick. Press the keyboard's play/pause, next, previous and stop keys; use a Bluetooth headset's buttons and the browser's media panel; on a phone, the lock screen. | Title and artist show in the panel; keys act on the track for the MP3. Write down separately whether they also work for the AIFF (Web Audio). If a key does nothing, say so in `docs/SHORTCUTS.md`. |
| 9 | **A backup with cues, then recovery, on a real stick** | In Chrome, on a stick exported by rekordbox with hot cues, turn on *Keep cue points and beat grids with each backup* and *Back up now*; check `analysis.zip` sits in both backup folders. On a copy of the stick, delete `PIONEER/USBANLZ`, then *Search this drive for another copy* and import the XML. | The summary names the backup's date; at least three tracks show their hot cues at the right times after import. Confirm Restore did not write `analysis.zip` or any cue file back. If no cues arrive, the app must stop claiming them. |

## Not part of this checklist

- **The editor on `for-later`.** It was rolled back from production and the cause was never
  diagnosed. It does not ship in 1.0; it needs roadmap P0 first.
- Anything not yet built (shuffle and repeat, the recovery routes awaiting a decision).
  See `roadmap.md`.

## After 1.0 passes

Bump `package.json` and `src/lib/version.ts`, tag the release, and only then drop "beta" from
user-facing text. Keep this file, with the results filled in, as the record.
