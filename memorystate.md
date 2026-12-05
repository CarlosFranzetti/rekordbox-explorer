# Memory State

Everything a cold reader — human or agent — needs to pick this project up without
re-deriving it. **Read this first.**

This file is the *curated* record: edited, tight, the version you cite. The raw context
behind it — what was tried before it worked, the exact failure shape of the drive that was
recovered, the beliefs that turned out wrong — lives in [`memory.md`](memory.md). Read that
when something here looks arbitrary and you want to know why.

**Updated:** 2026-12-05 (evening) · **Live version:** b0.9 — `0.9.0-beta`, the viewer ("beta 0.9", nearing 1.0; 1.0 is gated on the not-verified list in §1x–§1aa, not on more features) · **Parked version:** 0.3.0 (editor)

---

## 1. Where things stand right now

| | |
|---|---|
| **Production** | `rekordbox-explorer.vercel.app` — the **viewer**, current with `main`. The Instant-Rollback pin is gone; pushes auto-promote again. |
| **`main`** | The stable viewer, plus everything added since the rollback: drive compatibility check, OneLibrary reading, USB recovery, audition player, on-drive backups and restore, and (2026-12-05) the recovery routes of §1u, and (evening) shortcut keys (§1x), volume (§1y), backup safety (§1z), keyboard access (§1aa) |
| **`for-later`** | The full playlist-**editor** release, parked and unmerged, kept in step with every `main` feature above |
| **PR #9** | Merged, then rolled back. History intact. |

`main` passes its suite: **695 tests in 60 files**, build clean, as stated in the evening brief of
2026-12-05 (`npm test` is the authority; a number here goes stale within a day; this documentation
pass did not re-run it). Earlier that day it was 579 in 53 files on `bedeb85`, and one of four runs
showed a single failing test that did not reproduce in the next two; which test was not captured —
treat the suite as possibly timing-sensitive under load.
`for-later` was recorded at 276 and was **not** re-run on 2026-12-05. A push to `main` reaches
production only if it passes `tsc` as well as the tests — see §1w.

**`main` is ahead of `for-later` as of 2026-12-01.** The crash screen and boot screen
(§1h) are on both. Four things landed on `main` only and are *not yet ported*: the player
working outside Chrome (§1i), the XML relocation tool (§1j), the parser no longer dropping
tracks over one implausible field (§1k), and the landing-screen feedback link. Porting
them is roadmap P2. As of 2026-12-04 `main` also has on-drive backups and restore (§1l),
ported from `for-later` and hardened there first; the hardening should flow back.

**As of 2026-12-05 `for-later` has none of the 2026-12-04/05 recovery work.** None of
`lib/device.ts`, `lib/library-damage.ts`, `lib/anlz/`, `lib/tags/`,
`lib/recovery/{from-files,pdb-salvage,rebuild,engine-blobs}.ts`, `RebuildFromDriveDialog` or the
real-export fixture exists there (checked against `origin/for-later` at `d9ad833`), and its
`recovery/assess.ts` still measures a file against `next_unused_page` — the bug §1v describes. The
porting list is in `roadmap.md` P2.

### How we got here

1. The editor release (PDB writer, backups, commit pipeline, device registry, exports,
   parser rewrite, 155 tests) was built, merged as PR #9 (`30d7ec3`), and deployed.
2. Vercel built it fine — `dpl_CZJ44hd6` went `READY`.
3. **The user hit issues in production and used Vercel Instant Rollback.** The specific
   symptom was never captured. This is the single biggest open question in the project.
4. To match git to reality, `main` was reverted **forward** to the `53fc8af` tree
   (force-push is blocked by a repo ruleset, and a forward revert is better anyway —
   auditable, and re-landing is one `git revert`).
5. The original scaffold icons were replaced with the hard-drive-in-a-circle mark.

### Instant Rollback pinned the production alias — resolved 2026-09-01

For a long stretch after the rollback, new deployments built and went `READY` but were
**never promoted**: Instant Rollback holds the production alias on the deployment it
rolled back to, and nothing in the Vercel UI says so on the deployment page. Every push
to `main` looked successful and changed nothing for users.

**That pin has since been lifted and pushes auto-promote again.** Verified by fetching
`rekordbox-explorer.vercel.app` and finding the current build's CSS — not by reading a
status field, because the deployment record listed the production alias while the pin was
still in force.

If it ever recurs, the symptom is a large `age:` header and stale HTML on the live URL
while a newer deployment sits `READY`. The fix is **Promote to Production** on that
deployment, or `vercel promote <deployment-url>`. The check that actually settles it is
fetching a hashed asset from the live domain and looking for something only the new build
contains.

---

## 1b. Deployment topology

Verified 2026-09-01 against the Vercel API and by fetching both URLs. Project
`prj_wy7F1HyK98thD0ggXxb8JaHMAkWV`, team `team_2sVeVCDGjXW2eMc1O6Qr78l5`.

| Target | Branch | URL | State |
|---|---|---|---|
| **Production** | `main` | `rekordbox-explorer.vercel.app` | ✅ auto-builds **and promotes**; serving current `main` |
| **Preview** | `for-later` | `rekordbox-explorer-git-for-later-carlosfranzettis-projects.vercel.app` | ✅ auto-builds, `READY`, `noindex` |

Four git branches exist on the remote:

| Branch | Role |
|---|---|
| `main` | Stable viewer. Deploys to production automatically. |
| `for-later` | Parked editor release. Auto-deploys to the branch preview alias above. |
| `claude/rekordbox-playlist-export-7wndye` | Stale working branch, superseded by the two above. Safe to delete. |

**`for-later` needed no configuration to get a preview URL.** Vercel builds a preview for
every pushed branch by default, and gives each branch a stable alias of the form
`<project>-git-<branch>-<owner>.vercel.app` that always points at that branch's newest
build. Push to `for-later` and the preview updates itself.

### Public access: production is open, every preview is gated

The project has **Vercel Deployment Protection** on:

```
ssoProtection:      { enabled: true, deploymentType: "all_except_custom_domains" }
passwordProtection: disabled
trustedIps:         disabled
custom domains:     none — only *.vercel.app hostnames
```

Do not read `all_except_custom_domains` literally — it does **not** mean "everything that
isn't a custom domain is gated." Probing all three hostnames settles what it actually does:

| Hostname | Response |
|---|---|
| `rekordbox-explorer.vercel.app` — the production domain | `200`, full HTML, `x-vercel-cache: HIT`, no auth challenge |
| `rekordbox-explorer-git-main-…vercel.app` — branch alias | `302 → vercel.com/sso-api`, `x-robots-tag: noindex` |
| `rekordbox-explorer-git-for-later-…vercel.app` — branch alias | `302 → vercel.com/sso-api`, `x-robots-tag: noindex` |

That is exactly Vercel's **Standard Protection**: the *production domain* is exempt;
deployment URLs, branch aliases and previews are all gated. The `.vercel.app` production
alias counts as exempt alongside any custom domain.

So: **anyone can use the live app. Nobody outside the Vercel team can open the preview,
and the preview will never be indexed** — which is the right default for a branch carrying
an un-diagnosed rollback.

To share the preview with a specific person without turning protection off, use Vercel's
per-deployment **Share** link (it mints a `_vercel_share` token) rather than flipping the
project setting.

Sanity-check any of this in a private/incognito window — one second, no API archaeology.

### Analytics: script present, collection off

`<Analytics />` from `@vercel/analytics/react` is mounted in `src/App.tsx` on **both**
branches, and `vitals.vercel-insights.com` is allowed in the `connect-src` CSP in
`vercel.json`. So the beacon fires from both deployments.

But **Web Analytics is not enabled on the Vercel project** — the API returns
`404 Web Analytics not found` (re-checked 2026-11-30, same answer), and a local build logs
*"Failed to load script from /_vercel/insights/script.js. Be sure to enable Web
Analytics"*. The owner reports seeing traffic from many countries; that is most likely the
project's **Observability / request** view, which an agent cannot read either. No visitor
figure in this repository is measured — do not write one down as if it were. Beacons are sent and dropped; no data is being retained for
either deployment. Enabling it is a dashboard action with no API/MCP equivalent:
**Vercel → Project → Analytics → Enable**. It covers production and preview together;
there is no per-deployment switch.

Note the interaction with protection: once enabled, production would record real public
traffic, but the previews would only ever record logged-in team members — so preview
numbers will look near-empty by design, and that is not a bug.

---

## 1c. Solved: "Invalid number of tables: 1179011393"

A user hit this on production. **It was not a bug in the parser and nothing was
corrupt — they picked the wrong file.**

`1179011393` is `0x46464941`, which little-endian is the ASCII bytes **`AIFF`**.
An AIFF file is `"FORM"`, a 4-byte size, then `"AIFF"` at offset `0x08` — exactly
where the PDB header keeps its table count. The parser read an audio file and
faithfully reported what it found there.

This is a mobile-shaped failure. iOS has no File System Access API, so the app
falls back to a bare file input and the Files app offers the user their music.

Fixed 2026-08-27 by `src/lib/file-sniff.ts`, which identifies a file from its
magic bytes before parsing and says what it actually is (AIFF, WAV, MP3, FLAC,
M4A, Ogg, ZIP, PDF, image, XML, plain SQLite, or an encrypted OneLibrary
database). The file input also carries an `accept` hint now, but iOS ignores it
freely, so the byte check is the real gate.

**The general lesson is worth more than the fix**: a validation error that
echoes a raw parsed number is unactionable. Say what the file is.

---

## 1d. OneLibrary works — reading *and* writing

Verified 2026-08-27 against a real encrypted export. This reverses the roadmap's
long-standing "deliberately not doing: writing Device Library Plus".

**The whole chain runs in the browser with WebCrypto only** — no WASM, no native
module, no server:

```
exportLibrary.db → decrypt (WebCrypto) → SQLite read → edit playlists
                 → rebuild → encrypt (WebCrypto) → verify → drive
```

Parameters, all confirmed by decrypting a real file (25 pages in 155 ms):

| | |
|---|---|
| Cipher | AES-256-CBC, no padding |
| Page size | 4096, **reserve 80** = 16-byte IV + 64-byte HMAC-SHA512 |
| KDF | PBKDF2-HMAC-SHA512, 256,000 iterations, 32-byte key |
| Salt | first 16 bytes of the file, in the clear |
| Passphrase | supplied as a **string**, never as a raw hex key |

