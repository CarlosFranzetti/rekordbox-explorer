# Making playlists from a phone

A study, not a plan of record. Written 2026-12-01. Statements marked **(verify)** are from
memory of platform documentation and have not been tested on a device; nothing here should
be built on until they are.

## The question

A DJ on a train wants to build Friday's playlist on their phone and have it on the stick.
Today the app can *show* a library on a phone. It cannot change one.

## What actually stands in the way

There are two separate problems, and they are usually confused.

**1. Writing the playlist into the library.** This is solved, on the `for-later` branch:
an append-only `export.pdb` writer with verified backups and automatic rollback. It is
parked for reasons unrelated to phones (`memorystate.md` §2).

**2. Getting bytes onto the stick from a phone.** This is the real obstacle, and it is a
platform one:

| Platform | Read a USB stick | Write to it from a web page |
|---|---|---|
| Desktop Chrome / Edge | ✅ File System Access API | ✅ |
| Desktop Firefox / Safari | ✅ directory input (`main`) | ❌ no API exists |
| Android Chrome | ✅ | **(verify)** — the File System Access API has been arriving on Android; test `showDirectoryPicker` and `createWritable` on a real phone with a USB-C stick before assuming either way |
| iPhone / iPad, any browser | One file at a time | ❌ — every iOS browser is WebKit, and WebKit has no way to write to a user-chosen location. A page can only offer a *download*. |

Reading is constrained too, and 2026-12-05 showed how: WebKit's document picker "always
produces copies" ([webkit.org/b/228683](https://bugs.webkit.org/show_bug.cgi?id=228683)), so
picking a whole stick makes the phone copy every track *before the page is told anything*. A web
page on iOS therefore cannot read just the track it is playing — it can be given a few small files,
or everything. `main` now offers the library file and a few tracks first on a phone
(`memorystate.md` §1s). A native app would not be bound by that picker. Not verified on a physical
iPhone.

So on an iPhone the web app can never put a file on the stick by itself. That is not a
gap we can code around; it is the reason a native app comes up at all.

## Three ways forward, cheapest first

### A. Build on the phone, apply on a computer — web only, no writing

The phone becomes the place playlists are *made*; a computer remains the place they are
*written*.

- Open `export.pdb` on the phone (works today).
- Add a playlist builder: pick tracks, order them, name the list. `for-later` already has
  the edit model (`playlist-draft.ts`) and the exporters.
- Export as **rekordbox XML** (import into rekordbox, which then writes the stick
  properly) or **M3U8**.
- Optionally save the draft in the browser so it survives closing the tab.

**Why this first:** it writes nothing, so it cannot damage a drive, needs no app store and
no hardware testing, and works on every phone today. It is honest about what it is — a
notebook, not an exporter.

**What it does not do:** put the playlist on the stick without a computer. Anyone who
wanted exactly that will be disappointed, and the screen must say so before they start.

### B. Android Chrome, if the API is there

If **(verify)** holds, Android can run the existing `for-later` write path unchanged — it
is the same API as desktop Chrome. The work is then testing, not building: a USB-C stick,
a real phone, a real CDJ, and the P0 list in `roadmap.md` cleared first.

This costs almost nothing to find out and should be checked before anything in C is
considered.

### C. A native app — the only route to writing from an iPhone

Both platforms let a native app read and write a folder the user picks on an external
drive: the document picker with folder access on iOS, the Storage Access Framework on
Android **(verify both against current OS versions)**.

The sensible shape is **not** a rewrite. Wrap the existing React app in a native shell
(Capacitor is the obvious candidate) and write one small native plugin that exposes a
picked folder through the *same directory-handle interface* the app already uses.
`src/lib/virtual-fs.ts` on `main` is the precedent: it puts a read-only `FileList` behind
that interface and everything above it — discovery, the browser, recovery, the player —
worked without changes. A writable native version would let `for-later`'s whole write
pipeline run as it is.

What that costs, plainly:

- **Developer accounts** — Apple's is a yearly fee, Google's a one-off **(verify current
  prices)**.
- **Review.** Apple reviews every release. An app whose purpose is modifying another
  company's database format, with that company's trademark in its description, is exactly
  what attracts questions. The name cannot contain "rekordbox".
- **No eject on iOS.** The original data-loss case this project recovered from was a drive
  pulled mid-write. A phone has no eject button, so the app must finish, verify, and say
  *"it is now safe to unplug"* — and mean it. This needs real-device testing, repeatedly.
- **Two more platforms to support**, for a project maintained by one person.
- **It depends on the editor.** The write path was rolled back from production and the
  cause was never captured. Shipping it inside an app store binary, where a bad release
  takes days to replace instead of seconds, before that is understood would be reckless.

## Recommendation

1. **Do A.** It is useful by itself, safe, and tells us from real feedback whether people
   want phone playlists enough to justify the rest.
2. **Test B** on one Android phone. An afternoon.
3. **Clear P0 and re-land the editor on the web** with the crash screen now in place to
   capture whatever went wrong last time.
4. **Only then consider C**, and only if A's users are asking for it.

## What to ask the people using it

The README already asks for feedback. The specific question for this: *"When you wanted to
make a playlist away from your computer, where were you, and what did you have with you?"*
If the answer is mostly "a laptop was in the bag", C is not worth building.
