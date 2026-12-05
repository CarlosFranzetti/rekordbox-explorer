# Changelog

Dates are when the work reached `main`. The playlist editor is on the `for-later` branch and is
not part of what is live; see 2026-08-07 below.

## b0.9 (beta) — 2026-12-05

Nearing 1.0. What is left is verification, not features: a physical iPhone, a physically damaged
stick, importing a recovered XML into rekordbox, cue points from real analysis or Engine files,
audible output, and the shortcuts on Safari, Firefox and a Mac keyboard.

- **Keyboard shortcuts** for the player and the list, with a `?` help sheet. [`docs/SHORTCUTS.md`](docs/SHORTCUTS.md)
- **Volume control** and mute, remembered between visits. Hidden on a phone.
- **Media keys**: title, artist, album and icon, play, pause, stop, next and previous, seek and
  position are offered to the keyboard, headset and lock screen through the Media Session API.
  Does nothing where the API is missing. Not verified with real hardware keys; whether keys reach
  tracks decoded by the app (AIFF, WAV) is up to the browser.
- **Cue points in backups** (optional, off by default): `analysis.zip` beside each backup holds
  every `ANLZ0000.DAT` and the cue sections of every `ANLZ0000.EXT`. Restore never writes it;
  recovery reads cues from it only when the drive's own analysis files gave none. Tested with
  synthetic files only.
- **Keyboard access**: rows are focusable and Enter plays; the tool windows share one dialog that
  traps focus, closes on Escape and returns focus.
- **Backup safety**: every backup is judged, not just copied. A doubtful library is kept as
  evidence but never rotates older backups out; at 20 backups it is refused. A restore that would
  put a worse library on the drive is refused unless you choose **Restore it anyway**.
- **OneLibrary backups**: `exportLibrary.db` with its `-wal` and `-shm` are backed up, checked
  and restored as one set. Recovery can use this app's own backups.
- **Recovery**: damaged `export.pdb` read by scanning its pages, set lists (HISTORY) added, cues
  and beat grids from `USBANLZ` and Engine DJ attached, recovery from individually picked files
  (works on a phone), rebuild from the music files and `USBANLZ`.
- **A damaged library now says so** instead of loading as "0 tracks". A healthy real export was
  being read as truncated; fixed after testing against a real rekordbox file.
- **New opening screen**: Open USB, Open export.pdb, Play music, then the tools. A phone is not
  offered the whole drive first.
- Fixes from an independent tester's 11 findings. Warning before connecting a damaged drive to
  rekordbox 7.3.
- 695 tests in 60 files.

## 2026-12-04

- On-drive backups and restore ported to `main`, with an automatic-backup setting and a zip download.
- Play any folder of music without a rekordbox library.
- Decoded audio (AIFF, WAV) is streamed in small chunks, so large files start at once.
- Large libraries: only the rows on screen are drawn.
- A local server that sends the production security headers, for checking the player.
- Playback waits are bounded and can be retried from the player.

## 2026-12-01

- A readable crash screen instead of a blank page.
- The player works outside Chrome and never fails silently; ALAC is named plainly.
- Connect a music folder for playback; recover USB audio paths when the library lookup misses.
- XML relocation: re-root a rekordbox XML onto another drive (requested in issue #10).

## 2026-10-26 / 2026-10-27

- Musical Key column; Year/Label sorting and star ratings fixed; PDF export loaded on demand.

## 2026-09-01

- Audition player, with a hand-written AIFF decoder because Chrome has none; every rekordbox
  format plays or says exactly why not.

## 2026-08-27

- Attempt USB recovery, built from a real drive rescue.
- Tells you which decks your stick will work in, including OneLibrary-only drives.

## 2026-08-07 to 2026-08-14

- The playlist editor, verified write pipeline and device registry were merged and deployed, then
  **rolled back from production** after problems that were never diagnosed. The work is intact on
  `for-later`; it is not live and is not part of b0.9. `main` was returned to the previously
  deployed build.
- Replaced the original icons; removed scaffold code and third-party branding.

## 2026-01 to 2026-03

- First viewer: reads `export.pdb` in the browser, column settings, PDF setlists, hardware
  compatibility indicator, Label and Year columns, iOS usage notes, donation links.
