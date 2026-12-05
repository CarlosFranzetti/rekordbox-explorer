# memory.md — the full context dump

**What this file is.** Everything a cold reader needs to pick this project up, written out
rather than summarised. `memorystate.md` is the *curated* decision record — tight, edited,
the version you cite. This is the raw working context behind it: what was actually tried,
what failed first, and which beliefs were wrong before they were right.

If you only read one file, read `memorystate.md`. Read this one when something there looks
arbitrary and you want to know why.

**Last dumped:** 2026-12-05 (evening, b0.9)

---

## 1. What this project is, in one paragraph

A DJ's library lives on a USB stick formatted by rekordbox, in a binary database called
`export.pdb`. To look inside it you normally install a 1 GB application. This reads the
stick directly in the browser — the whole binary parser runs client-side, there is no
server, and nothing is ever uploaded. It now also auditions the audio, checks which CDJs
will read the drive, and recovers a library from a stick that was yanked mid-write.

## 2. The two branches, and why there are two

| Branch | What | Deploys |
|---|---|---|
| `main` | The **viewer**. Read, browse, audition, check compatibility, recover, export. | Production, auto-promotes |
| `for-later` | The viewer **plus the playlist editor** — PDB writer, dual on-drive backups, 8-step commit pipeline with rollback, device registry. | Branch preview alias |

The editor was built, merged as PR #9, deployed — and the user hit a problem in production
and used Vercel Instant Rollback. **The specific symptom was never captured.** That single
missing console error is still the largest unknown in the project, and it is why the editor
is parked rather than shipped. `memorystate.md` §2 ranks the suspects.

Everything built since the rollback has been landed on **both** branches, so `for-later`
never drifts into a stale fork. The **documentation** is kept byte-identical on purpose —
it makes the periodic sync a `diff` rather than a merge.

The **code** is deliberately not identical: `for-later` is a superset. That gap is a live
hazard, and it has bitten twice. A shared doc that describes the code describes *one*
branch's code, and on 2026-10-26 an audit found `SECURITY.md` and `PRIVACY.md` on `main`
documenting a parser, an export pipeline, a device registry and a write-permission prompt
that only exist on `for-later` — including a CSP claim that was false for `main`. **Any
claim in a shared doc that differs by branch must say which branch it means.**

**The branch rule:** write path, editor, backups, device registry → `for-later`. Low-risk
viewer work and docs → `main`.

## 3. The corrupt USB — the most useful thing in this repo

A real drive was pulled without ejecting. This is the full diagnosis, because the shape of
the failure is what the whole recovery design is built on.

All three rekordbox databases stopped at **exactly 32 KB**:

| File | State |
|---|---|
| `EXPORT.PDB` | 8 of 184 declared pages |
| `exportExt.pdb` | 5 real pages of 21 |
| `exportLibrary.db` | extended to its full 131 pages, **122 of them literally all zeros** |

`playlist_tree` starts at page 15 and `playlist_entries` at page 17 — both past the 32 KB
cutoff. So the playlists were not *damaged*, they were **absent**. Nothing to repair.

`Engine Library/Database2/m.db` — Denon's database, sitting on the same stick — was **616
of 620 pages, 99.4% intact**, because Engine had last written it four days earlier and was
not open when the drive vanished. Everything came back from it: **52 playlists, 721 tracks,
1,391 entries, zero orphans.**

The clincher that these were the same library: every Engine track carries
`pdbImportKey = 7839`, which is exactly the `sequence` in the damaged `export.pdb`.

### The rule this produced

> **A drive rarely loses every library at once.** They are written at different times by
> different software. Whichever was open when the drive vanished loses its unflushed pages;
> the others are untouched. **Recovery is a search problem, not a repair problem.**

### Techniques now in `src/lib/recovery/`

- **Header-vs-size check.** PDB: (last page any table uses + 1) × `len_page` vs actual length —
  *not* `next_unused_page`, which counts reserved page numbers and made every healthy real export
  look 15% short (see `memorystate.md` §1v; this line said `next_unused_page` until 2026-12-05).
  SQLite: page count at header offset 28. This is what catches truncation.
