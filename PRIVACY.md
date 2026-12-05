# Privacy

## Your library never leaves your browser

`export.pdb` is read with the File System Access API and parsed in JavaScript on your
machine. There is no server, no upload endpoint, and no account. Track names, playlists,
file paths and drive contents are never transmitted anywhere.

Verify it yourself: open DevTools → Network, load a drive, and watch. Nothing goes out.

**Firefox and Safari call it an "upload". It is not one.** Those browsers have no folder
picker, so on `main` the drive is opened through a directory input, and the browser's own
prompt asks whether to *upload* the folder. That is its word for letting the page read the
files. They are read in place, in your browser, exactly as in Chrome, and are not sent
anywhere. The same goes for **Add audio** on a phone and for the XML relocation tool: the
file is read locally, and the result is a download generated in your browser.

**Audio is no exception.** Playing a track reads that file from your drive into browser
memory and decodes it there — AIFF and some WAV variants are decoded by code in this app,
because no Chromium can play them. The audio is never uploaded, streamed, or sent to a
codec service, and nothing is cached to disk.

**Recovery and Rebuild read more of your drive, and send none of it anywhere.** To rebuild from
your music files the app reads each track's tags (only the header of each file, not the audio),
the analysis files in `PIONEER/USBANLZ` (beat grids, cue points), the database files (`export.pdb`,
OneLibrary, Engine DJ's `m.db`) and, if you picked them, individual files from your phone. The
result is a rekordbox XML generated in your browser and offered as a download. None of this
touches the network (there is no network call in those modules), and none of it writes to your
drive; a phone that you pick files on copies them into the browser's own storage first, which is
the phone's doing and stays on the phone.

## What is stored locally

**On the live site (`rekordbox-explorer.vercel.app`)** the only thing stored is
`localStorage`:

| Where | What | How to clear |
|---|---|---|
| `localStorage` | Theme, text size, column layout, player volume (`rekordbox-volume`), and your backup choices (whether automatic backups are on, how many to keep, whether to keep cue points and beat grids with each backup: `backupCues`) | Clear site data in your browser |

Nothing else is stored in your browser; the live build uses no IndexedDB.

**What it writes to your USB drive.** By default, nothing: a drive is opened read-only. It writes
only if you switch automatic backups on, press a button in **Backups**, or press **Save the rescue to
this drive** (or **Save to a drive** for a rescue zip), and then only:

| Where on the drive | What | When |
|---|---|---|
| `RBXPLORER_BACKUPS/` and `PIONEER/rekordbox/RBXPLORER_SAFETY/` | Copies of `export.pdb`, `exportExt.pdb`, and — when the drive has them — `exportLibrary.db` with its `-wal` and `-shm` (backups), each with a small `backup.json`, and, only if you turned on **Keep cue points and beat grids with each backup**, an `analysis.zip` of your tracks' analysis files (cue points and beat grids) | Automatic backups on, or **Back up now** |
| `RBXPLORER_BACKUPS/RESCUE_<date>/` | A rescued library: `library.xml`, `WHAT-TO-DO.txt`, `report.txt`, `rescue.json` (the rescue's verdict and library, and a checksum of each file). A backup of the library files as they were is made first, as above | Only when you press **Save the rescue to this drive**, or **Save to a drive** after opening a rescue zip |
| `WHATTODOIFTHISWENTTOSHIT.txt` at the drive root | Plain-text instructions for restoring by hand | Whenever a backup is made, deleted or restored |
| `PIONEER/rekordbox/` library files: `export.pdb`, `exportExt.pdb`, `exportLibrary.db`, `exportLibrary.db-wal`, `exportLibrary.db-shm` | The ones in the backup you chose are replaced with its copies; a leftover `exportLibrary.db-wal` / `-shm` that the backup does not have is removed | Only when you confirm **Restore this backup**; what was there is saved as a new backup first |

It deletes files only inside the two backup folders (old backups, or one you delete, or a rescue
folder that did not check out after saving) — plus, in a
restore, a leftover `exportLibrary.db-wal` / `-shm` that the chosen backup does not have (saved
first), and, if a restore fails its check on a drive that had no library file there before, the
half-written file that restore itself had just created. It never
writes to your music, your artwork or your original analysis files (the `analysis.zip` is a copy of them), and it writes to the OneLibrary
database only when you confirm a restore of a backup that holds it. Backups
stay on the drive; the app never uploads them — **Download as .zip** saves a copy to your own
computer, and that is the only way one leaves the drive. A rescue zip is likewise made in your
browser and saved to your own computer; nothing is uploaded.

**The editor build** (the `for-later` branch, not currently deployed to the live site) adds
two more, because it can write playlists back to a stick:

| Where | What | How to clear |
|---|---|---|
| `IndexedDB` | Device registry: drive names, track/playlist counts, and a title/artist/album index per drive, for cross-drive search | My drives → Clear all |
| Your USB drive | Backup snapshots and `WHATTODOIFTHISWENTTOSHIT.txt` | Backups & recovery → delete, or remove the folders by hand |

All of it stays on your device. None of it is synced.

## The one network call

The hosted build at `rekordbox-explorer.vercel.app` loads
[Vercel Analytics](https://vercel.com/docs/analytics/privacy-policy), which records
anonymous page views: page path, referrer, user agent, and coarse country from your IP.
No cookies, no cross-site tracking, and **no library data** — it fires on page load and
knows nothing about your drive.

To avoid it entirely: block it in your ad blocker, or run the app locally with
`npm run dev`. To remove it from a fork, delete the `<Analytics />` element in
`src/App.tsx`.

## Permissions

The live site asks for **read** access when you pick a drive. It asks for **write** access only
in two cases: if you have switched automatic backups on, your browser's single "edit files"
prompt appears when you pick the drive; otherwise, it appears when you press **Back up now**,
**Restore** or **Delete** in Backups. Declining leaves the drive untouched. Permission lasts
for the session; the browser asks again next time. Firefox, Safari and phones cannot write to
a drive at all, so they are never asked.

The editor build (`for-later`) asks for write access the first time you save a playlist.

## Reporting

Found something that contradicts this document? Open an issue. That is a bug.
