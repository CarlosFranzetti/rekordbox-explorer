<div align="center">

<img src="public/icon-192.png" width="96" height="96" alt="Rekordbox Explorer — a hard drive in a circle">

# Rekordbox Explorer

**Your rekordbox USB, in the browser. No uploads. No installs.**

[Open the app](https://rekordbox-explorer.vercel.app) ·
[What it does](#what-it-does) ·
[Player compatibility](#will-my-player-read-it) ·
[Auditioning](#auditioning-tracks) ·
[Keyboard shortcuts](#keyboard-shortcuts) ·
[When a drive dies](#when-a-drive-dies) ·
[Thank you, testers](#thank-you-beta-testers) ·
[Project state](#project-state) ·
[Support it](#support-the-project)

</div>

**Version b0.9 (beta), nearing 1.0.** What stands between this and 1.0 is not features but
proof. Not yet verified: a physical iPhone, a physically damaged stick, importing a recovered XML
into rekordbox, cue points read from real analysis or Engine files, audible output (playback was
checked only as "the engine reports playing"), and the shortcuts on Safari, Firefox or a Mac
keyboard. See the [changelog](CHANGELOG.md).

---

Your library lives on a USB stick you cannot inspect without installing a 1 GB
application. This reads that stick's `export.pdb` directly in the browser — the whole
binary parser runs client-side, there is no server, and your library never leaves your
machine.

## What it does

| | |
|---|---|
| ⚡ **Reads your drive instantly** | Tracks, artists, albums, genres, keys, labels, the full playlist tree. |
| 🔍 **Search and sort** | Resizable, reorderable columns. Browse raw files too. |
| ▶️ **Auditions your tracks** | Play straight off the stick — including AIFF, which no Chromium can play on its own. |
| 🚑 **Rescues a drive that died** | Looks for an intact library when the one rekordbox uses was cut off mid-write, can rebuild a collection from your music files, and tells you plainly when a library is damaged instead of showing it empty. [Details](#when-a-drive-dies). |
| 🛟 **Backs up your library on the drive** | Two checked copies of your library files (`export.pdb`, and OneLibrary if the drive has it) on the stick itself, and a one-click restore if something goes wonky. Chrome or Edge on a computer; off until you switch it on. |
| 📂 **Plays any folder of music** | No rekordbox needed. Open a folder — or pick a few tracks on a phone — and click a file to hear it. Next and previous walk the folder. |
| 🔀 **Points an XML at a new drive** | Moved your music, or carrying a collection from Mac to PC? Rewrites the track locations in a rekordbox XML and touches nothing else. |
| 📄 **PDF setlists** | Printable, respects your visible columns. |
| 🎛️ **Tells you the truth about hardware** | Which players will read this drive, and which will not. |
| ⌨️ **Keyboard shortcuts and volume** | Space plays, arrows seek, `?` lists the rest. A volume slider and mute in the player. [Details](#keyboard-shortcuts). |
| 🌗 **Readable in a dark booth** | Four themes, font scaling, works on a phone. |

## Quick start

1. Plug in your rekordbox USB.
2. Open the app and click **Open USB**, then pick the drive's root.

| Browser | What you can open | Auditioning |
|---|---|---|
| **Chrome, Edge, Opera** (desktop) | The whole drive | ✅ straight off the stick |
| **Firefox, Safari** (desktop) | The whole drive. The browser words its prompt as an "upload" — it is not one; the files are read in place and never leave your computer. | ✅ straight off the stick |
| **iPhone, iPad** | `export.pdb` on its own: tap **Open export.pdb**, then `PIONEER` → `rekordbox` → `export.pdb`. Or **Play music**. | ✅ tap a track, then **Add audio** and pick its file — or several at once |
| **Android** | Whichever of the above the browser supports; the app checks and offers it | ✅ |

**Why a phone is not offered the whole drive first.** An iPhone copies every file you pick into
its own storage *before the page is told anything* (WebKit's picker "always produces copies",
[webkit.org/b/228683](https://bugs.webkit.org/show_bug.cgi?id=228683)). Pick a whole stick and that
is every track on it, copied first, with nothing happening on screen — it looks hung. So on a phone
the library file and a few tracks come first; the whole drive is still there, by name, with what
it costs; and whatever you pick, the page says what it is waiting for and lets you stop. A web
page on iOS cannot read just the track you are playing — only a native app could read a stick in
place. This was checked in an emulated phone profile and by tests; **it has not been tried on a
physical iPhone**.

Until the 2026-12-01 release a tap on a phone did nothing at all — no player, no message. If that
was you: sorry, and thank you for coming back.

## Will my player read it?

| Hardware | Reads `export.pdb` |
|---|---|
| CDJ-2000 / nexus / NXS2, CDJ-900 | ✅ |
| CDJ-3000 (firmware ≤ 3.22) | ✅ |
| XDJ-1000 / RX / RX2 / XZ | ✅ |
| **OPUS-QUAD, OMNIS-DUO, XDJ-AZ, CDJ-3000X** | ✅ reads OneLibrary |

Newer gear reads **OneLibrary** (`PIONEER/rekordbox/exportLibrary.db`), a SQLCipher-encrypted
SQLite database that rekordbox writes *alongside* the legacy one. This app reads both, and
tells you which decks your drive will actually work in — including the case that catches
people out, where a drive has only OneLibrary and is therefore invisible to every older CDJ.

If your drive is missing one of the two, re-export it from **rekordbox 6.6.11 or later**;
both libraries can live on the same stick.

## Auditioning tracks

For library browsing and playback in one step, choose **Open USB**
and select the USB drive itself. The app automatically looks in
`PIONEER/rekordbox/export.pdb` and reads audio from that same drive. This requires
browser support for folder selection; no second audio permission picker is needed.

Press Enter on a row, or double-click it (single tap on a phone), and it plays from the stick.
The queue is whatever is on screen, so skip forward and back follow your current sort and
filter. The player has a volume slider and mute, remembered between visits; it is hidden on a
narrow screen, where the phone's own volume buttons do the job.

On a computer, if you opened only `export.pdb`, the library prompts you to **Choose USB folder**.
Select the USB drive or its `Contents` folder once, before playing any tracks. If you skip
this step, **Connect music folder** remains available in the player. The selected track starts automatically,
and subsequent tracks play from that folder without individual file picks. The database
contains metadata, not audio, so the browser needs access to the music folder. **A phone is not
asked for the folder** — it would copy every track first — and uses **Add audio** instead.

Browsers without folder access still offer **Add audio**. Those files are matched to tracks
by name, and the selected track starts as soon as its file arrives.

| Format | Plays? |
|---|---|
| MP3, WAV, FLAC | ✅ browser plays it |
| **AIFF** | ✅ **decoded here** — no Chromium plays AIFF, by any route |
| WAV 24-bit / 32-bit float / extensible | ✅ decoded here when the browser refuses |
| AAC / M4A | ✅ wherever the browser ships the codec — Chrome does |
| ALAC | ❌ nothing can preview it. Named plainly, and it still plays on a CDJ. |

Support is **probed at runtime**, not assumed from the file extension: which formats a
browser refuses depends on the build, not just the brand, and the failure mode of guessing
wrong is silence.

## Keyboard shortcuts

Press `?` in the app for the sheet. The keys are the ones Apple Music, iTunes, QuickTime, Plex and
the web players have in common. `Ctrl` is `⌘` on a Mac.

| Key | Does |
|---|---|
| `Space` or `K` | Play / pause |
| `Ctrl`+`→` / `←`, or `N` / `P` | Next / previous track |
| `→` / `←` · `Shift`+`→` / `←` (or `L` / `J`) | Seek 5 s · seek 30 s |
| `0` | Back to the start of the track |
| `Ctrl`+`↑` / `↓` · `M` | Volume · mute |
| `Ctrl`+`.` | Stop and close the player |
| `Ctrl`+`F` or `/` | Search the library |
| `Ctrl`+`L` or `G` | Go to the track that is playing |
| `↑` `↓` `Enter` `PgUp` `PgDn` `Home` `End` | Move through the list, play the selected track |

Keys are ignored while you type in a field and while a window is open. `Ctrl`+`F` replaces the
browser's find on purpose (the list draws only the rows on screen, so the browser cannot see the
library). A browser may keep `Ctrl`+`L` and `⌘`+`←`/`→` for itself; `G`, `N` and `P` always work.
Media keys, headset buttons and the lock screen are wired through the browser's Media Session
API (below); shuffle and repeat do not exist yet. Checked in headless Chromium only. Full list, reasons and
caveats: [`docs/SHORTCUTS.md`](docs/SHORTCUTS.md).

### Media keys

Keyboard media keys, headset buttons, the lock screen and the browser's media panel are offered
the title, artist, album and icon, plus play, pause, stop, previous and next (only when there is
somewhere to go), seek back and forward (10 s by default), seek-to and the position. It does
nothing in a browser without the Media Session API. Not verified with real hardware keys or a lock screen.

## When a drive dies

Pull a stick without ejecting and rekordbox's databases can stop mid-write. A stick usually
carries several libraries written at different times, and only the one that was open is
damaged — so the approach here is to **find an intact one**, not to repair the broken one. A file
that was never finished being written has nothing in it to repair, and the app says so rather than
calling it "corrupt".

If `export.pdb` opens but is damaged, the app now **says so** — how much of it was ever written,
that your music files are untouched, and what to try — instead of announcing an empty library.
If the drive has an intact OneLibrary, that is shown instead. Recovery and Rebuild are offered on
that screen.

**Rescue this drive** does all of the below for you, in one go: it is the first button on the
damaged-library screen and under Tools on the opening screen. It searches the drive (every copy of
the library, this app's backups, set lists other DJ software left, pieces a disk check left), reads
the music files too when that gave no playlists or no tracks, and puts the best of everything
together. It then says in three lines what came back (tracks, playlists, cue points: all, some or
none), where from, and what did not, and offers one thing to do next:

- **Save the rescue to this drive** (Chrome or Edge on a computer): first a checked backup of the
  library files as they are now (labelled *Before rescue*), then a folder
  `RBXPLORER_BACKUPS/RESCUE_<date>/` with `library.xml`, `WHAT-TO-DO.txt` (step by step, for someone
  who has never imported a file into rekordbox), `report.txt` and `rescue.json`. Every file is read
  back and checked; a folder that does not check out is removed again.
- **Download the rescue (.zip)** everywhere else, or when saving fails: the same files in one
  `rekordbox-rescue-<date>.zip`, plus the damaged library files as they were when together they are
  under 64 MB.

**Recover from a rescue zip** opens that zip again (every file is checked against its checksum
first), shows what is in it, and can show the library in the viewer, save it to a drive, or
download `library.xml`. A zip that is not a rescue, is damaged, or was re-packed with compression
says so and nothing changes. The single routes below are still there, under *Other ways to recover*.

What you can try, and what each one cannot do:

| Route | Where | What it does | Honest limits |
|---|---|---|---|
| **Search the drive for another copy** | **Search this drive for another copy** on the opening screen once a drive is open, **Recovery** in the sidebar footer, or the damaged-library screen. Whole drive, any desktop browser. | Looks at `export.pdb`, OneLibrary (and its journal and `-wal`), an Engine DJ library, and the backups this app made on the drive; rebuilds from the healthiest. Where the legacy database's own index is broken it also reads it by scanning every page, and adds the set lists your players recorded (HISTORY). Then it reads the analysis files in `PIONEER/USBANLZ` and adds cue points and beat grids to the library it recovered. | Read-only; produces a rekordbox **XML**, not a drive. A page scan can bring back playlists or tracks you had deleted. Cue points come back only if the analysis files (or an Engine library) survived, and they are matched by where each music file sits — move the music and they do not match. |
| **Recover from the database files** | **Recover a damaged library** on the opening screen. Works on a phone. | You pick the small library files one at a time — `export.pdb`, `exportLibrary.db`, Engine's `m.db` — and the same recovery reads them. | Only what is in the files you pick. Not tried on a physical phone. |
| **Rebuild from the music files** | **Rebuild from the music files**, beside Recovery. Whole drive, computer only. | Reads each track's tags and the analysis files in `PIONEER/USBANLZ`, and builds a collection **with cue points, hot cues, loops and beat grids**. | **No playlists** — those lived only in the database. Optionally one playlist per folder, which is your folder layout, not your playlists. Cue points come back only where the analysis files survive. |
| **Restore a backup** | **Backups** in the sidebar footer, and on the error screen. Chrome or Edge on a computer. | Puts back a checked copy made by this app, saving what is on the drive first. | Only if automatic backups were on, or you pressed **Back up now**, before the drive broke. See below. |
| **Point an XML at a new drive** | **Point an XML at a new drive**, on the opening screen. Any browser, no drive needed. | Rewrites the track locations in an XML. See [Moving a library](#moving-a-library-to-another-drive). | Changes paths only. |

**Whichever route you use, a recovered XML is imported on a computer**: in rekordbox, Preferences →
Advanced → Database → rekordbox xml, then drag the playlists across. Recovery never writes to your
drive, and never builds an `export.pdb` — that is rekordbox's job on re-export.

**What has not been verified.** No one has yet imported an XML written by this app into rekordbox
and looked at the result — playlists, cue points or beat grids. The cue-point format is the
documented one, but hot cues past the third slot and the cue colours are unconfirmed. Whether
rekordbox re-analyses your tracks after an import is not known. The routes were built and tested
against synthetic files, one small real export (six tracks, from
[pyrekordbox](https://github.com/dylanljones/pyrekordbox)'s test data), and the shape of one real
casualty; **none has been run against a large real library or a real stick that was damaged
again.** Reading cue points from Engine DJ and from analysis files follows published descriptions
of those formats and has not been checked against a real library that has cues. The cue archive in
backups, and the media keys, are likewise unverified on real hardware: the archive was tested with
synthetic analysis files, and whether a media key reaches a track the app decodes itself (AIFF,
WAV) is the browser's decision.

If you have a drive like that and are willing to say what happened, that is the most useful
feedback there is — see [Please send feedback](#please-send-feedback).

### Backups, and putting one back

The better time to find out you need a backup is before the drive breaks. **Backups**, in the
sidebar footer beside Recovery, keeps copies of your library on the stick itself: the library
for older players (`export.pdb`, `exportExt.pdb`) and, if the drive has one, the library for
newer players, OneLibrary (`exportLibrary.db` with its `-wal` and `-shm` files, taken, checked
and restored together as one set — the `-wal` can hold changes the `.db` does not yet). Backups
made by earlier versions hold only the two `.pdb` files and still restore; restoring one leaves
a OneLibrary on the drive exactly as it is.

- **Two copies of every backup**, in two different folders — `RBXPLORER_BACKUPS/` at the
  drive root and `PIONEER/rekordbox/RBXPLORER_SAFETY/` — so losing one folder does not lose
  the history. Every copy is read back and checked against its SHA-256 before it counts.
- **Several backups**, newest first, 10 by default (3 to 20). Old ones are deleted only after a
  new one has been checked, and never the one just made.
- **A copy proves a match, not that the library was any good**, so every backup is also judged on
  its own. If the library looks wrong (empty, unreadable, or well under the track count of your
  last sound backup), it is still copied as evidence, **nothing older is deleted**, and Backups
  says what looks wrong. At the 20-backup ceiling, such a backup is refused rather than pushing a
  good one out. Each backup in the list shows its verdict.
- **Restore this backup** asks first, says which files it will replace, saves what is on the
  drive now as a new backup, checks the restored files by reading them back, and puts the old
  ones back if that check fails. A backup that fails its checksum is refused and the library
  on the drive is left alone. So is one whose library is **worse than what is on the drive** (an
  empty or damaged copy over a working library); the only way past is a separate
  **Restore it anyway** step that spells out the consequence. Restoring a OneLibrary backup that has no `-wal`/`-shm` removes
  a leftover one from the drive (after saving it), so an old journal is not applied over the
  restored library.
- **Download as .zip**, so a copy can live somewhere that is not the drive — both copies are on
  the stick, so a stick that fails takes them with it. The zip includes the OneLibrary files.
- **Cue points and beat grids, optionally** (setting **Keep cue points and beat grids with each
  backup**, off by default). A backup then also gets `analysis.zip` in both backup folders: every
  track's `ANLZ0000.DAT` whole, and each `ANLZ0000.EXT` cut down to its cue sections, with no
  waveforms; capped at 128 MB, and a library over the cap is skipped with a note. It is **not**
  part of Restore: restoring puts the library files back, never cues. Recovery reads cues from the
  newest such archive only when the drive's own analysis files gave none, and says which backup's
  date they come from and that anything set since is not there. A failed archive never fails the
  library backup. Not tried on a real stick or real analysis files with cues.
- **Automatic backups**, off until you turn them on: when you open the drive and its library
  has changed since the last backup, one is saved. An unchanged library never adds a copy (a
  change to cues alone does not trigger one).
  If it fails, the library still opens and a message says the backup did not happen and why.
- If the library will not open at all, **Backups** is on the error screen too.
- A plain-text `WHATTODOIFTHISWENTTOSHIT.txt` at the drive root explains how to restore by hand
  with only a file manager.

**What this app writes to a drive, in full:** only when automatic backups are on or you press
a button in Backups — the two backup folders above (including `analysis.zip` if you turned that on), that note, a rescue
folder `RBXPLORER_BACKUPS/RESCUE_<date>/` when you press **Save the rescue to this drive** (after a backup), and, when you confirm a
restore, the library files that backup holds in `PIONEER/rekordbox/` — any of `export.pdb`,
`exportExt.pdb`, `exportLibrary.db`, `exportLibrary.db-wal`, `exportLibrary.db-shm`. Nothing
else on the drive is ever written, and deletion happens only inside the two backup folders
(plus, in a restore: a leftover `exportLibrary.db-wal` / `-shm` the chosen backup does not
have, removed after being saved, and, if a restore fails its check, a library file that
restore itself had just created). Your music is only ever read.

Backups need to write to the drive, which only **Chrome, Edge and Opera on a computer** can
do. Firefox, Safari and phones open the drive read-only; there, Backups says so and still lets
you look at, verify and download backups that are already on it.

## Moving a library to another drive

A rekordbox collection XML lists every track by absolute path. Move the music, rename the
drive, or carry the XML from a Mac to a PC, and rekordbox imports your playlists with every
track missing.

**Point an XML at a new drive**, on the opening screen, reads
the XML, shows you where its tracks currently live and how many are under each location,
and rewrites the front of those paths — `D:/Music/` to `E:/DJ/`, `/Volumes/OLD/` to
`/Volumes/NEW/`. You download a new file; **the original is not modified**, and everything
outside the changed paths is byte-for-byte identical. It needs no drive, so it works on a
phone. Requested in [#10](https://github.com/CarlosFranzetti/rekordbox-explorer/issues/10).

## Thank you, beta testers

This is a beta, and the people using it are the test team. Specifically:

- **The 31 of you who starred the repository** — seven on one day in January 2026, and a
  steady trickle since. That is how we know it is being found.
- **[@DRCRecoveryData](https://github.com/DRCRecoveryData)**, who asked in
  [#10](https://github.com/CarlosFranzetti/rekordbox-explorer/issues/10) for a way to
  re-root track locations onto another drive. That request is now the relocation tool above.
- **Everyone who opened it in Safari, Firefox or on a phone.** Those were exactly the places
  it was weakest: folders could not be opened and the player stayed silent. Both are fixed
  in this release because that is where people were actually using it.

### Please send feedback

It decides what gets built next. Thirty seconds is enough:

- **[Something broke](https://github.com/CarlosFranzetti/rekordbox-explorer/issues/new?template=bug_report.yml)** —
  say which browser and device, and paste the message you saw. If the app shows *This
  screen crashed*, tap **Copy error details** and paste that; it is everything a fix needs.
- **[Something is missing](https://github.com/CarlosFranzetti/rekordbox-explorer/issues/new?template=feature_request.yml)** —
  tell us what you were trying to get done. "I was at a gig and needed to…" is the most
  useful sentence you can write.

Please **do not attach `export.pdb`** or anything else from your drive to a public issue —
it contains your whole library. If a file is needed, we will ask.

### What we are looking at next

Waveforms and cue points on the scrubber (the data is already on every stick, and the app can now
read the analysis files — it just does not draw them yet), lock-screen
and headphone-button control, shuffle and repeat, total playlist time, and — the big one —
**building playlists from a phone**. Which of these matters to you is exactly the feedback
we are asking for. The full list is in [`roadmap.md`](roadmap.md).

## Project state

Two branches, on purpose:

| Branch | What | Status |
|---|---|---|
| **`main`** | The **viewer** described above, plus on-drive backups and restore | ✅ Live |
| **`for-later`** | The **playlist editor**: create/edit playlists and write them back to the USB, with dual verified on-drive backups, a verified write pipeline with automatic rollback, a cross-drive device registry, six export formats, and 276 tests | ⏸️ Built, then rolled back from production. Parked pending diagnosis. |

The editor release was merged, deployed, and rolled back after issues in production. The
work is intact on `for-later`; nothing was lost. What is known, what is suspected, and
what has to happen before it re-lands is written up in **[`memorystate.md`](memorystate.md)**
and **[`roadmap.md`](roadmap.md)**.

A crash on `main` no longer leaves a blank page: it shows what happened, says what protects
your drive (this build writes to one only for backups and restores), and offers the error text
to copy. **That text is worth more than any bug
report** — it is the one thing that was missing when the editor was rolled back.

## Documentation

| | |
|---|---|
| [`memorystate.md`](memorystate.md) | Current state, decisions with reasons, landmines. **Start here.** |
| [`memory.md`](memory.md) | The full context dump behind it — what was tried, what failed first, which beliefs were wrong. Read when something above looks arbitrary. |
| [`roadmap.md`](roadmap.md) | What's missing, and which branch each item belongs on |
| [`CHANGELOG.md`](CHANGELOG.md) | What changed, by date |
| [`docs/SHORTCUTS.md`](docs/SHORTCUTS.md) | Every key, why it was chosen, what was and was not checked |
| [`docs/RELEASE-1.0.md`](docs/RELEASE-1.0.md) | The checks, with hardware, that stand between b0.9 and 1.0 |
| [`docs/transcripts/`](docs/transcripts/README.md) | The working conversation behind these releases, with private details removed |
| [`docs/MOBILE-PLAYLISTS.md`](docs/MOBILE-PLAYLISTS.md) | Making playlists from a phone: what blocks it, three routes, and when a native app is and is not worth it |
| [`database.md`](database.md) | Which Pioneer databases we read/write and why — the case for and against each |
| [`research_playlistHelp.md`](research_playlistHelp.md) | Full `.pdb` format reference and the corruption analysis |
| [`prd.md`](prd.md) · [`trd.md`](trd.md) | Product scope · architecture |
| [`PRIVACY.md`](PRIVACY.md) · [`SECURITY.md`](SECURITY.md) · [`CONTRIBUTING.md`](CONTRIBUTING.md) | |

## Development

```bash
npm install
npm run dev      # http://localhost:8080
npm run build
npm test         # 695 tests in 60 files on main
```

React 18 · Vite · TypeScript · Tailwind · shadcn/ui. No backend, no accounts. The binary
parser is hand-written against the
[crate-digger](https://github.com/Deep-Symmetry/crate-digger) Kaitai spec, and so are the
AIFF and WAV decoders — there is no audio library in the dependency tree.

`npm run dev` then open `/preview.html` to see the player against fixture tracks, without
needing a USB plugged in.

## Privacy

Your library never leaves the browser. The hosted build loads Vercel's analytics script
for anonymous page-view counts — details in [`PRIVACY.md`](PRIVACY.md).

## Support the project

Free, no accounts, never uploads your data. If it saved you a headache:

| | |
|---|---|
| **PayPal** | [paypal.me/losfiesta](https://paypal.me/losfiesta) |
| **Cash App** | [$hypedrum](https://cash.app/$hypedrum) |

## Credits

The `.pdb` format was reverse-engineered by [@henrybetts](https://github.com/henrybetts),
[@flesniak](https://github.com/flesniak) and
[Deep Symmetry](https://github.com/Deep-Symmetry/crate-digger). This project would not
exist without their work.

Not affiliated with, endorsed by, or supported by AlphaTheta / Pioneer DJ.
`rekordbox` is their trademark.

## License

MIT — see [`LICENSE`](LICENSE).
