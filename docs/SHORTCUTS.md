# Keyboard shortcuts

Release b0.9. Press `?` in the app for the same list. `Ctrl` is `⌘` on a Mac.

The table in `src/lib/shortcuts.ts` drives both the key handler and the help sheet, so this page
describes what the keys do. If this page and that file disagree, the file is right.

## The keys

### Playback

| Key | Does |
|---|---|
| `Space` or `K` | Play or pause |
| `Ctrl`+`→` or `N` | Next track |
| `Ctrl`+`←` or `P` | Previous track |
| `→` / `←` | Forward / back 5 seconds |
| `Shift`+`→` / `Shift`+`←`, or `L` / `J` | Forward / back 30 seconds |
| `0` | Back to the start of the track |
| `Ctrl`+`↑` / `Ctrl`+`↓` | Volume up / down (10% a press) |
| `M` | Mute |
| `Ctrl`+`.` | Stop and close the player |

### Track list

| Key | Does |
|---|---|
| `Ctrl`+`F` or `/` | Search the library. `Esc` clears the box, a second `Esc` leaves it. |
| `Ctrl`+`L` or `G` | Go to the track that is playing |
| `↑` / `↓` | Move the selection |
| `Enter` | Play the selected track |
| `Page Up` / `Page Down` | Move a screen at a time |
| `Home` / `End` | First / last track |

### Other

| Key | Does |
|---|---|
| `?` | Show the shortcut sheet |
| `Esc` | Close a window |

### When keys are ignored

- While you type in a text field, a select or a text area.
- During IME composition.
- While a modal dialog is open.
- `Alt` combinations, and every `Ctrl`/`⌘` combination not listed above, are left to the browser.
- A focused button keeps `Space`; `K` still plays and pauses. A focused slider (seek bar, volume)
  keeps its own arrow keys; everything else still works.
- `Space` is not bound on a list row. It belongs to the player; `Enter` plays the row.

## Why these keys

The aim was the keys a DJ already has in their hands. Five desktop players were compared, with the
web players (YouTube) breaking ties.

| Action | Apple Music | iTunes | QuickTime | Plex | Winamp* | Chosen |
|---|---|---|---|---|---|---|
| Play / pause | `Space` | `Space` | `Space` | media keys only | `C` | `Space`, `K` |
| Next / previous | `→` / `←` while playing (Mac); `Ctrl→` / `Ctrl←` (Windows) | `→` / `←` while playing | | media keys only | `B` / `Z` | `Ctrl→` / `Ctrl←`, `N` / `P` |
| Volume | `⌘↑` / `⌘↓` | `Ctrl↑` / `Ctrl↓` | `↑` / `↓` | | `↑` / `↓` | `Ctrl↑` / `Ctrl↓` |
| Go to playing track | `⌘L` | `Ctrl+L` | | | | `Ctrl+L`, `G` |
| Search | `⌘F` | `Ctrl+F` | | | | `Ctrl+F`, `/` |
| Stop | `⌘.` | `Ctrl+.` | | media keys only | `V` | `Ctrl+.` |
| Play the selection | `Return` | `Enter` | | | `Enter` | `Enter` |

*Winamp's bindings came from a fan site (mywinamp.com) and are **unverified**. Blank cells are
actions that player's published list does not cover. The cells are a summary; the linked pages are
the record.

Where that left a tie or a gap:

- **`Space` plays and pauses** (3 of 5), and **`Enter` plays the selected row** (3 of 5). Because
  `Space` belongs to the player, a row does not take it.
- **Up and Down stay with the list**, as in Apple Music and iTunes. QuickTime and Winamp use bare
  arrows for volume, so volume takes Apple's modified arrows instead.
- **`K`, `J`, `L`, `M`, `/`, `?`** are YouTube's, as the browser-player habit. `K` is a second
  play/pause that works even when a button has focus. `N` and `P` are fallbacks for next and
  previous, because browsers keep `Ctrl`/`⌘`+arrows in places.
- **`G`** is the fallback for `Ctrl`/`⌘`+`L`, which a browser may keep for the address bar.
- **`0`** returns to the start, as on YouTube.

## What was deliberately not adopted

- **Winamp's `Z X C V B` row.** Single letters with no counterpart in any other player.
- **Bare `↑` / `↓` for volume.** They move the list selection.
- **Media keys are not in the key table** because they are not page keys: `useMediaSession` hands
  the browser the metadata and the play, pause, stop, next, previous and seek actions, and the browser
  decides whether keys, headset buttons or a lock screen use them. Plex's desktop list is media keys only,
  so there was nothing to copy.
- **Shuffle and repeat keys.** The features do not exist.
- **Taking `Ctrl`/`⌘` + `W`, `T`, `N`, `R` or function keys.** The browser owns them.

## Caveats

- **`Ctrl`/`⌘`+`F` replaces the browser's find.** On purpose: the track list draws only the rows
  near the screen, so the browser's find cannot see the library. The search box can.
- **`Ctrl`/`⌘`+`L` and `⌘`+`←`/`→` may be kept by the browser** (address bar, history). The
  page cannot always override that. `G`, `N` and `P` always work.
- **Media keys** are wired (Media Session API; seek step 10 s) but **not verified with real hardware**. Whether
  they reach a track the app decodes itself (AIFF, WAV) rather than an `<audio>` element is up to the browser.
- No shuffle or repeat, no queue editing.

## What was and was not checked

Checked: 17 checks in **headless Chromium**, plus unit tests of the key table (`actionFor`,
`shouldIgnore`).

Not checked: Safari, Firefox, a Mac keyboard (so every `⌘` binding is untested on real hardware),
a screen reader, and audible output. VLC, Spotify and foobar2000 were not compared.

## Sources

- Apple Music (Mac): https://support.apple.com/guide/music/keyboard-shortcuts-mus1019/mac
- Apple Music (Windows): https://support.apple.com/guide/music-windows/keyboard-shortcuts-mus1019/windows
- iTunes (Windows): https://support.apple.com/guide/itunes/keyboard-shortcuts-itns1019/windows
- QuickTime Player: https://support.apple.com/guide/quicktime-player/keyboard-shortcuts-and-gestures-qtpa4808515d/mac
- Plex: https://support.plex.tv/articles/configuration-and-usage-options/
- YouTube: https://support.google.com/youtube/answer/7631406
- Winamp (unverified fan site): mywinamp.com