That last row is the classic integration mistake: `PRAGMA key = 'abc…'` works
where `PRAGMA key = "x'abc…'"` fails, because the hex form tells SQLCipher to
skip the KDF entirely.

### The safety model is necessarily different here

The PDB writer's invariant 1 — *a write only ever appends* — **cannot hold for
SQLite**. Changing one value can change its serial type (a rating of 0 takes
zero bytes, a rating of 5 takes one), which grows the record, re-lays-out the
page, and can split the b-tree. So OneLibrary writes rebuild the whole file.

Invariants 2-6 still apply and matter more because of it. The compensating
control is that `applyPlaylistChanges` **decrypts and re-reads its own output**
before returning, so a database that would not open is caught in memory, before
anything goes near a drive.

### Bug caught by a test, worth remembering

The first writer silently renumbered `category_id` 26 → 21. Cause: an
`INTEGER PRIMARY KEY` column *is* the rowid — SQLite stores NULL in the record
and recovers the value from the b-tree key — and the writer defaults a missing
`__rowid` to the row's position. Any table with gaps in its ids got renumbered,
breaking every reference to it. Fixed by pinning `__rowid` from the declared id
during the snapshot. The test that caught it asserts every table *except* the
two playlist tables is unchanged; keep it.

### Still to wire up

*Corrected 2026-12-05: this section used to say the app did not read OneLibrary at all.*
`useRekordbox` does read it (`readOneLibraryFromDrive`, in `useRekordbox.ts`), including as the
fallback when `export.pdb` is damaged (§1t). Still unwired: OneLibrary **writes** do not go through
`commitPlaylists` (`for-later`), and the WAL warning is returned but never displayed. See
roadmap P7.

### The WAL trap

rekordbox leaves most of a fresh export in the write-ahead log — a 118 KB
`exportLibrary.db` beside a 1.1 MB `exportLibrary.db-wal` is normal. Opening the
main file alone reports a nearly empty library **with no error at all**. We
cannot replay a WAL, so `loadOneLibrary` takes the `-wal` size and returns a
warning. Displaying it is not optional; a silently-truncated library is worse
than a visible failure.

### Provenance

