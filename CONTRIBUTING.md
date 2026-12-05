# Contributing

## Before you change anything

Read [`memorystate.md`](memorystate.md). Several things in this codebase look wrong until
you know why they are that way — the hand-written AIFF decoder, the forgiving SQLite
walker, the refusal to synthesise an `export.pdb`. [`memory.md`](memory.md) has the longer
version, including what was tried first and failed.

## Setup

```bash
npm install
npm run dev      # localhost:8080
npm test
npm run lint
```

## Before a PR

```bash
npm test && npm run lint && npm run build
```

All three must pass. Tests are not optional for anything under `src/lib/`.

## The one rule that matters

**Do not weaken the write-safety invariants.** They are listed in `CLAUDE.md` and enforced
by tests in `src/lib/pdb/playlists.test.ts` and `src/lib/usb/commit.test.ts` — **both on
`for-later`**, which is where the playlist write path lives. `main` has no playlist write path;
its only writes are backups and restores, covered by `src/lib/usb/backup.test.ts` and
`auto-backup.test.ts`. Those rules (verify every copy, snapshot before restore, never delete
outside the two vaults) are just as binding. If your change makes one of those tests fail,
the change is wrong — not the test.

In particular:

- Writes append. They never overwrite existing pages.
- Nothing is written without a verified backup first.
- Anything written is read back and verified.
- Only playlist tables (page types 7 and 8) are ever written.

## Layering

```
components/  →  hooks/  →  lib/usb/  →  lib/pdb/      (for-later)
components/  →  hooks/  →  lib/recovery/ · lib/audio/  (main)
```

`lib/usb/` and `lib/pdb/` exist on `for-later` only. On `main` the binary layer is
`src/lib/rekordbox-parser.ts` plus `lib/audio/`, `lib/onelibrary/` and `lib/recovery/`.

No React below `hooks/`. No `DataView` above `lib/`. Pure logic gets a colocated
`*.test.ts`.

## Testing binary code

Use `src/test/fixtures/pdb-fixture.ts` to build synthetic `.pdb` images. It is written
independently of the writer on purpose — do not refactor it to share the writer's encoding.

Use `src/test/fixtures/memory-fs.ts` for anything touching a drive. It supports fault
injection, so "the drive corrupted the write" is a unit test, not a hope. (Both fixtures exist
on `main` and on `for-later`.)

**A synthetic fixture agrees with whatever you believe about the format.** That is how a real
export, the first time it was read, showed that `next_unused_page` was being misread
(`memorystate.md` §1v). When behaviour depends on a header field or a layout, check it against
`src/test/fixtures/real/` — a file rekordbox wrote. **Do not edit that file; copy the bytes and
damage the copy.**

`npm run build` type-checks test files too (`tsc -b`), and `npm test` does not. A type error in a
test passes the tests and fails the production build, and the live site then stays on the
previous build. Run the build before you push.

The audio decoders (`src/lib/audio/`) work the same way: `aiff.test.ts` and `wav.test.ts`
build files in memory at each bit depth and variant. Chrome cannot decode AIFF at all, so
those tests are the *only* proof the decoder is correct — there is no reference
implementation in the browser to compare against. Add a case for anything you change.

## Looking at the player without a USB

`npm run dev`, then open `/preview.html`. It renders the real `TrackTable` and `PlayerBar`
against fixture tracks. It is dev-only — Vite builds `index.html` alone, so it never ships.

## Format changes

Cite the source. The reference is
[crate-digger's `rekordbox_pdb.ksy`](https://github.com/Deep-Symmetry/crate-digger/blob/main/src/main/kaitai/rekordbox_pdb.ksy).
If you are working from observation rather than the spec, say so in a comment — the
previous album parser was four undocumented guesses stacked on each other, and it took a
review to notice.

## Hardware reports are the most valuable contribution

If you write a playlist with this app and load the drive on real gear, open an issue with
the model, firmware version and what happened — working or not. That is the coverage no
test suite can provide. See `roadmap.md` for the matrix we are trying to fill.

## Style

- Comments explain *why*, especially byte offsets and safety decisions.
- Error messages are read by a DJ before a gig: what happened, what state the drive is in,
  what to do next.
- No `console.log` in shipping paths.
- Only add a shadcn component if it is actually imported.