- **All-zero page census.** Separates *unwritten* from *damaged*. The distinction changes
  the advice completely, so `assess.ts` draws the line and keeps it drawn.
- **Journal / `-wal` handling.** A **zero-length** `-journal` means the transaction
  committed and nothing is pending — that was the case here. A non-empty one means a write
  was in flight. Neither can be replayed in a browser, so we say so rather than silently
  reading half a transaction.
- **OneLibrary: decrypt first, then assess.** Encryption hides blank pages entirely.
- **Engine DJ as an alternate source.** The key move.
- **Score by playlists recovered, then tracks.** Playlists are the thing that cannot be
  rebuilt by re-scanning a folder of audio.

### The rating scale, which nearly shipped wrong

Found 2026-10-27, after the feature had been live for weeks. The three sources
disagree about what `Track.rating` means:

| Source | Scale |
|---|---|
| `export.pdb` | the byte encoding — 0, 51, 102, 153, 204, 255 |
| OneLibrary | a plain 0-5 count |
| Engine DJ | a plain 0-5 count |

`recovery/xml.ts` wrote the number straight into the XML `Rating=` attribute,
which expects the byte encoding. So a five-star track recovered from Engine
arrived in rekordbox as `Rating="5"` — effectively unrated. **Engine is the
source that recovered the real drive**, so this was the common path, not an edge
case.

Normalised at the XML boundary rather than in each reader, because the two
encodings only ever overlap at zero: the byte form produces nothing between 1
and 50, so anything at 5 or below is a star count. That makes the conversion
exact without knowing which source a track came from, and a no-op for a library
read from `export.pdb`.

The emitter had **no test at all** before this — the sole output of the whole
recovery feature, unguarded. `xml.test.ts` now covers the encoding, escaping,
control-character stripping, path encoding and folder nesting.

### Two things deliberately not done

**No synthesised `export.pdb`.** The user asked for fixed Pioneer files to write back to
the stick. I declined once, with a reason: it needs every DeviceSQL string offset correct
and there is no CDJ here to validate against. A database that looks fine and fails in a
booth is worse than no database. The output is **rekordbox XML**, which you import and let
rekordbox write both databases properly. Do not "improve" this without hardware to test on.

**Recovery never writes to the drive.** Read-only, always.

## 4. OneLibrary (the format for newer gear)

AlphaTheta shipped this in October 2025 for CDJ-3000X, XDJ-AZ, OPUS-QUAD, OMNIS-DUO and
CDJ-3000 fw 3.15+. It is SQLCipher-encrypted SQLite at
`PIONEER/rekordbox/exportLibrary.db`, written *alongside* the legacy `export.pdb`.

The project record used to say this was out of reach. **That was wrong and is now
reversed.** Reading and playlist writing both work, in the browser, with no WASM:

- SQLCipher 4: AES-256-CBC **no padding**, page size 4096, **reserve 80** (16-byte IV +
  64-byte HMAC-SHA512), PBKDF2-HMAC-SHA512 at **256,000 iterations**, salt = the first 16
  bytes of the file.
- **The passphrase is a string, never raw hex.** This is the single easiest thing to get
  wrong, and it fails as "wrong key" rather than as a type error.
- Every primitive is in WebCrypto. No SQLCipher-in-WASM build is needed. The belief that
  one was is what blocked this for months.

A **forgiving b-tree walker** reads the SQLite, never a real SQLite engine. `sqlite3`
rejects a truncated file outright with `database disk image is malformed`; the walker reads
whatever pages survived. That is precisely what made the recovery above possible.

**The WAL trap:** an unflushed `-wal` means the `.db` on its own is stale. Surface it.

## 5. The audition player

The user asked for a player "like the one in RA-NYC" to audition tracks off the stick. The
interesting part turned out not to be the transport — it was the formats.

### Chrome cannot play AIFF. At all.

Verified in headless Chromium, both routes: `canPlayType('audio/aiff')` returns `""` and
`decodeAudioData` throws `EncodingError`. Safari decodes AIFF happily — and has no folder
picker. So on the **one browser with the File System Access API this app needs**, the
format most of a vinyl-leaning library is stored in is unplayable.