The SQLCipher and SQLite layers are vendored verbatim from
[v1vendi/onelibrary](https://github.com/v1vendi/onelibrary) (MIT), kept as
unmodified `.js` with types alongside so upstream fixes apply as a clean diff.
See `docs/THIRD-PARTY.md`.

---

## 1e. Mobile layout: one layout, not a phone variant

Settled 2026-08-27 by the person who actually uses this on a phone, and it
contradicts both the conventional wisdom and an earlier code review.

`for-later` had "fixed" mobile by putting the playlist tree behind a hamburger
below 768px and cutting the track table to three flexible-width columns. On a
real phone that renders as **a single stretched Title column with no playlists
visible** — the flexible widths collapse whenever artist/album are empty. The
2026-08-14 review had called `main`'s unconditional `ResizablePanelGroup` the
bug and this drawer the fix. That was backwards.

**The rule now: a phone gets the same layout as a desktop.** Playlists beside the
tracks, the full column set, horizontal scroll to reach the rest. The panel is
resizable, so anyone who wants a full-width table can drag it there.

Reasoning worth keeping: the playlist tree *is* the app — hiding it costs a tap
on every navigation — and BPM is exactly what someone checks on their phone. The
generic mobile pattern optimises for content-first reading, which this is not.

Pinned by `src/components/LibraryView.mobile.test.tsx`, which asserts at 390px
that playlists render, no hamburger exists, and the column count matches desktop.
Do not "optimise mobile" past those tests without asking.

**⚠️ This was only ever half-true of `main`, and it took until 2026-10-26 to notice.**
`main` got the panel layout — no hamburger, playlists always visible — but never the
column half: it still carried a `MOBILE_COLUMNS` array that swapped in Title/Artist/Album
below 768px, and it never had the pinning test. So the branch *in production* collapsed to
three columns on a phone while this section claimed otherwise. Found by rendering the
preview at 390px and reading the actual `<th>` list rather than trusting the prose.

**Fixed the same day.** `MOBILE_COLUMNS` and the flexible-width path are gone; one column
set at every width, `table-fixed`, scrolling sideways. The test was ported across — on
`main` it runs on `src/test/render.tsx` rather than `@testing-library/react`, which `main`
does not depend on. Measured in headless Chromium at 390px: 3 columns before, 9 after
(Key included).

The lesson generalises past this one bug: **a doc asserting that a test pins a decision is
worth nothing until you check the test exists on the branch you are standing on.**

---

## 1f. A real drive was recovered — what worked

2026-08-27. A drive pulled without ejecting. All 52 playlists came back. The
technique generalises, and is now shipped as **Attempt USB recovery**.

### The diagnosis

All three rekordbox databases stopped at **exactly 32 KB**:

| File | Pages written | Declared | Present |
|---|---|---|---|
| `EXPORT.PDB` | 8 | 184 | 4.3% |
| `exportExt.pdb` | 5 real | 21 | 24% |
| `exportLibrary.db` | 9 (122 pages all-zero) | 131 | 7% |

Three separate files stopping at the same round number is the signature: the OS
flushed one write buffer per file and the drive went away. `exportLibrary.db` had
already been *extended* to its full 131 pages — the size was right — but 122 of
them were literally zeros.

**This is the distinction that matters: the data was absent, not corrupted.** No
repair tool can help. Saying "your file is corrupt" sends someone hunting for one
that cannot exist.

`export.pdb`'s `playlist_tree` starts at page 15 and `playlist_entries` at 17 —
both past the 8-page cutoff, which is why the playlists were unrecoverable there.

### What actually recovered it

**`Engine Library/Database2/m.db`** — 616 pages of a declared 620. **99.4%
intact**, because Engine was last written four days before the incident.

Two things made it readable:

1. **A forgiving b-tree walker, not a SQLite engine.** `sqlite3` refuses a
   truncated file outright (`database disk image is malformed`); the pure-JS
   walker reads whatever pages survived. That difference is the entire recovery.
2. **Engine is plain, unencrypted SQLite** — no key, no WAL games.

Result: 721 tracks, 52 playlists, 1,391 entries, zero orphans.

**Proof it was the same library:** every Engine track carries
`pdbImportKey = 7839`, which is exactly the `sequence` in the damaged
`export.pdb`. Engine had imported from that very file.

### Why the output is rekordbox XML, not a rebuilt export.pdb

Tempting, and wrong. A from-scratch PDB means synthesising every table with
correct DeviceSQL string offsets, and there is no way to validate the result
short of a CDJ. "It parses in our own reader" is not "a player accepts it in a
booth." rekordbox XML is documented and supported, and importing it makes
rekordbox write both device databases itself, reusing the ANLZ already on the
drive. One extra step, and correct.

### Techniques now encoded in `src/lib/recovery/`

- **Header-vs-size check** — PDB: the last page any table uses, plus one, times `len_page`
  (**not** `next_unused_page`, which counts reserved page numbers — §1v; this line said
  otherwise until 2026-12-05); SQLite: header page count at offset 28. Catches truncation.
- **All-zero page census** — separates *unwritten* from *damaged*, which changes
  the advice completely.
- **Journal / `-wal` handling** — a **zero-length** `-journal` means the
  transaction committed and there is nothing to roll back (that was the case
  here). A non-empty one means a write was in flight. Neither can be replayed
  in a browser, so we say so rather than silently reading half a transaction.
- **OneLibrary decrypt then assess** — encryption hides blank pages entirely, so
  the assessment must run on the *decrypted* image.
- **Engine DJ as an alternate source** — the key insight: don't repair a broken
  library, find an intact one.
- **Score by playlists recovered, then tracks.** Playlists are what cannot be
  rebuilt by re-scanning a folder of audio.

### The rule worth remembering

**A drive rarely loses every library at once.** They are written at different
times by different software; whichever was open when the drive vanished loses
its unflushed pages, and the others are untouched. Recovery is a search problem,
not a repair problem.

---

## 1g. Audition player: the browser is the hard part, not the audio

2026-09-01, shipped on both branches. `src/lib/audio/`, `useAudition`, `PlayerBar`.

### Chrome cannot play AIFF, and Chrome is the only browser that can open a USB

Verified in headless Chromium, both routes: `canPlayType('audio/aiff')` returns
`""` and `decodeAudioData` throws `EncodingError`. Safari decodes AIFF happily and
has no folder picker. So on the one browser with the File System Access API this
app needs, the format most of a vinyl-leaning library is stored in is unplayable.

AIFF is uncompressed PCM in a chunked container, so `aiff.ts` decodes it directly —
arithmetic, not a codec. That is the difference between "auditioning does not work
for most of your library" and "it works". **Do not remove it as redundant.**

### Capability is probed, never hardcoded

Which formats fail varies by **build**, not just by browser: Chrome ships AAC, a
Chromium compiled without proprietary codecs does not, and *both report the same
empty string* from `canPlayType`. A hardcoded extension list is therefore wrong on
somebody's machine, and the failure mode is silence — the worst way to be wrong.
`formats.ts` probes once per extension and caches, resolving each file to `native`,
`decode`, or `unsupported`.

The decoders also serve as the fallback when native playback is advertised and then
fails anyway.

### Traps that cost real time

| Trap | What happens |
|---|---|
| **8-bit AIFF is signed, 8-bit WAV is unsigned** | Swap them and you get a loud DC offset, not a visible bug. Both directions are pinned by tests. |
| **Chunk headers declare the original length** | A file rescued off a dying drive is shorter than it claims. Decoders clamp to `bytes.length`, never to the header. Caught by the truncation test, not by inspection. |
| **`WAVE_FORMAT_EXTENSIBLE`** | The real format tag hides at `body + 24` inside a GUID; the visible tag is `0xFFFE` for everything. |
| **Buffer sources cannot pause** | Web Audio `AudioBufferSourceNode` is one-shot. Position is tracked with `startedAt`/`offset` and a fresh node is created on resume. |
| **`copyToChannel` vs `getChannelData().set()`** | The former trips TypeScript's `Float32Array` variance under this config. Use the latter. |

### Layout decisions, each made against a screenshot

- **Contents capped at `max-w-3xl`, surface full width.** Left alone the seek
  control stretched past 2000px on a wide monitor, where one pixel is a fifth of a
  second — precision nobody aims for, and it dominated the layout. The surface still
  spans the viewport so it reads as a bar. Below the cap the constraint does nothing.
- **A floating bordered card, not a full-bleed strip.** Inset from all four edges;
  12px + safe-area on a phone so it clears the home indicator, 8px on desktop.
- **The seek row is padded on both sides.** The 18px handle plus its 3px ring nearly
  fills its own row, so flush against the transport a thumb aiming for the scrubber
  hits the play button. Measured: 23px above the track, 20px below, ring 11px clear
  of the buttons.
- **`--player-h` is measured to the bottom of the viewport**, not from the bar's own
  height — the bar floats, so the table must clear the gap too — and re-published on
  resize because the offset is viewport-relative. It is measured rather than a
  constant because the bar grows when an error line appears.

`preview.html` + `src/preview-main.tsx` render the real `TrackTable` and `PlayerBar`
against ten fixture tracks so all of this can be checked without a USB. Vite only
builds `index.html`, so the harness never ships.

---

## 1h. A crash is no longer a blank page (both branches, 2026-12-01)

`AppErrorBoundary` wraps the app in `src/App.tsx`. A render error used to unmount the whole
tree and leave an empty document — indistinguishable, from outside, from a broken deploy,
and the leading explanation for why the rollback's symptom was never captured. The crash
screen says what state the drive is in, offers a reload, and puts the error, build and
browser in a box that can be copied from a phone, with a link to the bug template.

Three decisions worth keeping:

- **The reassurance is a prop, not a constant.** `main` passes *"Your drive is fine. This
  app only reads it"* because that is true of the viewer. The editor can write, so
  `for-later` says something different and equally true: nothing is being written now,
  and a save that was interrupted is covered by the backup every save takes first. No
  prop, no claim — pinned by a test.
- **`<Analytics />` has its own boundary with `fallback={null}`.** Page-view counting must
  never be able to take the app down.
- **A boundary cannot catch what happens before React mounts.** A module that throws at
  import (`react-resizable-panels` calling `matchMedia`, a bundle that half-loads) leaves
  `#root` empty. So `index.html` carries a static boot screen *inside* `#root` that React
  replaces; if nothing replaces it, CSS alone reveals "taking longer than it should" and a
  reload link after eight seconds. Verified in a real browser by blocking the entry script.

The build is identified by the hashed entry-script path rather than a baked-in version,
which would change every asset hash on every commit.

## 1i. The player was silent everywhere except desktop Chrome (`main`, 2026-12-01)

**The bug.** `useAudition.play()` returned early with only `setError` when there was no
drive handle, and `PlayerBar` renders nothing without a track. So on an iPhone, or in
Safari or Firefox — anywhere only `export.pdb` could be opened — tapping a track did
*nothing*: no bar, no message, no sound. It was reported as working three times before
anyone looked at it on a phone. The lesson is the one in §1g: check on the device.

**The fix has three parts.**

1. **Never silent.** The track is selected and the bar shown before anything can fail.
   With no audio available the bar says *"Only the library is open, not the music. Add
   Afterglow.aiff from your drive to hear it"* and offers **Add audio**. The error has a
   full-width row of its own — beside the transport on a phone it wrapped to seven lines.
2. **Loose audio** (`src/lib/audio/loose.ts`). Files picked by hand are matched to tracks
   by the last segment of the database path, **NFC-normalised and case-folded**: macOS
   writes decomposed names to a FAT stick, rekordbox stores them composed, and FAT ignores
   case. Without both, an accented title never matches and nothing says why. The track
   plays the moment its file arrives.
3. **A folder without the File System Access API** (`src/lib/virtual-fs.ts`). Firefox and
   desktop Safari have directory inputs. The `FileList` is wrapped in a read-only object
   with the same interface as a real directory handle, so discovery, the compatibility
   check, the file browser, recovery and the player all work unchanged. `create: true` is
   refused, so "never writes to the drive" holds on this path too.

**Traps.**

- Firefox and Safari word the directory prompt as an **"upload"**. The landing screen says
  plainly that nothing is uploaded; without that line the honest reading of the browser's
  own dialog is that the whole stick is about to leave the machine.
- A browser that ignores `webkitdirectory` hands back plain files with no relative paths.
  `looksLikeDirectoryPick` detects that and routes them down the single-file path.
- Resetting a file input empties its live `FileList`. Copy with `Array.from` first.
- Headless Chromium under a POSIX locale cannot read a file whose name is not ASCII. That
  cost a false alarm on the AIFF path; run browser checks with `LANG=C.UTF-8`.

Verified against a synthetic stick (generated database, real WAV and AIFF, one name stored
decomposed) in a desktop profile with the directory picker removed and in an iPhone
profile with only `export.pdb` opened. Not yet tried on a physical iPhone.

## 1j. Pointing an XML at another drive (`main`, 2026-12-01) — issue #10

`src/lib/xml-relocate.ts` + `RelocateXmlDialog`, on the landing screen because it needs no
drive and so works on any browser.

- **String surgery, never a DOM round trip.** Parsing and re-serialising reorders
  attributes and normalises quoting and line endings — it would rewrite a DJ's whole
  library to change one drive letter. Only the bytes of a matching `Location` prefix change.
- **Read with `FileReader` + `TextDecoder({fatal: true, ignoreBOM: true})`**, not
  `File.text()`, which drops a byte order mark and replaces invalid bytes. A file that is
  not valid UTF-8 is refused rather than silently damaged.
- Matching is exact except for the Windows drive letter, and a trailing slash is forced so
  `/Volumes/USB` cannot match `/Volumes/USB2`. A value with malformed percent-encoding is
  left alone and counted as unchanged.

Verified in a browser by diffing the download against the original: identical apart from
the changed prefixes, BOM and CRLF intact.

## 1k. The parser dropped whole tracks over one odd number (`main`, 2026-12-01)

`parseTrackRow` returned early — discarding the track from the library and every playlist —
when tempo exceeded 500 BPM, duration exceeded ten hours, or **bitrate exceeded 10,000
kbps**. A 32-bit 192 kHz WAV is 12,288 kbps, so genuine hi-res files vanished without a
word. Found by accident, when a test fixture with a bad tempo loaded one track short.

Now the implausible field is blanked and the track kept. This is the §2 rule — degrade,
do not throw — applied to a place nobody had looked. `for-later` uses a different parser
and needs the same audit.

---

## 1l. Backups and restore reached `main` (2026-12-04)

The owner asked for: *always back up the USB library on the USB, multiple backups, and a way to
recover if something goes wonky.* The vault from `for-later` (`src/lib/usb/`) was **ported, not
rewritten**; the PDB writer, `commit.ts`, the playlist editor and the device registry stay parked.

What `main` writes to a drive now, and only then: when **automatic backups are on** or a button
in **Backups** is pressed — `RBXPLORER_BACKUPS/`, `PIONEER/rekordbox/RBXPLORER_SAFETY/`,
`WHATTODOIFTHISWENTTOSHIT.txt`, and on a confirmed **Restore** the two library files. Every
place that said "this build only reads the drive" was changed (`App.tsx` crash reassurance,
`index.html` boot text, README, PRIVACY, SECURITY, CONTRIBUTING, CLAUDE.md, the recovery note,
`RecoveryDialog` wording). `src/lib/recovery/` is untouched and still strictly read-only.

Decisions, with reasons:

- **`autoBackup` is OFF by default** and is the one setting that changes how the picker opens
  (`readwrite`, one prompt, in the click that opens the folder). It is a shared store in
  `useSettings` because the picker code and the settings panel are different components.
- **A snapshot is skipped if *any* verified snapshot equals the live hashes**, not just the
  newest. The brief said "newest"; comparing against all is stricter and also covers a library
  put back by a restore, which equals an *older* snapshot. Either way rotation cannot be driven
  by repeated opens. A snapshot that matches but fails verification does not count.
- **No rotation on doubt** (`assessPdb` not `ok`, no tracks, under half the last backup's
  tracks): the snapshot is still taken — it may be the evidence — but older ones are kept, up to
  a hard ceiling of 20, after which the automatic backup is skipped with a message.
- **Restore cancels if the pre-restore snapshot cannot be made** (the editor build only warned).
  The one exception is a drive with no library files, where there is nothing to save.
- **`writeFileBytes` aborts a failed write instead of closing it.** The ported code closed the
  stream in its error path, which commits the half-written swap file over the original.
- **Unplugged is not "no backups".** A pulled drive and a missing folder are both
  `NotFoundError`; `isDriveReachable()` disambiguates in `listBackups`, `createBackup` and the
  auto-backup path.
- **Only `export.pdb` / `exportExt.pdb` are ever restored**, and snapshot ids that are paths are
  refused, because the manifest lives on a drive the app does not control.
- A restore reloads the library through the same folder handle (`reloadLibrary`) so the screen
  matches the drive; the dialog is also on the error screen so a library that will not open can
  still be restored.

Verified in headless Chromium against an Origin Private File System directory (real
`createWritable`), behind the production CSP: back up now → both vaults hold a verified copy;
reopen unchanged with auto on → no new snapshot; changed → exactly one; restore → byte-identical
with a pre-restore snapshot; a corrupted snapshot → refused, live file untouched. **Not** tested
on a removable drive. `backup.test.ts` and friends are in `trd.md` §7.

---

## 1m. Browse and play any folder — no rekordbox needed (`main`, 2026-12-04)

The file browser could list files but not play them, and was only reachable once a
rekordbox database had loaded; a plain folder of music ended at "Not a Rekordbox USB".

- **The landing screen offers "Browse and play any music folder"**, and the not-a-library
  state offers "Browse and play these files anyway" instead of a dead end.
- **There is no second player.** `src/lib/audio/folder-tracks.ts` turns the audio files of
  the folder on screen into `Track`s whose `filePath` is their path from the opened
  folder, with negative ids. The existing hook does the rest: both engines, seeking, the
  same messages. The folder on screen is the queue.
- **`status.filesOnly`** marks a library-less folder; `LibraryView` opens on the browser.
- Three routes in: the File System Access picker, a directory input (Firefox, Safari), and
  — where no folder can be picked at all, older iPhones — a plain multi-file input whose
  files become the contents of a virtual root.
- One hidden directory input serves both this and the library route, so a ref records
  which was asked for. It is set by **both** callers, because a cancelled pick fires no
  event that could clear it.

## 1n. A review of `main`, and what it found (2026-12-04)

A read-only review by a second engineer, each finding with a failing input. Fixed the same
day unless noted:

- **The SQLite walker had no limits.** A page pointing at itself overflowed the stack; an
  interior page listing one child a thousand times turned 16 KB into a million rows; a
  record claiming 300 MB allocated it. Each page is now visited once per walk and a record
  cannot be longer than its file. The key is public, so such a file is trivial to make.
- **A playlist whose folder row was missing vanished with everything in it.** Shown at the
  top level now; an undecodable name becomes "Untitled"; children are in player order.
- **The XML scan was quadratic** on tags that never close — 560 KB took 43 s. Linear now.
- A PDB table listed many times was walked once per listing; one unreadable page ended
  the walk of its table; a broken `exportExt.pdb` refused a good library.
- The per-row `console.error` calls in the parser are gone. A damaged file printed
  millions, and the console was the slowest part of the parse.
- **`main` had no parser tests**, which is how these survived. `rekordbox-parser.test.ts`
  now exists, on the fixture builder brought over from `for-later`
  (`src/test/fixtures/pdb-fixture.ts`, written independently of the parser).

**Not fixed, on purpose:** `react-router` 6 has open advisories whose fix is a major
version; only `/` and `*` are routed, so the exposure is small — roadmap P2. PDF export
uses jsPDF's built-in fonts, so Cyrillic, CJK and some Latin letters print wrongly —
roadmap P2. The remaining `npm audit` items are test tooling that never ships.

## 1o. Twenty thousand tracks (`main`, 2026-12-04)

Measured in a real browser on a synthetic 20,000-track library:

| | before | after |
|---|---|---|
| opening the library | 3.8 s | 0.2 s |
| frames per second while a track plays | 3 | 60 |
| typing 15 characters in search | 6.0 s | 0.1 s |

Two causes. **The position readout ticks on every animation frame, and each tick redrew
the whole table** — `useAudition` lives in `LibraryView`. `TrackTable` is now `memo`ised
and given stable props; the track list is memoised in `Index.tsx`, because a fresh array
on every render also made the table jump to its top whenever anything else changed.
**And all 20,000 rows were in the document.** Only the rows near the screen are drawn,
with two spacer rows keeping the scrollbar as it was. The row height is measured, since
it follows the font-size setting. Tables under 300 rows are drawn in full, as before.

The cost: the browser's own find-in-page cannot see rows that are not drawn. The search
box can.

## 1p. Test under the production headers (2026-12-04)

`vite preview` sends no Content-Security-Policy. Every audio format played there while
native playback was blocked in production, because the policy had no `media-src blob:` —
`default-src 'self'` covers media, and the player hands `<audio>` a blob URL. The owner
found and fixed it from a real device; the tests here could not have.

`scripts/serve-production.cjs` serves `dist/` with the headers from `vercel.json`. Browser
checks of the player go through it. Parallel agents each need their own port (third
argument): two of them shared one, and one spent a while testing the other's build.

## 1q. Decoded audio starts at once (`main`, 2026-12-04)

AIFF and the WAV variants a browser refuses used to be read **whole**, decoded whole, and
only then played: seconds of silence for a 100 MB file off a USB stick, and about three
times the file's size in memory.

Now `src/lib/audio/pcm-stream.ts` reads the header alone to find where the samples are,
and `useAudition` reads about one second, starts it, then keeps 15–20 seconds scheduled
ahead in five-second pieces. Each piece's start time is computed from its **frame index**,
not the clock, so the pieces are contiguous to the sample. Seeking stops what is scheduled
and reads from the new byte offset.

Measured on a 10-minute 24-bit AIFF (159 MB), local disk, three runs each:

| | before | after |
|---|---|---|
| double-click to sound scheduled | about 1.4 s | about 0.09 s |
| memory after four seconds | 368 MB | 23 MB |

A real USB stick is slower to read than the disk this was measured on, so the old path
was worse than this shows and the new one barely changes.

- The audio context is created at the **file's own sample rate**, so pieces are not
  resampled one at a time; if the browser refuses the rate it falls back and resamples.
- A generation counter drops every stale async step. Rapid double-clicks through six
  tracks end on the last one with no stale error; closing during a load starts nothing.
- `decodeAiff` and `decodeWav` are now thin wrappers over the same layer, and a test
  checks that decoding in pieces gives exactly the samples that decoding whole does.

Verified in a browser under the production headers: all fourteen playable formats on
desktop and phone profiles, pause, resume, running to the end, and seeking in the large
file. **Not verified by ear** — the schedule is contiguous, which is not the same as
somebody listening for a click — and not on a physically slow stick.

## 1r. Backups cover OneLibrary (`main`, 2026-12-05)

Backups used to hold `export.pdb` and `exportExt.pdb` only, so a drive with a modern export
(OneLibrary, often *without* `export.pdb`) had no safety net, and a drive with both was only half
protected. Format version 2 adds `exportLibrary.db` and, when present, `exportLibrary.db-wal` and
`-shm`. Version 1 snapshots still list, verify and restore as before.

- **The three are a set.** In WAL mode a committed transaction sits in the `-wal` until it is
  folded into the `.db`, so the `.db` alone can be an older library. Capture, verify and restore
  all of them. On restore, if the snapshot has no `-wal`/`-shm`, the live ones are removed: SQLite
  would replay a leftover WAL over the restored database. Removal comes after the pre-restore
  snapshot (so it is undoable) and before the `.db` is written (so a new database never sits beside
  an old journal). Rollback puts back files that did not exist first, then the rest, database
  before journal.
- **A snapshot without OneLibrary leaves a live one alone** — restoring a v1 snapshot must not
  swap in an old `.pdb` and quietly leave a *newer* library beside it unnoticed, so the confirm
  text says the newer library is not in that backup and will stay as it is.
- **OneLibrary-only drives** were already capturable by `createBackup`; what broke was
  `auto-backup.ts`, which treated "no export.pdb" as doubt (no rotation). Doubt now needs a
  damaged `export.pdb`, or an empty `exportLibrary.db` when that is all there is. OneLibrary is
  encrypted, so its bytes say nothing about its health.
- `findLibrariesInVaults()` gives recovery a read-only list of verified snapshots.
- A cue-point/analysis archive was started on `wip/bigger-backups` and deliberately **not** taken
  into this pass.
- **Not verified:** no real stick and no real OneLibrary WAL. The WAL logic is reasoned from how
  SQLite works and tested on stand-in bytes. A set is read file by file; if rekordbox wrote
  between reads the set could be torn - the drive is expected to be idle.

---

## 1s. The iPhone "hang" was the phone copying the whole drive (`main`, 2026-12-05)

**Symptom.** On an iPhone, picking a rekordbox stick left the page looking dead. No error, no
progress, sometimes for minutes.

**Cause.** WebKit's document picker "always produces copies"
([webkit.org/b/228683](https://bugs.webkit.org/show_bug.cgi?id=228683), cited in `src/lib/device.ts`).
Every file the person chooses is duplicated into the browser's own storage *before the page is told
anything*. Choose a whole stick and that is every track on it — tens of gigabytes — copied before
our code runs a line. The page was not hung; it had not been woken yet. The opening screen offered
the whole drive first, so a tap on the obvious button started the copy.

What changed:

- **`picksAreCopied()`** (`src/lib/device.ts`) is true when there is no `showDirectoryPicker` *and*
  the primary pointer is coarse (a finger). It is an inference — no API reports "this picker
  copies" — chosen so that Android Chrome (has the picker) and desktop Firefox/Safari (a mouse; read
  in place) are excluded. It decides only what is offered *first* and how it is worded; every route
  stays reachable, so a wrong guess costs a tap. `device.test.ts` pins the cases.
- **A phone-first opening screen** (`LandingScreen.tsx`): **Open my library** (the small
  `export.pdb`, picked on its own), **Play some tracks**, and — in small print, with what it
  costs — "Open the whole USB anyway" and "play a whole folder".
- **A waiting panel that says what is being waited for.** `useRekordbox` has a `picking` state
  (`'library' | 'folder' | 'tracks' | null`), set when a picker opens. While it is set the screen
  names what is awaited, says on a phone that the phone copies each file first, gives the cost
  ("a few seconds" per track; for a whole drive "many minutes and may never finish"), says nothing
  on the drive is changing, and offers **Stop waiting and choose something else**. A dismissed
  picker sends a `cancel` event, which React does not wire up on inputs, so `LandingScreen` listens
  on the three inputs directly. Before, none of this existed.
- **The library view no longer asks a phone to "connect the USB folder"** (`LibraryView.tsx`,
  `canConnectFolder`; `useAudition.ts` words its hint the same way). That prompt was the same trap
  reached from the other side: it asked an iPhone user for the whole stick in order to play one
  track.

**Why "cache only the current and next track" cannot work in a web page on iOS.** It is the obvious
request: read the file being played and the one after it. But the copy happens inside the picker, at
pick time, for every file the person selects. The page never receives a handle it could later read a
byte range from, and iOS has no File System Access API that would provide one. So the choices are a
few tracks (each copied whole, up front) or the whole drive (everything copied up front); a web page
has no third. A **native app** is not bound by that picker: it can be handed a folder and read files
in place. That is reasoning from the platform, not something tried here;
`docs/MOBILE-PLAYLISTS.md` route C covers what a native shell would cost.

**Not verified:** on a physical iPhone. This was checked in an emulated phone profile and by tests.
Whether `picksAreCopied()` is true on every iPhone and iPad, and whether the waiting panel appears
at the right moment on real iOS, is open (§8).

## 1t. A damaged `export.pdb` used to load as "Successfully loaded 0 tracks" (`main`, 2026-12-05)

The parser is forgiving on purpose (§2: degrade, never throw), so a file whose pages were never
written parsed without complaint and came back empty — under a toast that said the load had
succeeded. To a DJ with a broken stick that reads as "your library is fine, you simply have no
music."

`src/lib/library-damage.ts` (`describeLibraryDamage`) runs `assessPdb` after every load, on the
drive path and the single-file path alike:

- **Empty result:** the load becomes an *error* that says how much of the file was ever written,
  that the music is untouched (the tracks are separate files in `Contents/`), and points at
  recovery. If the drive also has a OneLibrary that yields tracks, **that is shown instead**, with
  a toast saying older players read only `export.pdb` and will not see this stick until it is
  re-exported (`useRekordbox.ts`).
- **Partly readable:** the library loads, with a warning toast that it is incomplete.
- **Offered where the person is.** Recovery and Rebuild (§1u) are on the screen that says the
  library is damaged, not only inside a loaded library — which a damaged one never reaches.

This warning rests on `assessPdb`, which at the time had the bug in §1v. For a short stretch it
fired on healthy libraries.

## 1u. New recovery routes (`main`, 2026-12-05)

Recovery still follows §1f — *find an intact library, do not repair a broken one* — and is still
**read-only**. What changed is how many places an intact copy, or enough to rebuild one, can come
from. Each route says what it reads, what it brings back, what it cannot, where it is in the UI,
and how far it was verified. Every route ends in **rekordbox XML**, never an `export.pdb`.

### Recover from individually picked database files — works on a phone

`src/lib/recovery/from-files.ts`, `RecoverFromFilesDialog`; a button on the opening screen.

- **Reads:** whichever of `export.pdb`, `exportExt.pdb`, `exportLibrary.db` (with `-wal`/`-shm`/
  `-journal`), and Engine's `m.db`/`hm.db` the person picks, one by one. They are placed at the
  paths `attemptRecovery` expects inside the same read-only `virtual-fs.ts` root the Firefox/Safari
  folder pick uses, so the recovery engine does not know where its bytes came from.
- **Recognised by name first, then by first bytes** — an iOS picker renames a duplicate ("m 2.db").
- **Brings back:** what whole-drive recovery would from those files — playlists and tracks, and
  Engine cues and grids if `m.db` is among them.
- **Cannot:** anything that needs the audio files or `USBANLZ` (rebuild, below), or anything not
  picked.
- **Why it exists:** an iPhone cannot hand a page a drive (§1s) but can hand it four small files.
- **Verified:** `from-files.test.ts` and `RecoverFromFilesDialog.test.tsx`, against the repo's
  fixtures (including `engine-m.db`, whose provenance is not recorded). Not on a physical phone.

### Page-scan salvage

`src/lib/recovery/pdb-salvage.ts`, applied inside `attemptRecovery` (`applySalvage`).

- **Reads:** `export.pdb` only, ignoring its table index. The ordinary reader follows each table's
  chain from the file header, so one bad header, pointer or link hides every intact page after it.
  Salvage looks at every page-sized slot, decides from the page's own header whether it is a real
  page, and decodes the rows. `exportExt.pdb` is excluded: it reuses page-type numbers for other
  tables, and a page cannot say which file it came from.
- **Brings back:** tracks, playlists and playlist entries, plus **HISTORY set lists** — the
  players' record of what was played — from table types **11 and 12 (decimal)**, presented as
  playlists under a top-level folder named `HISTORY`. The ordinary reader does not read those
  tables at all.
- **Used only where it finds more.** Its result replaces the ordinary one only with more playlists
  (or equal playlists and more tracks); the label gains "(page scan)" and a note says so. When the
  ordinary result stands, HISTORY lists are still added if one of their entries names a track that
  is in the library.
- **Can resurrect deleted rows.** Stale pages still hold rows the DJ deleted. Where a row appears
  twice the copy on the page with the newest `sequence` wins, but a deleted row with no newer copy
  comes back. The note says "Playlists or tracks you had deleted may reappear."
- **Verified:** 25 synthetic cases (damaged, truncated, duplicate, hostile, 50 MB of noise); and on
  the real export (§1v) it finds the same six tracks as the chain walk, and still six tracks and
  the playlists after the file header's table index is zeroed. **History decoding has only been
  exercised on synthetic pages.** The real file has pages of types 11 and 12 but salvage finds no
  history playlists in them (checked 2026-12-05), and the layout is from the crate-digger spec.
  The module's own header marks which comments are `[ksy]` (confirmed from the spec) and which are
  `[inferred]`.

### Cue points, loops and beat grids in the recovery XML

**Where the cues come from.** Three places: the source
library itself (**Engine DJ**: `readEngineLibraryWithCues`); the drive's **`PIONEER/USBANLZ`**
analysis files, **attached to whichever library won** (`attach-analysis.ts`, called at the end of
`attemptRecovery`, merged 2026-12-05 as `bedeb85`); or Rebuild (below), where there is no library at
all. `export.pdb` and OneLibrary carry no cues of their own, so a salvaged legacy library gets its
cues from `USBANLZ` or not at all. Attachment matches an analysis file's stamped audio path (`PPTH`)
to `Track.filePath`; where a track already has cues from its source they are kept and never merged
with a second set; if two analysis folders claim one audio file, the one with more cues wins. It
never makes recovery fail: on any error the library comes back as it went in, and the report line
("Analysis files on the drive: N read, M tracks matched; …") says how many matched. **Not done:**
`export.pdb` track rows carry an `analyze_path` that names the analysis folder directly; `Track`
does not carry it and the parser does not read it, so only the audio path is used — a drive whose
music was moved or renamed since analysis will match nothing. Needs the whole drive (no phone).

`src/lib/recovery/xml.ts` (`toRekordboxXmlWithReport`); `TrackCue` and `TrackTempo` on `Track`.

- **Writes:** `POSITION_MARK` (cues and loops) and `TEMPO` (beat grid, compressed to tempo
  *changes*: rekordbox `TEMPO` elements are changes, not one per beat) per track, **only when the
  source library supplied them**. No source, no cues — and the recovery summary says which
  (`attemptRecovery` counts tracks with cues and states the result either way).
- **What is and is not confirmed — all of it unverified against rekordbox itself:**
  - Hot-cue `Num`: the spec documents **A–C (0–2)** only. A community post shows `Num="3"`.
    **Nothing found confirms anything above 3.** rekordbox has eight slots (A–H), so 0–7 are
    written and a higher number is dropped and counted, not guessed.
  - `Red`/`Green`/`Blue` on a `POSITION_MARK`: seen only on hot cues of `Type="0"` in real exports
    quoted in that post; the official format list does not mention them. They are written only
    there, never on loops or memory cues.
  - Whether rekordbox **reuses the ANLZ files already on the drive** after an XML import — and so
    whether tracks are re-analysed — is unknown. Do not promise a DJ otherwise.
- **Engine DJ source:** `readEngineLibraryWithCues` (`recovery/engine.ts`) decodes `PerformanceData`
  (`engine-blobs.ts`: quick cues, loops, beat data, track data; Qt-compressed, inflated with
  `DecompressionStream`). A track whose blobs will not decode loses its cues, never the library;
  failures go in `cueWarnings`. **The decoders follow the Mixxx wiki and libdjinterop. No real
  Engine DJ library with cues has been read.** The tests build blobs from those descriptions, so
  they prove agreement with the sources, not that the sources are right.

### ANLZ reader, tag reader, and Rebuild from the music files

For a drive with no usable database at all.

- **`src/lib/anlz/`** reads `PIONEER/USBANLZ/**/ANLZ0000.DAT|.EXT|.2EX`: beat grid (`PQTZ`),
  memory/hot cues and loops (`PCOB`, `PCO2`, with colour and comment, hot cues D–H), phrases
  (`PSSI`) and the audio file's path (`PPTH`). The waveform preview is kept as raw bytes only.
  `mergeAnlz` lets `.EXT` cues replace the `.DAT` cue for the same slot, so a damaged `.EXT` loses
  nothing. It never throws. **Its README's caveat: no real sample file with cues was available** —
  `PCOB`/`PCO2` are checked against the spec and synthetic files only.
- **`src/lib/tags/`** reads title, artist, album, genre, year, BPM, key, label, duration, bitrate
  and codec from MP3 (ID3v1/v2, Xing), AIFF, WAV, FLAC, M4A and Ogg. **It reads only headers.**
  Files are 50–120 MB on a slow stick, so it fetches a small window, jumps by the declared chunk
  sizes and steps over cover art; an ID3 chunk behind 70 MB of AIFF costs tens of KB. Every result
  carries **`bytesRead`** — the measure of that idea. A test can assert how little was read, and the
  Rebuild report totals it. Each file has an 8 MB budget.
- **`src/lib/recovery/rebuild.ts` + `RebuildFromDriveDialog`** walk `Contents/`, read each file's
  tags, find the `USBANLZ` folder that names that audio path, and join the two into a collection
  with cues and grids. It shows progress, has a **Stop** button, and reports audio with no
  analysis, analysis with no audio, and unreadable files. It is offered in the sidebar footer
  beside Recovery and on the screen that says a library is damaged.
- **Brings back:** per-track tags, cue points, hot cues, loops, beat grids. **Cannot bring back:**
  playlists, ratings, play counts — those only ever lived in the database. An **optional** checkbox
  writes one playlist per folder (Artist, then Album) from where the files sit; that is the folder
  layout, **not** the DJ's playlists. Missing tags fall back to names guessed from folders, and the
  report counts how many.
- **Needs the whole drive open.** On a phone it cannot run (§1s); the dialog says so and points at
  the individual-files route.
- **Verified:** unit tests and the dialog test, and — per the commit message of `39aead1` — a
  browser run on the real export in which the rebuild wrote beat grids into the XML. **Not run
  against a real drive full of music, and the XML was not imported into rekordbox.**

### Recovery reads this app's own backups

`attemptRecovery` calls `findLibrariesInVaults` (`usb/backup.ts`) and adds up to the newest four
verified snapshots as sources with **`kind: 'backup'`**. A verified backup from last week is a
complete library, and it used to sit unmentioned while recovery reported failure. Reading needs no
write access, so it works on a `virtual-fs.ts` root. When the best source is a backup the advice
leads with "open Backups and restore it", which needs no computer. **Limit:** only the snapshot's
`export.pdb` is read here; a OneLibrary-only backup can be restored from Backups but does not appear
as a recovery source. A backup that parses to zero tracks is skipped.

### Backups include OneLibrary

Recorded in §1r (format version 2: `exportLibrary.db` plus `-wal`/`-shm` as a set; version 1 still
restores). Not repeated here.

## 1v. The first real export, and the bug it showed at once (`main`, 2026-12-05)

Every `.pdb` fixture before this was generated by this project's own code. A fixture we write
agrees with whatever we believe about the format; it cannot tell us we are wrong. That is the blind
spot §2 and §6 name, and "test against a real `export.pdb`" had sat on the roadmap as P0 for months.

`src/test/fixtures/real/` now holds an `export.pdb` and `exportExt.pdb` written by rekordbox itself,
taken from [pyrekordbox](https://github.com/dylanljones/pyrekordbox)'s test data
(`.testdata/export/PIONEER/rekordbox/`, MIT; `LICENSE-pyrekordbox` sits beside them and
`docs/THIRD-PARTY.md` credits it). Six demo tracks, three playlists, nobody's library. **Do not edit
them; copy the bytes and damage the copy** — `src/lib/real-export.test.ts` does exactly that.

**The first time `assessPdb` read it, a perfectly healthy file came out "truncated — only 85%
written".** The header's `next_unused_page` says 53; the file holds 45 pages. `next_unused_page`
counts page numbers rekordbox has **reserved** (each table keeps an "empty candidate" next page),
not pages that exist. Our synthetic fixtures had set it to the file's real length, so every test
agreed with the mistake.

What the format actually does, from this file:

- A healthy file is exactly **`max(last_page over all tables) + 1`** pages.
- **Blank (all-zero) pages are normal** inside a healthy file. They matter only where a table's
  chain runs through one — a page a table needs and rekordbox never wrote.
- If the table list cannot be read at all the file is reported as "its own index cannot be read"
  (health `damaged`), not "cut short": nothing is known to be missing.

`assess.ts` now measures against the last page a table uses and follows each chain
(`blankPagesInChains`). `next_unused_page` survives only as the fallback for a header that lists no
tables.

**What it cost.** The damage warning of §1t reached `main` at 08:00 UTC on 2026-12-05 (`3c78769`)
and this fix at 08:26 (`39aead1`), by commit timestamps. In that window the warning could tell a
DJ with a healthy library that it was incomplete, and the same wrong check fed the auto-backup
"doubt" decision (§1l). How long production actually served the intermediate build was not checked
against Vercel. Neither check writes anything to a drive.

**What it resolves, and what it does not.** It *partly* closes the P0 item. It is **one small demo
export** — not a large real library, and not a real *damaged* one. It says nothing about the
alignment and chain-walk suspects of §2 on `for-later`, and nothing about a CDJ. The general rule:
**a test pinned to a fixture we built proves only that we agree with ourselves.** Get a real file
first.

## 1w. Process lessons from the same day (2026-12-05)

- **A type error in a *test* file stops the production build.** `npm run build` is
  `tsc -b && vite build`, and `tsconfig.app.json` includes all of `src`, tests too. `b091143`
  ("Fix a type error in the backup recovery test") exists because the previous commit did not
  build; its message records that production stayed on the build before it. The live site was never
  broken — it just did not change, and nothing said so. A passing `npm test` does not prevent this:
  vitest does not type-check.
- **Rules that follow.** Every agent works on its **own port** (third argument to
  `scripts/serve-production.cjs`; §1p records two agents testing each other's build).
  **`npm run build` must print Vite's "built" line before any push.** After every push, **verify
  the live asset hash**: fetch the live page, take the hashed entry-script name, and compare it with
  the one in the local `dist/`. A `READY` deployment is not evidence the alias moved (§1).
- **An interrupted session lost work-in-progress.** From the session's own account — the repository
  cannot show this: an interruption killed three agents mid-task with unpushed work, which was
  saved afterwards from their worktrees. Rule: push work-in-progress to a `wip/` branch early and
  often. A worktree is not a backup.

## 1x. Shortcut keys (`main`, 2026-12-05, b0.9)

`src/lib/shortcuts.ts` (the table and `actionFor`/`shouldIgnore`), `src/hooks/usePlayerShortcuts.ts`
(one window listener), `src/components/ShortcutsHelp.tsx` (the `?` sheet), wired in `LibraryView.tsx`.
Tests: `src/lib/shortcuts.test.ts`.

**The decision.** Use the keys a DJ already has in their hands from Apple Music, iTunes, QuickTime,
Plex and Winamp, and let the web players break ties (YouTube: K, J/L, M, /, ?). Space = play/pause is
3 of 5 players; Enter plays the selection is 3 of 5; Ctrl/Cmd+arrows for track and volume, Ctrl/Cmd+L
reveal, Ctrl/Cmd+F search and Ctrl/Cmd+. stop are Apple Music and iTunes. Winamp's Z X C V B row was
not adopted (single letters with no counterpart elsewhere). Plex desktop documents media keys only.
Sources: the Apple support pages for Music (Mac, Windows), iTunes and QuickTime Player; Plex's
configuration article; YouTube's keyboard-shortcuts help page. Winamp came from a fan site —
**unverified**. VLC, Spotify and foobar2000 were not checked.

The keys: Space or K play/pause; Ctrl/Cmd+Right/Left or N/P next/previous; Right/Left seek 5 s;
Shift+Right/Left or L/J seek 30 s; 0 restart; Ctrl/Cmd+Up/Down volume; M mute; Ctrl/Cmd+. stop;
Ctrl/Cmd+F or / search; Ctrl/Cmd+L or G go to the playing track; ? the sheet. In the list: Up/Down,
Enter, PageUp/PageDown, Home/End, Esc.

**The tie-break rule.** Where the five players agree, take the majority. Where they split, the web
players (YouTube, which every DJ's browser has used) break the tie. Two things outrank both: a key the
list needs, and a key the browser owns (below). Plain letters are always a *second* way to the same action, so a browser that keeps a modified key
for itself still has a route (G, N, P, K, J, L, /).

**Why Up/Down stay with the list.** QuickTime and Winamp use bare Up/Down for volume (the `shortcuts.ts` header comment also names
Plex; the Plex page read only documents media keys, so treat that as unconfirmed). But a track list that cannot be moved through with the arrow keys is not a list. So the list takes
bare Up/Down and volume takes Apple's modified arrows (Ctrl/Cmd+Up/Down). **Space is never bound on a
row**: it belongs to the player everywhere, and Enter plays the row. (`TrackTable.tsx` handles Enter
only; an older comment there still said "Enter and Space play" — the code is right, see the note
below.)

**Why Ctrl/Cmd+F is taken, and nothing else of the browser's.** `TrackTable` draws only the rows near
the screen (§1o). The browser's find cannot see the rows that are not drawn, so Ctrl/Cmd+F opening it
would find nothing and look broken. The app's search box can see them. It is the one browser key
taken, on purpose; `preventDefault` stops the find bar. Every other Ctrl/Cmd combination (W, T, N,
R, the function keys) returns `null` from `actionFor` and is left alone, and Alt combinations always
are. **Honest caveat:** Ctrl/Cmd+L (address bar) and Cmd+Left/Right (history) are keys a browser may
keep for itself; G, N and P always work.

**Why one table drives both.** `SHORTCUTS` holds action, key labels, and the sheet's wording. The sheet
renders the table; the handler resolves a press through `actionFor`. A sheet written by hand would
drift from what the keys do, and a DJ reading the sheet is the one person who believes it.

**Ignored when it would hurt:** while typing in an input, textarea, select or contenteditable (a range
input — the seek bar or the volume — keeps its own arrows, everything else still works there); during
IME composition; when the event was already handled (`defaultPrevented`); while a modal dialog is open
(`[role="dialog"][aria-modal="true"]` exists); and Space when a button, link or column header has
focus (it presses that control; K still plays/pauses).

**The ordering bug that nearly shipped.** In the shortcut wiring, a `useCallback` whose dependency array
named a `const` declared *further down* the same hook. Dependency arrays are evaluated at the
call, so reading a `const` before its declaration is a temporal-dead-zone error: the component threw
at render. The lint rule's missing-dependency warning had told the author to add that dependency,
and adding it produced the crash. **Rule: declare before use, and when a lint fix names something
declared later, move the declaration up rather than the dependency in.** The listener itself avoids
the problem class: `usePlayerShortcuts` keeps the latest handlers in a ref and attaches once, so
position ticks never rebind it.

**Not done.** Shuffle and repeat (media keys were done later, §1ac) (neither exists in the
player); a user-editable keymap.

**Not verified.** Checked in headless Chromium only (17 checks, production headers — `memory.md` §11).
Not Safari, not Firefox, not a Mac keyboard. Whether Cmd+Left/Right is claimed by a given browser
before the page sees it is unknown.

**Doc drift found while writing this, and fixed.** `TrackTable.tsx`'s block comment said "Enter and
Space play"; the code plays on Enter only. The header of `shortcuts.ts` said Plex uses bare Up/Down
for volume; Plex's desktop page documents media keys only. Both comments were corrected.

## 1y. Volume control (`main`, 2026-12-05, b0.9)

There was none: playback ran at whatever the system was set to. It lives in `useAudition`:

- **Decoded audio** (AIFF/WAV/unsupported-by-browser, streamed per §1q) goes through a `GainNode`,
  made once per `AudioContext` (a `WeakMap` keyed by context) and connected to the destination.
  Changes ramp with `setTargetAtTime(level, now, 0.015)` so a slider drag does not click.
- **Native playback** sets `audio.volume`, also when a new track's element is created.
- **One level for both**, `muted ? 0 : volume`, kept in a ref so a new node starts at the current level.
- **If `createGain` is missing** the output is `ctx.destination` directly: play at full level rather
  than not at all.
- **Remembered** in `localStorage` under `rekordbox-volume`, read and written in `try/catch`.
  `PRIVACY.md` lists it.
- **UI:** a mute button and a 0–1 range (step 0.05) in `PlayerBar`, **hidden below the `sm`
  breakpoint**: a phone has hardware volume buttons and the row has no room. Keys: Ctrl/Cmd+Up/Down
  (steps of 0.1), M. The range is a real input, so its own arrows work.

Not verified: audible output. Every playback check is "the engine reports playing" (§1i).

## 1z. Backup safety (`main`, 2026-12-05, b0.9)

Summary only — **`CLAUDE.md` §Backups is the rule text**, and each rule has a test (`backup.test.ts`,
`auto-backup.test.ts`, `library-safety.test.ts`).

The failure this closes: **a checksum proves a copy equals its source, not that the source was any good.**
A zero-byte `export.pdb` copies perfectly, verifies, and then rotation could delete a good older
snapshot to make room for it. Now `src/lib/usb/library-health.ts` is the single judge of a library
(`judgeLibrary`, `doubtAbout`, `compareForRestore`, `snapshotVerdict`). Every snapshot records its
verdict as `health` in `backup.json` (optional and additive; old snapshots get one computed from
their files). A doubtful library is still copied (evidence) but **nothing is rotated out**; at the
20-snapshot ceiling a manual or automatic backup of a doubtful library is refused
(`BackupRefusedError`); the pre-restore snapshot is exempt from refusal. A restore that would put a
worse library on the drive is refused (`RestoreRefusedError`) unless the DJ passes through a separate
"Restore it anyway" step that restates the consequence. OneLibrary is encrypted: "not empty" is all
that can be said of it, and it is never called checked. Judge a library nowhere else.

## 1aa. Keyboard access and the local modal (`main`, 2026-12-05, b0.9)

Merged from `wip/keyboard-access`. Two parts:

- **`src/components/ui/modal.tsx`** — the shell the hand-rolled tool dialogs share. `role="dialog"`,
  `aria-modal`, named by a heading (`labelledBy`); focus moves to the heading on open; Tab and
  Shift+Tab cycle inside; Escape closes; everything else on the page is made `inert` by marking the
  other children of `<body>` (the dialog is portalled there, so no caller needs to know); focus
  returns to the opener on close. Clicking the dark overlay does nothing. Without `inert` support
  the focus trap alone still holds Tab. `usePlayerShortcuts` stays silent while any
  `aria-modal` dialog is present — the two are designed together.
- **The track table** has one row in the tab order (roving tabindex, `data-track-row`): the last
  focused, else the playing one, else the first. Tab enters and leaves once whatever the length.
  Arrows, PageUp/Down, Home, End move focus (scrolling the target into the drawn window first);
  **Enter plays**. Double-click is no longer the only way to play. Handled keys are
  `preventDefault`'d, never `stopPropagation`'d, so the window shortcut listener can see
  `defaultPrevented` and step aside.

Not verified: with a real screen reader. Checked by keyboard in headless Chromium only.

## 1ab. Cue-point archive in backups (`main`, 2026-12-05, b0.9)

Optional (`backupCues`, default OFF; checkbox **Keep cue points and beat grids with each backup**).
When on, a snapshot also gets `analysis.zip` in both vault folders. The spec is the header comment of
`src/lib/usb/analysis.ts`.

- **What:** every `ANLZ0000.DAT` whole (small; the file players read first), every `ANLZ0000.EXT`
  cut to its `PCO2` cue sections (waveforms and phrases are what make it big), no `.2EX`. Stored-only
  ZIP (`lib/zip.ts`), entries at their original paths, a first entry `RBXPLORER-ANALYSIS.json`.
  A cut-down `.EXT` is still a valid ANLZ file, so `parseAnlz` / `mergeAnlz` read it as they read
  the drive's. Capped at 128 MB; a bigger library is skipped with a note.
- **Why separate from `files`:** it is recorded in `backup.json` as `analysis`, never in `files`, so
  Restore (allow-list only) can never write it. Restore does **not** put cues back on the drive.
- **Never fails a backup.** The library copy stands; the archive's failure reason is recorded and shown.
- **Recovery:** `attemptRecovery` reads cues from the newest verified archive **only** when the drive's
  own analysis files gave no cues or grids. The summary names the backup's date and says anything set
  since is not there. The archive never overrules the drive.
- **Automatic backups** include it only when a snapshot is taken anyway; a cue-only change does not
  trigger one (the change test looks at the library files).
- No new write location: still inside the two vault folders.

Not verified: on a real drive, or on real ANLZ files with cues. `.EXT` handling was tested with synthetic
files only, so `PCO2` extraction is a belief about the format, as in §1u.

## 1ac. Media keys (`main`, 2026-12-05, b0.9)

`src/hooks/useMediaSession.ts`, wired in `LibraryView`. The Media Session API is given metadata
(title, artist, album, local icons), play, pause, stop, previous and next (offered only when there is
somewhere to go), seek back and forward (10 s default), seek-to, and the position. Every call is
feature-tested and wrapped; where the API is missing, or rejects an action name, nothing changes.
Handlers live in a ref, so they are registered once per track, not on each position tick.

Not verified: with real hardware keys or a lock screen. Whether keys reach a track played through Web
Audio (AIFF and WAV, decoded by the app) rather than an `<audio>` element is the browser's decision.
The handlers are registered either way.

---

## 2. The rollback: ranked suspects

Nobody captured the error, so this is analysis, not diagnosis. Ranked by how well each
explains "built clean, passed 155 tests, smoke-tested green, still broke for a real user".

**1. No React error boundary (most likely amplifier, whatever the trigger).**
`src/App.tsx` on `for-later` has no error boundary. Any component throwing during render
gives a **blank white page** with no message. That is exactly what "everything is broken"
looks like. Even if the trigger is one of the below, this is what turned it into a
catastrophic symptom instead of a visible error. **Fix this first regardless.**

**2. Parser got stricter and now throws where the old one coped.**
`src/lib/pdb/structure.ts` `readFileHeader()` throws when
`view.byteLength % lenPage !== 0`. The old parser never required the file size to be an
exact multiple of the page size. A real `export.pdb` with any trailing bytes now fails to
load **entirely**, where before it loaded fine. The old parser also allowed up to 1000
tables; the new one caps at 64. Verified by reading the code; **not** verified against a
real-world file, because (when this was written) we had never tested against one — every test
used synthetic fixtures we generated ourselves, which are page-aligned by construction. One real
export has since been added (§1v); it is small, and `for-later`'s parser has still not read it. **This is the
most plausible functional trigger and the tests are structurally blind to it.**

**3. `walkTablePages` stops on `page.type !== table.type`.**
Stricter than the old chain-walk. If a real chain interleaves pages, rows silently vanish
— a partial library rather than a crash.

**4. IndexedDB in the device registry.**
`rememberDevice()` runs on *every* successful load from `useRekordbox.ts`. The call is
`void rememberDevice(...).catch(() => {})` so a rejection is handled — but `openDb()`
caches `dbPromise` forever, so a first failure poisons it for the session, and
`onblocked` is unhandled (a second tab with an older schema hangs the open promise
rather than rejecting). Safari private mode is the classic environment for this.
**Analysed, plausible, not confirmed.**

**5. Stale localStorage settings.** Investigated and I believe this is **fine** —
`hydrate()` in `useSettings.ts` spreads over `DEFAULT_SETTINGS` and re-validates arrays
and numbers, so an old `{colorScheme, fontSize, hiddenColumns}` object upgrades cleanly.
Ruled out unless evidence says otherwise.

**6. `crypto.subtle` unavailable.** Only reachable on write/backup paths, not on load.
Would not break plain browsing. Low.

### 2026-08-14 review round — three suspects eliminated

A second independent review traced every call path and **narrowed the list above**. The
headline correction:

> **The page-alignment throw is caught.** `useRekordbox.ts` wraps every parse entry point
> — `selectFolder`, `reload`, `handleFileInput`, `performFullScan` — in `try/catch` and
> sets `status: 'error'`. So suspect #2 renders a visible error card, **not** a blank
> page. It is still a real regression (the app refuses files the old parser opened), but
> it cannot by itself produce the catastrophic symptom.

Also established, with call-path evidence:

- **Suspect #4 (IndexedDB) is ruled out as a cause of "library won't display."**
  `setStatus({ type: 'valid', ... })` runs *before* `rememberDevice()` is called, and the
  call is `void`-ed with a `.catch`. Success, rejection, or an indefinite hang cannot
  block or crash library display. The `dbPromise`-caches-a-rejection bug is real but
  silent and session-scoped. `onblocked` is unreachable until `DB_VERSION` bumps past 1.
- **Suspect #5 (localStorage) confirmed ruled out.** Object spread never overwrites a
  missing key with `undefined`; every new settings field keeps its default.
- **Suspect #6 (`crypto.subtle`) confirmed ruled out** — write paths only.
- **Suspect #3 got more interesting, not less.** `walkTablePages` returning on a type
  mismatch ends the *whole generator*, discarding every remaining page in the chain. The
  old parser skipped the bad page and kept walking. On a well-used drive with rekordbox's
  page-reuse mechanism, this yields a **silent partial library** — no error at all, just
  missing tracks. That is a harder symptom to describe than a crash, which fits "the
  specific symptom was never captured" better than anything else on the list.
- **No uncaught render-time throw was found anywhere in the codebase.** The error boundary
  is still the correct first fix, but as insurance against future bugs rather than as the
  explanation for this one.

Revised bet: **#2 or #3**, with genuinely low confidence in either. The honest conclusion
is unchanged and now doubly evidenced — this cannot be resolved without the original
console error or a real `export.pdb`.

### New defects found this round

- **`recovery-note.ts:115` lies about the Rescue tab.** The on-drive
  `WHATTODOIFTHISWENTTOSHIT.txt` promises Rescue "scans the whole drive for any
  recoverable database and offers to put it back." The actual tab
  (`BackupsDialog.tsx:411`) is static advice text with no scan action. This is the one
  document a DJ reads mid-incident with no internet. Fix the text or build the feature.
- **`console.log` per album on `main`** (`rekordbox-parser.ts:647`) — violated this repo's
  own rule, fired once per album row on every load. **Fixed 2026-08-14.**
- **Dead `rating > 255` check** on a `getUint8` — impossible condition dressed as a
  validation. **Removed 2026-10-26**, not replaced with a range check: the byte is only
  copied through, a failing check drops the whole track, and the scale is unsettled — the
  old comment said 0-5, while `database.md` and the OneLibrary reader say the PDB uses
  0/51/…/255, under which a `> 5` check would silently drop every rated track. No UI shows
  or sorts by `Track.rating`; where the scale does matter is `recovery/xml.ts`, which writes
  it verbatim into the XML `Rating=`. Open: read one rated track from a real `export.pdb`.
- **`main` carried the original scaffold's bloat** — **cleared 2026-08-14.** 42 dead
  modules deleted (`NavLink.tsx`, 39 unreferenced shadcn components and variant files,
  two orphan hooks) and 35 unused packages removed, including `@tanstack/react-query`
  (imported in `App.tsx` with zero `useQuery` calls anywhere) and the scaffold's
  component-tagger Vite plugin. Verified by transitive reachability from `main.tsx` plus the test entry
  points, not by grep. The eager top-level `jspdf` import (~400 KB) was lazy-loaded
  2026-10-26: the main chunk went 911 KB → 491 KB.

### Security audit — clean

A separate audit of `for-later` covering untrusted binary parsing and write-path safety
found **no exploitable vulnerabilities**. Every `DataView` read is bounds-checked; every
chain walk has a `visited` set and a page cap; allocation is capped at four levels;
CSV/M3U8/XML/filename/print-HTML output is escaped with tests proving it; all six write
invariants are enforced with a hard gate and automatic rollback; no secrets; CSP has no
`script-src 'unsafe-inline'`; privacy claims verified (nothing but Vercel page views
leaves the browser).

### What to do about it

Before re-landing `for-later`: add an error boundary, relax the page-alignment check to a
warning, make `walkTablePages` skip-and-continue instead of truncating, and **test against
a real `export.pdb`** — the one gap no amount of synthetic fixture work closes. If the
user can supply the actual console error, most of this list collapses to one item.

---

## 3. Decisions, with reasons

| Decision | Why | Reversible? |
|---|---|---|
| **Additive PDB writes only** — append new pages, never overwrite | Original bytes provably survive; a failed write leaves recoverable data | Yes, but don't |
| **Playlist tables only** (types 7, 8) | 20-byte + 12-byte rows, no shared string tables. Metadata edits touch tables every other row references | Deliberately deferred |
| **Two backup vaults in two directory trees** | Losing one folder must not lose the history | No — core guarantee |
| **Manifest never trusted for listing** | A corrupt `manifest.json` is exactly when listing must still work | No |
| **4-byte row alignment** | Format targeted 16-bit hardware; costs bytes, removes a risk class | Yes |
| **Sample `page_flags` from existing pages** | Both `0x24` and `0x34` occur; mimic what rekordbox did on *this* drive | Yes |
| ~~**Don't write Device Library Plus**~~ | **Reversed 2026-08-27.** The schema is documented, SQLCipher needed no WASM, and a tested writer exists — see §1d. | Done; writing is built, pipeline wiring is roadmap P7 |
| **Pick `mode:'read'`, upgrade on demand** | Read-only visitors should never see a write prompt | Yes |
| **IndexedDB for the device registry** | 10 libraries × 5k tracks blows localStorage's 5 MB | Yes |
| **Dropped `@tanstack/react-query`** | Zero `useQuery` calls existed. No network to fetch from | Yes |
| **Lazy-load jsPDF** | 400 KB for a feature most sessions never use | Yes |
| **Revert forward, don't force-push** | `main` is protected; forward revert is auditable and re-landing is one command | n/a |
| **Local icon assets** | The old favicon/og image were hotlinked from a third-party bucket — could vanish any time | n/a |

---

## 4. Bugs found and fixed (in the parked release)

1. **Backup ID collision.** Second-granularity timestamps meant a manual backup
   immediately followed by a pre-write backup overwrote each other. Now millisecond
   timestamps + a collision suffix. *Caught by a test, not by review.*
2. **`DataView.byteOffset` ignored** in the old string reader — latent, would break any
   future chunked parsing.
3. **Off-by-one** in long-form DeviceSQL string bounds (`>=` where `>` was meant).
4. **Album parsing was four stacked guesses** with a `console.log` per album firing in
   production. Replaced with the documented layout (`subtype & 0x04` → u16 at `0x16`,
   else u8 at `0x15`).
5. **No-op validations** — `rating > 255` on a `getUint8`, `length > 65535` on a
   `getUint16`. Removed.
6. **Mobile layout was broken.** The resizable two-pane shell rendered unconditionally,
   so a phone got a squeezed sidebar and a 1px mouse-only drag handle. Now a Sheet
   drawer below 768 px.
7. **39 unused shadcn components + 24 unused dependencies** shipped in the tree.
   `no-unused-vars` was disabled, so nothing caught them.

---

## 5. Landmines

- **`empty_candidate`, `index_shift`, and "strange" pages (`page_flags & 0x40`)** remain
  undocumented. Not known to matter for playlists. Not proven irrelevant.
- **A rekordbox re-export wipes device-only playlists.** Expected; users will be surprised.
- **CDJ-3000 firmware 3.30** prioritised OneLibrary and was pulled by AlphaTheta. If it
  returns, legacy-only drives stop working on that model.
- **Vercel rollback pins the alias** — see §1.
- **`main` is protected**; no force-pushes. Plan forward-only.
- **Almost all testing is synthetic.** One small real export (six tracks, §1v) is the only file rekordbox wrote that any test reads; there is no large real library, no real damaged one, and no real CDJ. See §2.
- **PDF export needs the network the first time it is used.** jsPDF is lazy-loaded, so a
  DJ who opened the app at home and exports a setlist offline in the booth gets an error
  where the eager bundle used to just work. Chrome also keeps a failed dynamic `import()`
  for the life of the page (verified in Chromium: a retry after the network returned still
  failed, a reload succeeded), so the failure toast says reload, not "try again". If that
  trade is wrong, warm both chunks (`jspdf`, `jspdf-autotable`) once a library has loaded:
  export then works offline and the ~400 KB still stays off first paint.

---

## 6. Test infrastructure (on `for-later`)

- **`src/test/fixtures/pdb-fixture.ts`** builds synthetic `.pdb` images. Written
  *independently of the writer on purpose* (tight packing vs. the writer's 4-byte
  alignment) so round-trip tests cross-check two implementations. **Do not refactor it to
  share the writer's encoding.**
- **`src/test/fixtures/memory-fs.ts`** is an in-memory File System Access API with fault
  injection — `failWritesMatching`, `corruptWritesMatching`, `failMkdirMatching`. This is
  how "the drive corrupts a write mid-commit" became a unit test.

276 tests across 18 suites on `for-later` (last recorded; not re-run 2026-12-05). **Their blind
spot: they only ever see files we generated** — on `main` that is now true of everything except
`src/lib/real-export.test.ts` (§1v). That is why the recovery and audio suites matter — they reproduce failure shapes
taken from a real casualty rather than shapes our own writers produce.

---

## 7. Key facts worth not re-deriving

- **PDB page header**: `0x08` type, `0x0C` next_page, `0x18` num_row_offsets (b13) +
  num_rows (b11), `0x1B` page_flags, `0x1C` free_size, `0x1E` used_size. Heap at `0x28`.
- **Row index** builds *backwards* from page end in `0x24`-byte groups of 16.
- **Playlist rows**: tree = `parent_id, _, sort_order, id, raw_is_folder, name` (20 B +
  string). Entry = `entry_index, track_id, playlist_id` (12 B fixed).
- **Player split**: CDJ-2000/3000(≤3.22)/XDJ read `export.pdb`. OPUS-QUAD, OMNIS-DUO,
  XDJ-AZ, CDJ-3000X need Device Library Plus.
- **The bridge**: rekordbox 6.6.11+ converts an on-device legacy library to Device
  Library Plus. That is how playlists written here reach newer gear.
- **Brand colours**: primary `hsl(200 100% 50%)` = `#00AAFF`; background
  `hsl(220 15% 8%)` = `#111317`.
- **Vercel**: project `prj_wy7F1HyK98thD0ggXxb8JaHMAkWV`, team
  `team_2sVeVCDGjXW2eMc1O6Qr78l5`.

---

## 8. Open items

**Needs a human — an agent container cannot do these.** Both re-tested 2026-09-10 and
blocked structurally, not by permissions. See `memory.md` §7 for the proof.

1. **Enable Web Analytics** in the Vercel dashboard. `<Analytics />` is already mounted on
   both branches, so beacons start counting the moment it is flipped — no redeploy.
2. **Delete two dead branches**: `claude/rekordbox-playlist-export-7wndye` and
   `zz-delete-probe`. The git proxy returns `HTTP 403` on every ref deletion.
3. Set GitHub topics — see `docs/TOPICS.md`.
4. Upload `public/og-image.png` as the GitHub social preview (a separate setting; it does
   not read `og:image`).

**Needs real hardware or a real failure to observe.**

5. **Get the actual rollback error.** Everything in §2 is ranked guessing without it. This
   is still the single biggest unknown in the project.
6. Test against real CDJ hardware, and against a **larger real `export.pdb`** — ideally a real
   damaged one. One six-track real export is in the repo (§1v); it settled the
   `next_unused_page` question and nothing else. `for-later`'s parser has not read it.
6a. **A physical iPhone and a real stick.** The phone-first screen, the waiting panel and the
   individual-files recovery (§1s, §1u) were checked in an emulated phone profile and by tests
   only. Does `picksAreCopied()` hold on real iOS and iPadOS? Does the waiting panel appear at the
   right moment? Also still untried on a removable drive: Backups (§1l, §1r).
6b. **Import a recovered XML into rekordbox.** Nobody has verified any XML this app writes against
   rekordbox itself — playlists, cue points (`POSITION_MARK`) or beat grids (`TEMPO`). Until someone
   does, "recovered" means "written in the documented format", not "imported".
6c. **Hot-cue numbers above 3 and the `Red`/`Green`/`Blue` attributes** (§1u): unconfirmed. Export a
   rekordbox XML with eight hot cues and with coloured cues and compare.
6d. **Engine DJ blob layouts and ANLZ cue sections.** `engine-blobs.ts` follows the Mixxx wiki and
   libdjinterop; `anlz` `PCOB`/`PCO2` follow the crate-digger spec. No real Engine library with
   cues and no real ANLZ file with cues has been read. Hand one over and diff.
6e. **Rebuild on a real drive full of music**, for time (it reads tags over USB) and for how many
   tracks match their analysis folder.

**Ordinary work, unblocked.**

7. Relax the page-alignment throw. (`for-later`, roadmap P0.) The error boundary is done
   on both branches — the next production failure of the editor will be readable.
7a. Port the 2026-12-01 `main` work to `for-later`: player outside Chrome, XML relocation,
   the landing-screen feedback link, and an audit of its parser for §1k.
7b. Port the 2026-12-04/05 recovery work to `for-later` (list in `roadmap.md` P2) — above all the
   `assessPdb` fix of §1v, which `for-later` still lacks.
8. Wire OneLibrary into the app's *write* path — reading is wired (`readOneLibraryFromDrive`); the
   commit path still only looks for `export.pdb` (roadmap P7).

~~Promote the pinned deployment~~ — resolved; the Instant-Rollback pin is lifted and
pushes auto-promote again. ~~A corrupt USB is incoming~~ — resolved; it was recovered in
full, and the technique is shipped as **Attempt USB recovery**. See §1f and `memory.md` §3.

---

## 9. Vision context

This is the browser tier of something larger. **rickordbox** is the desktop ambition;
**djOS** is the umbrella; **RA-NYC** is the events/social side — locally moderated by
appointed ambassadors, suggesting contacts and events to visiting DJs, eventually routing
tours from attended-events history + Discogs + actual USB contents.

The shared primitive already exists: **the device registry** knows what is on which drive.

Note on rickordbox: its README claims "10× faster than rekordbox" by skipping analysis
and delegating it to the hardware. **CDJs do not analyse tracks.** An export with no ANLZ
files plays but shows no waveform, no beatgrid, no cues. Writing ANLZ is the real cost of
"actually works", and it is not small.

The through-line: **your library, your drives, your history — local-first, yours.**
