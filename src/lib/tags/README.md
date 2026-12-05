# Audio tag reader

`readTags(blob, name?)` gives title, artist, album, genre, year, BPM, key, track, comment, label,
duration, sample rate, channels, bit depth, bitrate, codec and `bytesRead`. It never throws: trouble
goes in `warnings`, an unreadable file is `{ format: 'unknown' }`. The container is sniffed from the
first bytes; the file name only adds a "name says X, contents are Y" warning.

| Format | Read | Not read |
|---|---|---|
| MP3 | ID3v2.2-2.4 (all encodings, unsync), ID3v1, Xing/Info/VBRI, else a warned estimate | APE, trailing ID3v2, APIC |
| AIFF/AIFF-C | COMM, `ID3 `, NAME/AUTH/ANNO, codec id | SSND |
| WAV | fmt, data size, LIST/INFO, `id3 ` | RF64/BW64 (warned), `bext` |
| FLAC | STREAMINFO, VORBIS_COMMENT, leading ID3v2 skipped | PICTURE, SEEKTABLE |
| M4A | mvhd, first audio stsd (aac/alac), ilst, freeform key/BPM/label | `mdat`, `covr`, fragments |
| Ogg | Vorbis/Opus headers, duration from the last page | covers past 1 MB, chained streams |

## Why it never reads whole files

Files are 50-120 MB on a slow USB stick. Every container is a list of length-prefixed chunks, so
the reader fetches a small header window, jumps by the declared sizes and reads only the headers on
the way. An ID3 chunk behind 70 MB of AIFF audio, or an M4A `moov` behind its `mdat`, costs tens of
KB. Frames and atoms we do not want (APIC, `covr`, PICTURE) are stepped over; the only incidental
cost is the few-KB window around a header. Every length is checked against the bytes present; each
walk has a count bound, each tag a 1 MB cap, each file an 8 MB budget. Files under 16 KB are read
once. Reads use `FileReader` (no `Blob.arrayBuffer()`: older Safari, jsdom). Tests build their inputs
in code (`test-builders.ts`).