AIFF is uncompressed PCM in a chunked container, so `src/lib/audio/aiff.ts` decodes it
directly. Arithmetic, not a codec. That is the difference between "auditioning does not
work for most of your library" and "it works". **Do not delete it as redundant.**

### Capability is probed, never hardcoded

Which formats fail varies by **build**, not just by browser: Chrome ships AAC, a Chromium
compiled without proprietary codecs does not, and *both report the same empty string* from
`canPlayType`. A hardcoded extension list is therefore wrong on somebody's machine, and the
failure mode is **silence** — the worst possible way to be wrong. `formats.ts` probes once
per extension, caches, and resolves each file to `native`, `decode`, or `unsupported`.

| Format | Route |
|---|---|
| MP3, FLAC, ordinary WAV | native |
| AIFF | our decoder, always |
| WAV 24-bit / 32-bit float / `WAVE_FORMAT_EXTENSIBLE` | our decoder when the browser refuses |
| AAC / M4A | native where the build has it |
| ALAC | **unsupported** — named plainly, with the note that it still plays on a CDJ |

### Traps that cost real time

- **8-bit AIFF is signed; 8-bit WAV is unsigned.** Swap them and you get a loud DC offset,
  not a visible bug. Both directions are pinned by tests.
- **Chunk headers declare the *original* length.** A file rescued off a dying drive is
  shorter than it claims. Both decoders clamp to `bytes.length`. This was caught by the
  truncation test, not by reading the code.
- **`WAVE_FORMAT_EXTENSIBLE`** hides the real format tag at `body + 24` inside a GUID; the
  visible tag is `0xFFFE` for everything.
- **A buffer source cannot be paused.** `AudioBufferSourceNode` is one-shot, so position is
  tracked with `startedAt`/`offset` and a fresh node is created on resume.
- **`getChannelData().set()`, not `copyToChannel()`** — the latter trips TypeScript's
  `Float32Array` variance under this config.

### Layout, each decision made against a screenshot

- Contents capped at `max-w-3xl`; the **surface** still spans the viewport so it reads as a
  bar. Uncapped, the seek control stretched past 2000px on a wide monitor, where one pixel
  is a fifth of a second — precision nobody aims for.
- A floating bordered card, inset from all four edges: 12px + safe-area on a phone so it
  clears the home indicator, 8px on desktop.
- 7px track, 18px handle ringed in the bar's own background colour. On a thick track a
  flush thumb reads as a bulge in the fill rather than something to grab.
- **Padding on both sides of the seek row.** The handle plus its ring nearly fills its own
  row; flush against the transport, a thumb aiming for the scrubber hit the play button.
  Measured: 23px above the track, 20px below, ring 11px clear of the buttons.
- `--player-h` is measured **to the bottom of the viewport**, not from the bar's height —
  the bar floats, so the table must clear the gap too — and re-published on resize.

`preview.html` + `src/preview-main.tsx` render the real `TrackTable` and `PlayerBar` against
ten fixture tracks, so all of this is checkable without a USB. Vite only builds
`index.html`, so the harness never ships.

## 6. Deployment reality

Production is `rekordbox-explorer.vercel.app`. Project `prj_wy7F1HyK98thD0ggXxb8JaHMAkWV`,
team `team_2sVeVCDGjXW2eMc1O6Qr78l5`.

**The Instant-Rollback trap, and how it was finally caught.** For a long stretch after the
rollback, pushes to `main` built, went `READY`, and **were never promoted** — Instant
Rollback holds the production alias on the deployment it rolled back to, and nothing on the
deployment page says so. Every push looked successful and changed nothing for users.

That pin has since been lifted and pushes auto-promote again. The lesson worth keeping:

> The deployment record **listed the production alias while the pin was still in force**,
> so the status field was never evidence either way. The check that settles it is fetching
> a hashed asset from the live domain and looking for something only the new build
> contains.

## 7. Known blockers that are not fixable from inside this container

Both were re-tested on 2026-09-10 and are structural, not permission problems.

**Branch deletion returns HTTP 403.** Proven not to be branch-specific: pushing a brand-new
branch succeeded and deleting that same branch seconds later failed with the identical 403.
The git proxy refuses ref deletion categorically, before the request reaches GitHub. The
GitHub MCP server has `create_branch` and `list_branches` but **no delete-branch tool**, and
there is no `gh` CLI or direct API access. Three routes, none with ref deletion in it.

Two branches are waiting on a human with a trash icon: `claude/rekordbox-playlist-export-7wndye`
(stale, superseded) and `zz-delete-probe` (which I created to prove the above, and could
then not remove — worth knowing that experiment has a cost).

**Web Analytics cannot be enabled from here.** `get_web_analytics` returns
`404 Web Analytics not found`. The Vercel MCP surface can pause, unpause and set deployment
protection, but has no analytics toggle. `<Analytics />` is already mounted in the code on
both branches, so the moment a human flips it on in the dashboard, beacons start counting —
no redeploy needed.

**The built-in GitHub tools were retired on 2026-11-30.** `gh api` (REST only — GraphQL
is refused, so `gh pr`, `gh issue` and the other porcelain commands fail) is the route now,
but the token in this container was invalid when tried: public reads work, traffic and
clone statistics do not, and nothing can be written. So repository topics, the social
preview, replying on an issue and deleting the dead branches all still need the owner.

## 7a. The session of 2026-11-30 / 12-01 — what went wrong first

Worth recording because the failures were process failures, not code ones.

- **Work was lost twice to the container being recycled**, and once more when four
  parallel subagents hit the usage limit together and died mid-task with nothing pushed.
  The error boundary was written three times. The rule since: commit and push in small
  steps to a `wip/*` branch, and give each subagent that same instruction. One agent that
  had been told so (`wip/xml-relocate`) delivered; the ones that had not, did not.
- **Fewer, narrower agents.** The run that worked used two — a self-contained library
  with a precise spec, and a web-research brief — while the orchestrator did the
  cross-cutting player work itself. The research agent ran out of search credits and came
  back mostly "unverified"; that was reported as such rather than filled in.
- **The player was declared working three times** on the strength of unit tests, while a
  tap on a phone did nothing. `memorystate.md` §1i. A browser run against a synthetic
  stick, in a phone profile, is what finally showed it — and the same run turned up the
  parser dropping tracks (§1k), which no test covered because `main` has no parser test.
- **A synthetic stick is cheap.** The fixture builder on `for-later`
  (`src/test/fixtures/pdb-fixture.ts`) plus forty lines writing a WAV and an AIFF gives a
  drive that loads and plays. Note the fixture takes BPM as a plain number and multiplies
  by 100 itself.

## 7b. The session of 2026-12-05 — what went wrong first

Curated record: `memorystate.md` §1s–§1w. What follows is the part that is easy to lose.

- **The real file disagreed with us on the first read.** `src/test/fixtures/real/export.pdb`
  (pyrekordbox's demo export, MIT) is 45 pages of 4,096 bytes; its header says
  `next_unused_page = 53`. The header lists 20 tables; the highest `last_page` among them is 44, which is
  `max(last_page) + 1 = 45`. Twelve of the 45 pages are all zeros, in a file that is healthy —
  blank pages are normal there (counted 2026-12-05 with a short script). Our synthetic builder had always set `next_unused_page` to the true
  page count, so `assessPdb` was tested against a world in which the header and the file agree,
  and it called the real file 85% written (45/53). Salvage, by contrast, read the same six tracks
  as the chain walk first time — it never looks at that header field.
- **The real file has pages of types 11 and 12 (history) and no history rows.** Salvage finds no
  history playlists in it, so the HISTORY decoder is still synthetic-only.
- **A type error in a test file kept a whole feature set off the live site for the length of one
  commit.** Nothing failed visibly: Vercel built nothing new and kept serving the last good build.
  Vitest passes with type errors; `tsc -b` does not.
- **Three agents died mid-task with unpushed work** when the session was interrupted (reported by
  the session owner; the repository cannot show it). It was recovered from their worktrees. Same
  lesson as §7a, learned again: commit and push to `wip/*` early.
- **Two agents shared a browser-check port** and one tested the other's build. Each needs its own.

## 8. Standing constraints

Violating any of these has broken something before.

1. **Never reintroduce a remote icon URL.** The originals were hotlinked from a third-party
   bucket. Everything in `public/` is local now.
2. **No `console.log` in shipping paths.** The old parser emitted one per album row.
3. **Recovery is read-only, and its only output is rekordbox XML.**
4. **The user's library data is never committed.** This is a public repo. Real `m.db` and
   `export.pdb` files were used in a throwaway local test to verify the recovery code, and
   that test was deleted. Committed fixtures are synthetic and reproduce the same failure
   *shape*, with two third-party exceptions that are nobody's library: `src/test/fixtures/real/`
   (pyrekordbox's demo export, MIT) and `onelibrary-sample.db` (v1vendi/onelibrary's sample).
   The provenance of `engine-m.db` is not recorded.
5. **Prefer degrade-gracefully over throw** in the parser. Over-strict validation is a prime
   suspect for the un-diagnosed rollback.
6. **Writes append only**, never without a verified backup, always verified after, always
   rolled back on failure. Six invariants, each pinned by a test — `CLAUDE.md`.

## 9. Error messages are read by a DJ ten minutes before doors

Say what happened, what state the drive is in, and what to do. Never make someone guess
whether their library survived. This is why a compressed AIFC says *"the track itself is
fine — only previewing it in the browser is not possible"* rather than "decode error".

## 10. Where to look

| File | What |
|---|---|
| `memorystate.md` | The curated decision record. **Start here.** |
| `roadmap.md` | What is missing, and which branch each item belongs on |
| `database.md` | Which databases we read/write and the case for and against each |
| `research_playlistHelp.md` | Full `.pdb` format reference |
| `trd.md` · `prd.md` | Architecture · product scope |
| `CLAUDE.md` | The rules an agent must not break |

## 11. The evening of 2026-12-05 — b0.9: keys, volume, keyboard access, backup safety

Version is `0.9.0-beta` ("b0.9", nearing 1.0). 695 tests in 60 files, build clean, as given in the
session brief; not re-run by the documentation pass. Curated versions: `memorystate.md` §1x–§1aa.

### Shortcut keys — the reasoning behind the table

- **Method.** List what five players (Apple Music, iTunes, QuickTime Player, Plex, Winamp) bind for
  the same jobs, count, and let the web players break ties. Space = play/pause 3 of 5; Enter plays
  the selection 3 of 5. Apple Music and iTunes agree on Ctrl/Cmd+arrows (track, volume), Ctrl/Cmd+L
  (reveal), Ctrl/Cmd+F (search), Ctrl/Cmd+. (stop). YouTube supplies K, J/L, M, / and ?.
- **Sources read:** support.apple.com guides for Music (Mac and Windows), iTunes for Windows,
  QuickTime Player for Mac; support.plex.tv "configuration and usage options"; support.google.com
  YouTube answer 7631406. **Winamp** came from a fan site (mywinamp.com): say "unverified". VLC,
  Spotify and foobar2000 were **not** checked. Plex desktop documents media keys only, so its Up/Down
  volume claim in the `shortcuts.ts` header comment is not backed by the page that was read.
- **Up/Down.** QuickTime and Winamp put volume on bare Up/Down. The list needs them. So volume moved
  to Apple's modified arrows. **Space is not bound on a row** — Enter plays — because Space is
  play/pause everywhere else and a row that sometimes meant "play this one" would make the key
  unpredictable.
- **Why Ctrl/Cmd+F.** The table draws only the visible rows (`memorystate.md` §1o). The browser's find
  would search a page that contains a fraction of the library and report "not found" for a track that
  is there. `preventDefault` on the event suppresses it. It is the only browser-owned key taken.
  Ctrl/Cmd+W/T/N/R, function keys and all Alt combinations are returned as `null`.
- **Letters as fallbacks.** N, P, G, K, J, L, / exist so that when a browser keeps Cmd+Left/Right
  (history) or Ctrl/Cmd+L (address bar) the action is still reachable. Not tried on Safari or Firefox.
- **Not adopted:** Winamp's Z X C V B row; media keys (`navigator.mediaSession` is not implemented);
  shuffle/repeat (do not exist).
- **One table.** `SHORTCUTS` (15 actions) and `LIST_KEYS` (what the table handles itself) feed the
  help sheet; `actionFor(KeyLike)` is pure and tested as a table; `shouldIgnore(target, action)`
  holds the typing rules (range inputs keep arrows only; buttons, links, column headers keep Space).
- **The listener.** `usePlayerShortcuts` stores handlers in a ref and binds once on `window`; it bails
  on `defaultPrevented`, `isComposing`, and any `[role="dialog"][aria-modal="true"]` in the document.
  Rebinding on each position tick would be wasteful and could drop a key press landing in between.
- **The ordering bug.** While wiring, a `useCallback` listed in its dependency array a `const`
  declared later in the same hook. The array is evaluated when the call runs, so it hit the
  temporal dead zone and the component threw at render. The lint rule (missing dependency) is what
  suggested the dependency. Caught before it shipped. Rule: declare before use.
- **Doc drift noticed.** `TrackTable.tsx` has a comment "Enter and Space play"; the code plays on
  Enter only (and says why, a few lines down). `docs/SHORTCUTS.md` is referenced by `CLAUDE.md`'s
  new rule but was absent from the tree when written.

### The browser check

17 keyboard checks in headless Chromium, served by `scripts/serve-production.cjs` (production headers
and CSP, own port, `LANG=C.UTF-8`). One reported failure was the test's fault: the track under test
was the **last row**, so "next track" correctly did nothing and the check read that as a failure.
Choosing a track that is not last fixed the check; no app change. What it does not show: Safari,
Firefox, a Mac keyboard, a real screen reader, or any audible output (the checks read the engine's
playing state).

### Volume

- Decoded audio: a `GainNode` per `AudioContext` (cached in a `WeakMap`), connected to the
  destination; changes use `setTargetAtTime(level, now, 0.015)` to avoid clicks. Native: `audio.volume`,
  also set when a fresh `<audio>` element is made. A ref holds `muted ? 0 : volume` so a node created
  later starts at the right level.
- If `ctx.createGain` is not a function, audio goes straight to `ctx.destination`: full level beats
  silence.
- Persisted in `localStorage` as `rekordbox-volume`; every read and write is inside `try/catch`.
- The slider and mute button are `hidden sm:flex`: phones have hardware buttons and the row is full.

### Keyboard access and the modal

`ui/modal.tsx` replaced hand-rolled overlays. It portals into `<body>` and marks every other body
child `inert`, so the dialogs need no knowledge of it; focus goes to the title, cycles with Tab,
Escape closes, focus returns to the opener. Rows are focusable with a roving tab stop; Enter plays;
handled keys are `preventDefault`'d but never `stopPropagation`'d so the shortcut listener can see
that something nearer already dealt with the key.

### Backup safety

See `CLAUDE.md` §Backups for the rules. The incident shape that motivated it: a checksum only proves
the copy matches the source, and a zero-byte source matches perfectly. `library-health.ts` now judges
the source; verdicts are written into `backup.json` as `health`; rotation, the ceiling and restore
all consult it. Pinned by `library-safety.test.ts`.

### Cue archive and media keys (2026-12-05)

Two additions on `main`, both written up in `memorystate.md` §1ab and §1ac. The design choice worth
keeping: the cue archive (`analysis.zip`) is recorded as `analysis` in `backup.json` and kept out of
`files`, because Restore only walks `files` against its allow-list; putting it there would have made
a restore able to write cues. Recovery trusts the drive's own analysis first and the archive only when
that gave nothing. Neither feature has met real hardware or real cue-bearing files; media keys for
Web Audio (AIFF/WAV) tracks are the browser's call and unverified.
